# Architecture

This document covers how LendLoop is put together, the assumptions behind it, its data model and invariants, the loan lifecycle, and who may do what. Security is covered in [security.md](security.md), the Convex ⇄ n8n contract in [integration-protocol.md](integration-protocol.md), and deployment in [production.md](production.md).

## Components and trust boundaries

```mermaid
flowchart LR
  subgraph Browser["Browser (untrusted)"]
    UI["Next.js app<br/>React + Convex client"]
  end
  subgraph Clerk["Clerk (identity provider)"]
    CK["Sign-in, sessions<br/>JWT 'convex' audience"]
  end
  subgraph Next["Next.js server"]
    PX["proxy.ts: Clerk session + CSP"]
    RSC["Server components<br/>auth.protect()"]
  end
  subgraph Convex["Convex deployment (trusted core)"]
    FN["Queries / mutations<br/>authz helpers"]
    DB[("Database<br/>loans, tools, users,<br/>outbox, activity, audit")]
    ACT["deliverEvent action<br/>(signs, retries)"]
    HTTP["HTTP actions<br/>/integrations/n8n/*<br/>(verify signature)"]
    CRON["Crons: outbox sweep,<br/>retention"]
  end
  subgraph N8N["n8n (automation, separately trusted)"]
    A["A: loan-event<br/>notifications"]
    B["B: daily overdue<br/>reminders"]
    C["C: error handler"]
    MOCK["Mock provider<br/>(stdout)"]
  end

  UI -- "sign in" --> CK
  UI -- "page requests" --> PX --> RSC
  UI -- "WebSocket + Clerk JWT" --> FN
  FN <--> DB
  FN -- "same transaction: schedule" --> ACT
  CRON --> ACT
  ACT -- "HMAC-signed POST (Convex→n8n secret)" --> A
  B -- "HMAC-signed POST (n8n→Convex secret)" --> HTTP
  C -- "HMAC-signed POST" --> HTTP
  HTTP <--> DB
  A --> MOCK
  B --> MOCK
  A -. "on failure" .-> C
  B -. "on failure" .-> C
```

| Boundary | What crosses it | How it's protected |
|---|---|---|
| Browser → Convex | Queries and mutations with arguments | Clerk JWT verified by Convex (issuer + `convex` audience). Every argument is checked by a Convex validator and the business rules. Identity and role are never taken from arguments. |
| Browser → Next.js | Page requests | Clerk session. `auth.protect()` in the `(app)` layout redirects signed-out visitors (this is a convenience only: data is protected in Convex). The CSP comes from `proxy.ts` (per request), and the baseline security headers from `next.config.ts`. |
| Convex → n8n | Loan events (minimal payload) | HMAC-SHA256 with its own secret, HTTPS outside localhost, 10 s timeout, no redirects. |
| n8n → Convex | Reminder claims and results, incident reports | HMAC-SHA256 with the other secret, ±300 s timestamp window, request-id replay protection, strict Zod schemas, 64 KiB body limit. |
| Convex → admins | Operational data | `requireAdmin` on every admin function. Sanitized messages only. |
| Operator → Convex | Role changes, seed data | Internal functions, callable only with deployment credentials (`npx convex run`). |

### Request flow: borrowing a tool

```mermaid
sequenceDiagram
  autonumber
  participant Bo as Borrower (browser)
  participant Cx as Convex mutation
  participant Db as Convex DB
  participant Ac as deliverEvent action
  participant N8 as n8n Workflow A
  participant Le as Lender (browser)
  Bo->>Cx: loans.requestLoan(toolId, dates)
  Cx->>Cx: requireUser, validate range, limits
  Cx->>Db: insert loan (pending) + outbox event (pending)
  Cx->>Ac: scheduler.runAfter(0) [only if the transaction commits]
  Db-->>Le: realtime: incomingRequests updates
  Ac->>Db: claimForDelivery (attempt n, 60 s lease)
  Ac->>N8: POST signed payload (eventId, correlationId)
  N8->>N8: verify HMAC over raw body, dedupe eventId, notify (mock)
  N8-->>Ac: 200 {"status":"sent"}
  Ac->>Db: markDelivered + activity "Borrow request notification sent"
  Db-->>Bo: realtime: activity shows on the loan
```

## Assumptions and decisions

The brief left these points open. Each choice is enforced in code and covered by tests.

| Topic | Decision | Why |
|---|---|---|
| Date semantics | Loan dates are whole **UTC calendar days**, stored as `YYYY-MM-DD`, with **inclusive** boundaries. A loan for 24–26 Dec is three days. | Avoids time-zone drift between borrower, lender and server. Strings sort correctly in indexes. |
| Due and overdue | Due at the end of the end date. **Overdue from 00:00 UTC the day after**. Overdue is derived, never stored. | It can't fall out of sync with the clock, and there's no cron to forget. |
| Overlap | Two ranges overlap if they share at least one day, so handing over on the day another loan ends counts as an overlap. | Conservative: a tool is never promised to two people on the same day. |
| Request window | Start today or later, at most 30 days long, starting within 180 days. | Bounds the overlap scans and stops placeholder bookings. |
| Pending overlap | Several borrowers may hold overlapping **pending** requests (per the brief). One borrower can't hold two overlapping pending requests for the same tool. Requests for dates already **approved** are refused up front. | Keeps the lender's inbox meaningful. |
| Approving | Approving a request **auto-declines** the other pending requests that overlap it (`closedReason: dates_unavailable`), and those borrowers are notified. Requests whose start date has passed can't be approved. The lender declines them and the borrower asks again. | No dead requests left waiting. No back-dated loans. |
| "Active loan" for deletion | Any **approved, unreturned** loan, including future and overdue ones, blocks removing the listing. | The tool is promised to, or held by, someone. |
| Listing removal | No loan has ever referenced it: **hard delete**. Otherwise: **archive** (`status: removed`). Pending requests are declined (`listing_removed`) with notifications, and history stays readable as "(listing removed)". Admins follow the same rules. | Keeps loan history consistent without dangling references. |
| Roles | `user` (default) and `admin`. Admins can see and moderate, but **can't act inside loans** (they can't approve on someone's behalf). No public function changes a role. | Least privilege. A stolen admin session can't mint more admins. |
| Trusted lender | A badge set by admins. It grants no permissions, and an admin can't change their own. | Keeps reputation separate from authorization, as the brief requires. |
| Identity data | Only a sanitized **first name** from the Clerk token, plus Clerk's user id. No email, phone or avatar is stored. | Data minimization. Notifications address users by opaque id. |
| Notifications | Mock provider: n8n logs the message to stdout. Recipients are LendLoop user ids. | Allowed by the brief. A real channel resolves the address itself (see production.md). |
| Clock in queries | Queries take `today` as an argument where they need it. It only affects availability display, never authorization. Mutations use server time. | Convex queries are cached and reactive, so reading the clock in them is discouraged. |

## Repository layout

```
app/                 Next.js routes: landing (public), (app)/* signed-in pages, sign-in/up
components/          Shared UI: header, status badges, page states, confirm dialog, shadcn/ui in components/ui
features/            Domain UI: explore, listings, loans (requests/incoming/activity), admin, viewer gate
lib/                 Client utilities: date formatting (UTC), error messages
convex/
  schema.ts          Tables, indexes, invariants
  validators.ts      Convex validators derived from domain constants
  domain/            Pure, framework-free rules (dates, state machine, signing, backoff, validation, sanitize)
  lib/               auth helpers, errors, structured logging, audit
  users.ts tools.ts loans.ts admin.ts   Public API by domain
  automation/        Outbox, delivery action, activity
  integrations/      Signed HTTP endpoints, schemas, idempotency, reminders, incidents
  provisioning.ts    Operator-only role changes
  seed.ts            Demo data (internal)
  http.ts crons.ts convex.config.ts auth.config.ts
n8n/workflows/       Exported workflows A, B, C (JSON, no secrets)
tests/               unit/ (pure rules + n8n Code nodes), convex/ (convex-test), e2e/ (Playwright)
docs/                This documentation and interactive mockups
```

The business rules live in `convex/domain/` as pure functions. The same Zod
schema validates listing forms in the browser and in the mutation, so the
rules exist once and both sides apply them.

## Data model

| Table | Purpose | Key fields | Indexes |
|---|---|---|---|
| `users` | One row per Clerk identity | `tokenIdentifier`, `clerkUserId`, `displayName` (first name), `role`, `isTrustedLender` | `by_tokenIdentifier`, `by_clerkUserId` |
| `tools` | Listings | `ownerId`, `name`, `category`, `condition`, `description`, `status` (`active`/`removed`), removal metadata, `createdAt`, `updatedAt` | `by_status_category`, `by_owner_status` |
| `loans` | Requests and loans | `toolId`, `lenderId`, `borrowerId`, `startDate`, `endDate`, `status`, `closedReason?`, `requestedAt`, `decidedAt?`, `cancelledAt?`, `returnedAt?`, `updatedAt` | `by_tool_status_end`, `by_status_end`, `by_borrower`, `by_borrower_status`, `by_lender` |
| `outboxEvents` | Transactional outbox | `eventId`, `type`, `loanId`, `correlationId`, `payload`, `status`, `attempts`, `nextAttemptAt`, lease, `lastError`, `replayCount` | `by_eventId`, `by_status_nextAttempt`, `by_status_updated`, `by_loan` |
| `loanActivity` | User-facing automation history | `loanId`, `kind`, `subject` (enums only), `sourceKey`, `occurredAt` | `by_loan_occurred`, `by_sourceKey` |
| `overdueReminders` | Reminder idempotency and leases | `reminderKey`, `loanId`, `reminderDate`, `status`, `attempts`, `claimRunId`, `leaseExpiresAt` | `by_reminderKey`, `by_status_updated` |
| `integrationRequests` | Replay protection for n8n → Convex | `requestId`, `endpoint`, `bodySha256`, stored response, `expiresAt` | `by_requestId`, `by_expiresAt` |
| `automationIncidents` | Sanitized n8n failures | `executionId`, workflow/node names, `correlationId`, `message`, `status` | `by_executionId`, `by_status_received` |
| `auditEvents` | Privileged actions (append-only) | `actorType`, `actorId?`, `action`, `targetType`, `targetId`, `detail?` | `by_createdAt` |

Timestamps are epoch milliseconds (UTC). Loan dates are `YYYY-MM-DD` (UTC days).

### Invariants

1. **No overlapping approved loans per tool.** For any tool, no two loans
   with `status = approved` share a day. Approval checks this inside its
   mutation, and Convex runs mutations as serializable transactions with
   optimistic concurrency. Two concurrent approvals that both read the
   tool's approved-loan index range conflict: one commits, and the other is
   retried and then fails with "overlaps a loan you already approved".
   The test is "keeps the invariant under concurrent approval attempts".
2. **Transitions follow the state machine** (below). Terminal states never change.
3. `loan.lenderId` is the tool's owner at request time. Tool ownership is
   immutable, so participant checks need no join.
4. `loan.borrowerId ≠ loan.lenderId`.
5. `startDate ≤ endDate`. Both are valid calendar dates, and the length is at most 30 days.
6. A tool with an approved, unreturned loan has `status = active`. Removal is refused until the loan is returned.
7. Every loan references an existing tool. Tools with loan history are archived, never deleted.
8. Every loan status change writes its outbox event **in the same transaction**. There's no event without its change, and no change without its event.
9. `loanActivity.sourceKey`, `overdueReminders.reminderKey`, `integrationRequests.requestId`
   and `automationIncidents.executionId` are unique. They're enforced in
   mutations by indexed lookups inside the writing transaction.
10. `users.role` changes only through `provisioning:setUserRole` (internal). New users are always `user`.
11. Activity entries contain only enum values. Labels are rendered from them, so no payload or error text reaches the UI.

### Bounded work and abuse limits

All list queries are paginated or capped:

- public catalog: 48 entries;
- my requests and incoming: 100 each;
- activity: 10 latest entries per loan.

Counts are enforced inside mutations (`LIMITS`):

- 25 active listings per user;
- 10 pending requests per borrower;
- 50 pending requests per tool.

These bound the work a single account can create and keep removal and
approval scans bounded.

## Loan lifecycle

```mermaid
stateDiagram-v2
  [*] --> pending: borrower requests
  pending --> approved: lender approves (no overlap, start ≥ today, listing active)
  pending --> declined: lender declines / auto-declined (dates_unavailable, listing_removed)
  pending --> cancelled: borrower cancels
  approved --> returned: lender marks returned
  declined --> [*]
  cancelled --> [*]
  returned --> [*]
  note right of approved
    Shown as "Overdue" when
    endDate < today (UTC).
    Not a stored status.
  end note
```

| Action | Who | From | Extra rules | Event (recipient) |
|---|---|---|---|---|
| Request | Any signed-in user except the owner | — | Valid range. Listing active. Dates not already approved. Per-borrower and per-tool limits. | `loan.requested` (lender) |
| Approve | Lender | `pending` | Listing active, start ≥ today, no approved overlap. Auto-declines overlapping pending requests. | `loan.approved` (borrower), plus `loan.declined` for each auto-declined request |
| Decline | Lender | `pending` | — | `loan.declined` (borrower) |
| Cancel | Borrower | `pending` | — | `loan.cancelled` (lender) |
| Mark returned | Lender | `approved` | Also allowed while overdue | `loan.returned` (borrower) |

Rejected transitions return `CONFLICT`, wrong actors get `FORBIDDEN`, and
non-participants get `NOT_FOUND`.

## Authorization model

Identity comes from `ctx.auth.getUserIdentity()`, the JWT verified by Convex.
The **role comes from our database, never from the token**. Helpers live in
`convex/lib/auth.ts`:

| Helper | Check | Failure |
|---|---|---|
| `requireUser` | Valid identity and a stored user record | `UNAUTHENTICATED` |
| `requireAdmin` | `requireUser` and `role = admin` | `FORBIDDEN` |
| `requireOwnedTool` | `requireUser`, the tool is active, and the viewer owns it | `NOT_FOUND` / `FORBIDDEN` |
| `requireLoanParticipant` | `requireUser`, and the viewer is the lender or borrower | `NOT_FOUND`, the same as for an id that doesn't exist, so ids can't be probed |

### Matrix

| Function | Public | User | Lender | Borrower | Admin |
|---|---|---|---|---|---|
| `tools.listPublicCatalog` (names + categories) | ✓ | ✓ | ✓ | ✓ | ✓ |
| `users.ensureCurrentUser`, `users.viewer` | — | own record | | | own record |
| `tools.explore` | — | ✓ (owner shown by first name and badge only) | | | ✓ |
| `tools.myListings`, `createTool` | — | own | | | own |
| `tools.updateTool`, `deleteTool` | — | owner only | | | — (use `admin.removeTool`) |
| `loans.requestLoan` | — | ✓, not own tool | | | as a user |
| `loans.approveLoan`, `declineLoan`, `markLoanReturned` | — | — | ✓ | — | — |
| `loans.cancelLoan` | — | — | — | ✓ | — |
| `loans.myRequests` / `incomingRequests` | — | own | | | own |
| `loans.loanActivity` | — | — | ✓ | ✓ | — |
| `admin.listLoans`, `listTools`, `listUsers`, `automationOverview`, `recentAuditEvents` | — | — | | | ✓ |
| `admin.setTrustedLender` (not self), `removeTool`, `replayOutboxEvent`, `resolveIncident` | — | — | | | ✓ (audited) |
| `provisioning.setUserRole`, `seed.demoData` | internal: deployment credentials only | | | | |
| `/integrations/n8n/*` (HTTP) | HMAC signature with the n8n → Convex secret only | | | | |

Every public function declares `args` and `returns` validators. Responses are
explicit projections: for example, `explore` returns the owner's first name
and trusted flag, not their id, and admin views show names, not Clerk ids.

## Frontend

- **Next.js 16 App Router** with `cacheComponents`. The landing page is
  static. Signed-in pages are partially prerendered: the `(app)` layout calls
  `auth.protect()` inside `<Suspense>`, and the shell streams in.
- **Data:** Convex React hooks (`useQuery`, `usePaginatedQuery`,
  `useMutation`) over a WebSocket. Lists update in real time, so a lender sees
  a new request without refreshing.
- **Session confirmation:** `ViewerGate` calls `ensureCurrentUser` once Convex
  has a token and renders the app only for a confirmed viewer. The role it
  returns only decides whether the Admin tab is shown; the server still
  enforces it.
- **Errors:** only `ConvexError` messages written for users are shown, and
  anything else becomes a generic message (`lib/format.ts`). Destructive
  actions go through a confirm dialog that stays open while pending and shows
  errors inline.
- **Design:** warm stone neutrals with one forest-green action color, and
  status badges that combine icon, word and color. Contrast is measured (WCAG
  AA for all text pairs). See the "Design system" tab in
  [`docs/mockups/index.html`](mockups/index.html).
