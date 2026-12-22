# LendLoop

**Borrow what you need. Lend what you don't.**

LendLoop is a neighborhood tool-lending platform. Neighbors list tools, ask
to borrow them for specific dates, and lenders approve, decline and mark
loans returned. Every loan change sends a notification through n8n, and
borrowers get a daily reminder when a loan is overdue. Automation is built to
fail safely: a broken notification never blocks or corrupts a loan.

> **Try the design without installing anything:** open
> [`docs/mockups/index.html`](docs/mockups/index.html) in a browser. It is a
> clickable prototype of the core flows (simulated data), plus flow diagrams
> and the design system.

| Doc | Contents |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Components, trust boundaries, assumptions, data model and invariants, state machine, authorization matrix |
| [docs/security.md](docs/security.md) | Threat model, mitigations, data minimization, residual risks |
| [docs/integration-protocol.md](docs/integration-protocol.md) | HMAC signing spec with a worked example, endpoints, retries, idempotency, failure scenarios |
| [docs/production.md](docs/production.md) | What changes before production: implemented vs. recommended |

## Features

- **Public landing page** with a read-only catalog that shows tool names and
  categories only.
- **Explore**:
  - category filters, condition and availability;
  - trusted-lender badges;
  - borrow requests for a date range, with warnings about booked dates.
- **My listings**:
  - create, edit and remove listings with validation;
  - each listing shows pending requests, booked dates and overdue loans;
  - removal follows the loan-integrity rules.
- **My requests**: overdue, pending (cancellable), approved and history, each with notification activity.
- **Incoming**:
  - approve or decline requests;
  - mark loans returned;
  - per-loan automation activity, such as "Approval notification sent to the borrower".
- **Admin**:
  - all loans and listings, with listing removal;
  - trusted-lender toggles;
  - automation health: failed notifications with *Retry now*, the queue, failed reminders, n8n incidents and the audit log.
- **Automation (n8n)**:
  - A: signed loan-event notifications;
  - B: daily overdue reminders, idempotent per loan per UTC day;
  - C: an error workflow that records sanitized incidents.

## Technology

| Layer | Choice |
|---|---|
| Web | Next.js 16 (App Router, Cache Components), React 19, TypeScript (strict) |
| UI | Tailwind CSS 4, shadcn/ui (Radix), lucide icons, Sonner toasts |
| Auth | Clerk (`@clerk/nextjs` 7), verified by Convex as JWT with `aud = convex` |
| Backend | Convex 1.52: schema, queries, mutations, actions, HTTP actions, crons, scheduler |
| Automation | n8n 2.50.18 in Docker Compose |
| Validation | Convex validators at every function boundary. Zod for listing input (shared by client and server) and the HTTP integration payloads. |
| Tests | Vitest 5 (unit + `convex-test`), Playwright (E2E with `@clerk/testing`) |
| Tooling | pnpm 12, ESLint 10, GitHub Actions CI, Dependabot |

## Architecture

```mermaid
flowchart LR
  B["Browser<br/>Next.js + React"] -- "sign in" --> CK["Clerk"]
  B -- "WebSocket + JWT<br/>queries / mutations" --> CX["Convex<br/>authz · business rules · DB"]
  CX -- "outbox → signed POST<br/>(retries, backoff)" --> A["n8n · A<br/>loan-event notifications"]
  BB["n8n · B<br/>daily 09:00 UTC reminders"] -- "signed POST<br/>claim / results" --> CX
  A -. failure .-> C["n8n · C<br/>error handler"]
  BB -. failure .-> C
  C -- "signed POST<br/>sanitized incident" --> CX
  A --> M["Mock provider<br/>(stdout)"]
  BB --> M
```

- **Convex is the source of truth.** Every rule and permission is enforced in
  Convex functions; the UI only reflects them.
- **Outbound events use a transactional outbox:** the loan change and its
  event commit together, and delivery is asynchronous and at least once.
- **Inbound n8n calls are signed, replay-protected and idempotent.**

## Getting started

### Prerequisites

- Node.js 24 or newer (developed on 26), and pnpm 12 (`corepack enable` picks
  the version pinned in `package.json`).
- Docker with Compose v2, running. It's only needed for n8n.
- A free Clerk account. A Convex account is **optional**: without one, Convex
  runs a local backend on your machine.
- macOS or Linux. On Windows, use WSL 2.

### Quick start: one command

```sh
pnpm dev:all
```

The first run creates `.env.local` and stops to ask for Clerk keys:

1. Create an application in the [Clerk dashboard](https://dashboard.clerk.com)
   (email sign-in is enough).
2. Paste its **publishable key** and **secret key** into `.env.local` as
   `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`.
3. Run `pnpm dev:all` again.

It then starts everything and prints the URLs: the app on
http://localhost:3000 and n8n on http://localhost:5678. Sign up with an
address like `yourname+clerk_test@example.com` and the verification code
`424242`, which Clerk development instances accept without sending email.

`pnpm dev:all` (`scripts/dev.mjs`) runs the same tools as the manual setup
below and does the wiring for you. Every step is safe to repeat, so later
runs skip what's already done and are ready in about 15 seconds.

| Step | What it does |
|---|---|
| Install | Runs `pnpm install` if dependencies are missing. |
| Env files | Creates `.env.local` and `n8n/.env` from their templates. Generates the n8n encryption key and the two signing secrets. Never overwrites real values. |
| Clerk | Reads the Frontend API URL from the publishable key. Creates the `convex` JWT template through the Clerk Backend API if there isn't one. |
| Convex | Starts `convex dev`, which provisions a local backend if `.env.local` names no deployment. Sets the deployment env vars (issuer, webhook URL, secrets), changing only those that differ. Waits for the functions to deploy, then loads the demo data. |
| n8n | Runs `docker compose up`. Imports and publishes the three workflows when `n8n/workflows/` has changed since the last import. Shows LendLoop's n8n log lines in the terminal. |
| Next.js | Runs `next dev` on port 3000. |

Secrets go through files and stdin only. They never appear on a command line
or in the terminal.

**Ctrl+C** stops everything the command started, including n8n if it wasn't
already running.

**Options:**
- `--no-n8n` skips Docker. Loans still work; notifications are queued and
  retried, then show as failed in Admin.
- `--no-seed` skips the demo data.
- `--reimport-workflows` imports and publishes the workflows again even if
  they haven't changed.

To start n8n over from scratch, run `docker compose down -v`.

### Try the automation

1. Request a tool as one user. The lender's loan shows "Borrow request
   notification sent to the lender" under *Notifications* within seconds. The
   mock message also appears in the terminal as an `[n8n]` line.
2. The demo data includes an overdue loan. To run the reminder workflow now,
   open *LendLoop · B* in n8n and click **Execute workflow** (the "Run now
   (recovery)" trigger). From the CLI:

   ```sh
   docker compose exec -e N8N_RUNNERS_BROKER_PORT=5690 n8n n8n execute --id=LLoverdueRemind1
   ```

   The extra port avoids clashing with the running instance's task broker.
   Run it twice: the second run sends nothing.
3. To browse workflows and executions, open http://localhost:5678 and set up
   the owner account on your first visit. The workflows run without it.

**Failure drill:**

1. Add `LENDLOOP_MOCK_DELIVERY_FAILURE=true` to `n8n/.env`, then run
   `docker compose up -d --force-recreate`.
2. Approve or decline something. Convex retries the delivery, Workflow C
   records an incident, and Admin → Automation shows both.
3. Remove the line, run `docker compose up -d --force-recreate` again, and
   use *Retry now* on anything that gave up.

### Make yourself an administrator

Roles can't be changed from the app. An operator grants them with deployment credentials:

```sh
# Your Clerk user id ("user_…") is in the Clerk dashboard → Users.
pnpm exec convex run provisioning:setUserRole '{"clerkUserId":"user_…","role":"admin"}'
pnpm exec convex run provisioning:listAdmins
# Production: add --prod. Revoke with "role":"user". Every change is audited.
```

The user must have signed in once first. The *Admin* tab appears right away,
because the viewer query is reactive.

### Manual setup (what `pnpm dev:all` automates)

Use these steps to run the pieces in separate terminals, or to point at a
cloud Convex deployment.

**1. Install.** Run `pnpm install`, then `cp .env.example .env.local` and fill
in the Clerk keys.

**2. Convex.** Run `pnpm dev:convex` (= `npx convex dev`) and keep it running.

- Without a login it runs a local backend on `http://127.0.0.1:3210` (client)
  and `:3211` (HTTP actions). Run `npx convex login` to use a cloud dev
  deployment instead.
- It writes `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL` and
  `NEXT_PUBLIC_CONVEX_SITE_URL` into `.env.local`.
- It pushes the schema and functions, and regenerates `convex/_generated`.
- The first push fails until `CLERK_JWT_ISSUER_DOMAIN` is set (step 3). Once
  it is, `convex dev` deploys by itself.

> Workflow A needs Convex to reach the n8n webhook. With the **local** backend,
> `http://localhost:5678` works as is. A **cloud** deployment can't reach your
> laptop: expose n8n through an HTTPS tunnel and use that URL instead.

**3. Clerk.**

1. Connect Clerk to Convex. Either activate the **Convex integration** in
   Clerk (Dashboard → Integrations → Convex), or create a **JWT template named
   `convex`** with these claims:

   ```json
   {"aud": "convex", "given_name": "{{user.first_name}}", "nickname": "{{user.username}}"}
   ```

   The template is the minimal option: LendLoop reads only the first name,
   falling back to the username. `ConvexProviderWithClerk` uses the session
   token when its audience is `convex`, and otherwise requests the `convex`
   template.
2. Tell Convex which issuer to trust (the Clerk **Frontend API URL**):

   ```sh
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-app.clerk.accounts.dev
   ```

**4. Run the app.**

```sh
pnpm dev                       # http://localhost:3000
npx convex run seed:demoData   # optional: demo neighbors, tools and loans (incl. one overdue)
```

**5. n8n (Docker Compose).**

```sh
cp n8n/.env.example n8n/.env   # git-ignored
# Fill in N8N_ENCRYPTION_KEY and the two LENDLOOP_* secrets:
#   openssl rand -base64 48     (one value per secret; the two must differ)
# LENDLOOP_CONVEX_SITE_URL: http://host.docker.internal:3211 for a local backend,
#                           https://<deployment>.convex.site for a cloud one.
docker compose up -d
until curl -fsS http://localhost:5678/healthz/readiness >/dev/null; do sleep 2; done
```

Wait for readiness before running CLI commands: the first boot runs database
migrations. Then import and activate the workflows:

```sh
docker compose exec n8n n8n import:workflow --separate --input=/workflows
docker compose exec n8n n8n publish:workflow --id=LLerrorHandler01   # C first: A and B route failures to it
docker compose exec n8n n8n publish:workflow --id=LLloanEvents0001   # A
docker compose exec n8n n8n publish:workflow --id=LLoverdueRemind1   # B
docker compose restart n8n     # the running instance registers published workflows at startup
```

Finally, give Convex the webhook URL and the matching secrets. Piping the
values in keeps them out of your shell history and process list:

```sh
npx convex env set N8N_LOAN_EVENTS_WEBHOOK_URL http://localhost:5678/webhook/lendloop-loan-events
grep '^LENDLOOP_CONVEX_TO_N8N_SECRET=' n8n/.env | cut -d= -f2- | npx convex env set CONVEX_TO_N8N_SIGNING_SECRET
grep '^LENDLOOP_N8N_TO_CONVEX_SECRET=' n8n/.env | cut -d= -f2- | npx convex env set N8N_TO_CONVEX_SIGNING_SECRET
```

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL` | `.env.local` | Convex client and HTTP actions URLs (written by `convex dev`) |
| `CONVEX_DEPLOYMENT` | `.env.local` | Deployment used by the Convex CLI (written by `convex dev`) |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `.env.local` | Clerk publishable key (public by design) |
| `CLERK_SECRET_KEY` | `.env.local` | Clerk secret key (server only) |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL`, `…_SIGN_UP_URL`, `…_FALLBACK_REDIRECT_URL` | `.env.local` | Clerk routes (`/sign-in`, `/sign-up`, `/explore`) |
| `E2E_LENDER_EMAIL`, `E2E_BORROWER_EMAIL`, `E2E_PORT` | shell / CI | Playwright E2E users (Clerk dev instance) |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex env | Clerk Frontend API URL. **Required**: the deploy fails without it. |
| `N8N_LOAN_EVENTS_WEBHOOK_URL` | Convex env | Workflow A production webhook. HTTPS, or HTTP on loopback only. |
| `CONVEX_TO_N8N_SIGNING_SECRET` | Convex env | Signs loan events. Equals n8n's `LENDLOOP_CONVEX_TO_N8N_SECRET`. |
| `N8N_TO_CONVEX_SIGNING_SECRET` | Convex env | Verifies n8n requests. Equals n8n's `LENDLOOP_N8N_TO_CONVEX_SECRET`. |
| `N8N_ENCRYPTION_KEY` | `n8n/.env` | Encrypts n8n's stored credentials. Keep it stable. |
| `LENDLOOP_CONVEX_TO_N8N_SECRET`, `LENDLOOP_N8N_TO_CONVEX_SECRET` | `n8n/.env` | The two HMAC secrets, at least 32 characters each and different from each other |
| `LENDLOOP_CONVEX_SITE_URL` | `n8n/.env` | Convex HTTP actions origin (`.convex.site`, or `host.docker.internal:3211` locally) |
| `LENDLOOP_MOCK_DELIVERY_FAILURE` | `n8n/.env` (optional) | `true` makes the mock provider fail (failure drill) |

The n8n automation variables are optional in Convex on purpose: without them,
loans keep working and deliveries are recorded as failed and retried.
Placeholders are in [`.env.example`](.env.example) and
[`n8n/.env.example`](n8n/.env.example).

## Data model

| Table | Holds |
|---|---|
| `users` | One row per Clerk identity: Clerk id, first name, role, trusted badge. No email or phone. |
| `tools` | Listings: name, category, condition, description, owner, timestamps. Archived (not deleted) once any loan references them. |
| `loans` | Requests and loans: tool, lender, borrower, inclusive UTC date range, status, decision, cancellation and return times |
| `outboxEvents` | Transactional outbox: stable `eventId`, minimal payload, status (`pending`/`delivered`/`failed`), attempts, backoff, lease |
| `loanActivity` | What participants see under *Notifications*, deduplicated by `sourceKey` |
| `overdueReminders` | One row per (loan, UTC day): claim lease, outcome, attempts |
| `integrationRequests` | Request ids of signed n8n calls, with stored responses (replay protection, 24 h) |
| `automationIncidents` | Sanitized n8n failures, keyed by execution id |
| `auditEvents` | Role and badge changes, admin removals, replays, incident resolutions |

Indexes, relationships and the eleven invariants are in [architecture.md](docs/architecture.md#data-model).

## Loan lifecycle and rules

```
pending ──approve (lender)──▶ approved ──mark returned (lender)──▶ returned
   ├──decline (lender, or automatic)──▶ declined
   └──cancel (borrower)───────────────▶ cancelled
approved + endDate < today (UTC)  ⇒  shown as "overdue" (derived, never stored)
```

- You can't borrow your own tool.
- Dates are whole **UTC days**, and both ends are inclusive. A request must
  start today or later, last at most 30 days, and start within 180 days.
- Several borrowers may hold overlapping *pending* requests. **Approved loans
  for a tool never overlap.** This is enforced in a serializable Convex
  transaction and tested with concurrent approvals. Approving one request
  auto-declines the overlapping pending ones.
- Only the lender approves, declines or marks returned. Only the borrower cancels.
- Removing a listing is blocked while an approved loan is unreturned. Pending
  requests are then declined with notice. A listing with history is archived,
  so past loans stay readable. Admins follow the same rules.

## Integration signing (summary)

```
canonical = "LENDLOOP-HMAC-SHA256-V1\n" + METHOD + "\n" + PATH + "\n" + TIMESTAMP + "\n" + REQUEST_ID + "\n" + hex(sha256(raw body))
X-LendLoop-Signature: v1=hex(HMAC-SHA256(secret, canonical))   + X-LendLoop-Timestamp, X-LendLoop-Request-Id
```

- Each direction has its own secret.
- Verification uses the platform HMAC with constant-time comparison.
- Timestamps must be within ±300 s.
- Inbound requests get request-id replay protection, strict schemas and a 64 KiB body limit.
- Webhooks must use HTTPS outside localhost.

The full specification, with a test vector you can reproduce with `openssl`,
is in [integration-protocol.md](docs/integration-protocol.md).

## Authorization model

- Identity comes from the Clerk JWT that Convex verifies. **The role comes
  from the database**, never from the token or from arguments.
- Every public function starts with one of these helpers:
  - `requireUser`;
  - `requireAdmin`;
  - `requireOwnedTool`;
  - `requireLoanParticipant`, which answers `NOT_FOUND` to outsiders so loan
    ids can't be probed.
- New users are always `user`. No public function accepts a role.
- Admins can see everything and moderate, but can't act inside loans or grant
  roles.
- Trusted-lender status is a badge only. It grants no permissions, and admins
  can't set their own.
- Every function declares argument **and return** validators. Responses are
  explicit projections: the public catalog returns `{name, category}` and
  nothing else.

The full matrix is in [architecture.md](docs/architecture.md#authorization-model).

## Retries and idempotency

| Mechanism | Policy |
|---|---|
| Outbox delivery | 6 attempts; exponential backoff from 30 s, capped at 15 min, equal jitter; 10 s timeout; 60 s lease; cron sweep every 2 min; permanent failure on 400/413/415/422 |
| Exhausted events | `failed`, shown in Admin → Automation, *Retry now* (same `eventId`, audited) |
| Workflow A duplicates | Suppressed by `eventId` (n8n static data, 14 days) |
| n8n → Convex retries | Up to 3 tries with the **same request id and body**. Convex returns the stored response instead of re-running. |
| Reminders | `reminderKey = overdue:<loan>:<UTC date>`. At most one sent per loan per day and 3 attempts. 15 min claim lease. Re-running is safe. |
| Activity and incidents | Unique `sourceKey` and `executionId`, so retries never duplicate entries |

Delivery is **at least once**. The rare crash windows that can still produce
a duplicate notification are listed in
[integration-protocol.md](docs/integration-protocol.md#failure-scenarios),
including the case of a notification sent before its acknowledgement is
persisted.

## Testing

```sh
pnpm check          # lint + typecheck (app and Convex) + all Vitest suites
pnpm test:unit      # pure rules, signing, and the n8n Code nodes run against the Convex code
pnpm test:convex    # convex-test: real functions, schema and scheduler, in-memory
pnpm test:e2e       # Playwright, against the real stack (see below)
```

| Area | Examples (124 tests) |
|---|---|
| Authorization | Unauthenticated calls rejected. Public catalog fields. Other users' listings. Unrelated loans hidden. Admin-only operations. Role escalation, including a scan of every public function for role arguments. |
| Business rules | Own tool. Date ranges. Every invalid transition. Overlapping approvals, including **concurrent** ones. Listing removal blocked by active loans, and history preserved. |
| Integration security | Valid, invalid, wrong-secret, expired, future and tampered signatures. Wrong endpoint. Missing secret. Strict payloads. Replayed request ids. A documented test vector. |
| Reliability | Retries with backoff. Timeouts. Exhaustion and admin replay. Lost scheduled deliveries. Stale failure reports. Duplicate acknowledgements. Idempotent and concurrent reminder runs. Crashed runs recovered by lease expiry. Midnight crossover. |
| n8n workflows | The exported JSON is checked for secrets and wiring. The Code nodes are executed with the real signing code (verify, dedupe, pagination, partial failure, sanitized incidents). |
| E2E | Sign in → create listing → request (second user) → approve → realtime update → mark returned → activity. Signed-out redirects. |

**E2E setup:**

1. You need Clerk dev keys in `.env.local`, a running Convex backend (for
   example from `pnpm dev:all`, whose web server the tests reuse), and two
   Clerk users.
2. Create the users in the Clerk dashboard (Users → Create) with
   `+clerk_test` addresses.
3. Run:

```sh
set -a; . ./.env.local; set +a
E2E_LENDER_EMAIL=lender+clerk_test@example.com E2E_BORROWER_EMAIL=borrower+clerk_test@example.com pnpm test:e2e
```

Without those variables the E2E tests are skipped, not failed. In CI the E2E
job runs when the `E2E_ENABLED` variable and the `E2E_*` secrets are set.

## Security and data minimization

- **Least data:** a user record holds a first name and a Clerk id. No email,
  phone or avatar is stored. n8n receives opaque ids, dates, status and the
  tool name, and nothing that identifies a person directly.
- **Least privilege:**
  - participant-scoped loans;
  - owner-scoped listings;
  - admins can't grant roles;
  - operators use internal functions.
- **No secret sprawl:** secrets live in the Convex env and `n8n/.env` only.
  Exported workflows reference `$env`, and a test fails if a secret shape
  appears in them.
- **Safe failure reporting:**
  - users see only messages written for them;
  - logs are allow-listed fields;
  - incidents are sanitized one-liners with correlation ids;
  - activity labels are built from enums.
- **Web hardening:**
  - React escaping and no raw HTML;
  - a CSP (`frame-ancestors 'none'`, `object-src 'none'`, restricted `connect-src`);
  - `nosniff`, `Referrer-Policy`, `Permissions-Policy`;
  - no `X-Powered-By`.

The threat model and residual risks are in [security.md](docs/security.md).
No regulatory compliance is claimed.

## Known limitations

- Notifications are **mocked**: n8n logs them. A real provider is needed, ideally one that accepts the `eventId` as an idempotency key.
- **At-least-once** delivery. A duplicate notification is possible in rare
  crash windows, and so is a duplicate reminder after a manual re-run whose
  report was lost.
- No time-window **rate limiting** yet, only per-account count caps.
- The n8n Code nodes read secrets from the environment. Acceptable for a
  single-operator instance, but see security.md for production.
- Workflow A's duplicate list is per-instance n8n static data, which isn't
  suitable for n8n queue mode with several workers.
- Secret rotation has a short mismatch window (single secret per direction),
  which outbox retries absorb.
- English only, UTC only. Dates are shown as UTC calendar days.
- `pnpm dev:all` is verified on macOS with Docker Desktop. Linux should work
  (n8n reaches the host through `host-gateway`) but is untested. Windows needs
  WSL 2.
- No account deletion or data export flow yet.

## Production deployment

Before production, LendLoop needs:

- separate Convex and Clerk instances per environment;
- n8n in queue mode on Postgres behind TLS;
- secrets in a manager, with rotation;
- log shipping and alerts on exhausted deliveries and incidents;
- rate limits;
- backups and restore drills;
- a real notification provider with idempotency keys.

Each area, with what's implemented now, is in [docs/production.md](docs/production.md).

## What was verified

These were verified locally:

- `pnpm check` and the production build;
- the CI steps, run in a clean clone without `.env.local`;
- `pnpm dev:all` from a fresh clone with no env files, no Convex data and no
  n8n volume:
  - it installed dependencies, stopped for Clerk keys, then generated the
    secrets and created the Clerk template;
  - it provisioned a local Convex backend, deployed, seeded, and imported the
    workflows;
  - the E2E journey and the reminder workflow passed against it;
  - a second run skipped every setup step;
  - Ctrl+C stopped Convex, Next.js and n8n;
- the Playwright E2E journey against a real Clerk development instance and a
  local Convex backend;
- the n8n workflows on n8n 2.50.18 in Docker:
  - signed webhook accepted, and tampered, stale or unsigned requests rejected;
  - duplicate event suppressed;
  - reminders sent once across repeated runs;
  - failure drill → retries → incident recorded → recovery.

Not verified:

- the GitHub Actions run itself, since the workflow hasn't been pushed;
- a cloud Convex deployment talking to n8n over a public HTTPS tunnel;
- a real notification provider.
