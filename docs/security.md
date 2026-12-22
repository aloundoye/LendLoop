# Security and privacy

A lightweight threat model for LendLoop, the controls that are **implemented**,
and the risks that remain. Production hardening that is *not* implemented is
in [production.md](production.md). LendLoop makes no claim of regulatory
compliance (GDPR, HIPAA, SOC 2 or otherwise). The section at the end explains
which decisions would carry over to a privacy-sensitive system.

## Assets

| Asset | Why it matters |
|---|---|
| Loan records (who borrows what, when, from whom) | Reveal people's movements and possessions. This is the most sensitive data in the system. |
| Identity linkage (Clerk user id ↔ LendLoop user) | Lets an attacker act as someone else. |
| Roles and trusted-lender flags | Admin access exposes all loans. The badge influences who neighbors trust. |
| Signing secrets (two directions) | Allow forging loan events to n8n or reminder and incident writes to Convex. |
| n8n instance (encryption key, execution history) | Holds the secrets in its environment and payloads in its execution logs. |
| Audit log and incidents | Needed to investigate abuse and failures. |
| Availability of loan operations | Automation problems must not stop lending. |

## Actors and trust boundaries

- **Visitor (anonymous):** sees only tool names and categories.
- **Signed-in neighbor:** borrower and/or lender. Trusted only for their own resources.
- **Administrator:** moderation and operations. Can't approve loans or grant roles.
- **Operator:** holds deployment credentials (Convex CLI, Docker host). Grants roles and seeds data.
- **n8n:** a separate system, authenticated by HMAC and trusted only for the narrow operations its endpoints allow.
- **Clerk:** identity provider. Its JWT is trusted after Convex verifies it (issuer, signature through JWKS, `aud = convex`).

The boundary diagram is in [architecture.md](architecture.md#components-and-trust-boundaries).

## Threats and mitigations

| # | Threat (OWASP Top 10 2021) | Mitigation in LendLoop | Tested by |
|---|---|---|---|
| T1 | Calling Convex functions directly, bypassing the UI (A01 Broken access control) | Every public query and mutation starts with `requireUser`, `requireAdmin`, `requireOwnedTool` or `requireLoanParticipant`. The Next.js route guard is only a convenience. | `tests/convex/authorization.test.ts` |
| T2 | IDOR: reading or acting on someone else's loan or listing by id (A01) | Participant check on every loan read and write. Non-participants get `NOT_FOUND`, the same as a missing id, so ids can't be probed. Ownership is derived from the identity and never accepted as an argument. | "hides unrelated loans…", "prevents users from editing…" |
| T3 | Privilege escalation (A01, A04) | The role is read from the database, never from the token or arguments. New users are always `user`. No public function accepts a role. `setUserRole` is internal (deployment credentials only) and audited. Admins can't change their own trusted flag. | "privilege escalation" suite (it also enumerates the public API for role arguments) |
| T4 | Forged or tampered webhook/API calls (A08 Software and data integrity) | HMAC-SHA256 over method, path, timestamp, request id and raw-body digest. Constant-time verification. Strict schemas. Separate secrets per direction. | `signing.test.ts`, `integrations.test.ts`, `n8n-workflows.test.ts` |
| T5 | Replay of captured requests (A08) | ±300 s timestamp window. Request ids are stored with the body hash in the same transaction as the work: a repeat returns the stored response and runs nothing, and a reused id with a different body gets `409`. Workflow A deduplicates on `eventId`. | "replay protection", "Workflow A: duplicate suppression" |
| T6 | Sensitive data exposure through public or overly broad responses (A01, A04) | Explicit `returns` validators and projections on every function. The public catalog returns `{name, category}` only. `explore` shows the owner's first name and badge, not an id. No email or phone is stored at all. | "public catalog exposes only…", "summarizes availability… without exposing owner ids" |
| T7 | Sensitive data leaving to n8n (A04) | The loan-event payload contains ids, dates, status and the tool name only. The recipient is an opaque user id. There are no names, contacts or descriptions. | "sends only the minimum…" |
| T8 | XSS (A03 Injection) | All user text is rendered as text by React. There is no `dangerouslySetInnerHTML`. Input rejects control characters and caps lengths. Activity labels are built from enums. CSP: `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, and `connect-src` limited to Convex and Clerk. | "keeps HTML as inert text" |
| T9 | Leaking secrets or internals in errors and logs (A09, A05) | Users see only `ConvexError` messages written for them. Everything else becomes a generic message. Logs are allow-listed JSON fields (ids and codes, never payloads, signatures or upstream error text). Incident messages are sanitized on both sides: one line, credentials, emails and long hex redacted, at most 300 characters. | "operational text sanitization", "Workflow C … sanitized" |
| T10 | Secrets in source, exported workflows, client bundles or git (A05, A02) | Secrets exist only in the Convex env and `n8n/.env` (git-ignored). Workflows read `$env.LENDLOOP_*`. The only `NEXT_PUBLIC_*` values are the Convex URL and the Clerk publishable key. | "contain no secrets or credentials" |
| T11 | SSRF through the webhook URL (A10) | The URL comes only from deployment configuration, never from users. HTTPS is required except on loopback. Credentials, query and fragment are refused. Redirects are not followed. | "refuses plain-HTTP webhook URLs…" |
| T12 | Resource abuse: request spam, oversized payloads, unbounded scans (A04) | Per-account caps (25 listings, 10 pending requests per borrower, 50 per tool). Bounded loan length and booking horizon. Every list is paginated or capped. A 64 KiB body cap and size checks before parsing on the HTTP endpoints. | "limits how many pending requests…" |
| T13 | Race conditions breaking invariants (A04) | Approvals run in serializable Convex transactions. The overlap check reads an index range that conflicting approvals also write. | "keeps the invariant under concurrent approval attempts" |
| T14 | Automation failure corrupting loans or blocking users | The outbox decouples delivery. Failures are recorded on the event and never touch the loan. The UI works with n8n down. | "never lets automation failures affect the loan itself" |
| T15 | Vulnerable dependencies (A06) | Pinned lockfile. CI runs `pnpm audit --prod`, and Dependabot proposes updates (`.github/`). | CI |
| T16 | Clickjacking | `frame-ancestors 'none'`. | — |
| T17 | Session or token misuse (A07) | Clerk handles credentials, MFA options, bot protection and session rotation. Convex accepts only tokens for the `convex` audience. | — |

Baseline response headers (from `next.config.ts`): `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, a restrictive
`Permissions-Policy` and `Cross-Origin-Opener-Policy`. `X-Powered-By` is removed.

## Data minimization and privacy by design

- **Collect less:** a user record is the Clerk id, a first name, role, badge
  and timestamps. No email, phone, address or avatar is stored or sent
  anywhere. Display names come from the token's `given_name`; LendLoop
  doesn't need the email claim even if the token carries one.
- **Show less:** visitors see names and categories. Neighbors see first names
  and availability, not other people's loans. Loan details and activity are
  visible to their two participants. Admins see loan metadata for moderation,
  but not other users' activity streams or integration payloads.
- **Send less:** n8n gets opaque ids, and a notification provider would
  resolve contact details on its own side.
- **Keep less:** replay records expire after 24 h and delivered outbox events
  after 30 days (daily prune cron). n8n execution history is pruned after 7
  days. Workflow A's duplicate list expires entries after 14 days.
- **Explain failures without the data:** activity labels are derived from
  enums. Incidents hold a sanitized one-line message plus ids that correlate
  with logs.

## Auditability

- `auditEvents` records role changes (operator), trusted-badge changes,
  admin listing removals, outbox replays and incident resolutions, each with
  actor and target. Admins can view the latest entries in Admin → Automation.
- A `correlationId` links one user action to its outbox events, delivery
  logs, n8n executions and incidents.
- Structured JSON logs (`logEvent`) in Convex and n8n (`docker compose logs n8n`).

## Residual risks and accepted trade-offs

| Risk | Why it remains | Mitigation path |
|---|---|---|
| **n8n Code nodes can read the environment** (`N8N_BLOCK_ENV_ACCESS_IN_NODE=false`), so anyone who can edit workflows on that instance can read the signing secrets. | Signing in Code nodes needs the secret. n8n's built-in webhook header auth can't verify an HMAC over the raw body. | Production: restrict editor access to operators, or move signing to n8n credentials or an external-secrets store and a custom node. See production.md. |
| **Duplicate notifications or reminders are possible** in rare crash windows. | Delivery is at least once by design. The mock provider can't deduplicate. | Use a provider that accepts idempotency keys (`eventId`, `reminderKey`). See the failure scenarios in integration-protocol.md. |
| **CSP `script-src` is permissive**: Clerk's standard mode allows inline scripts and any `https:` origin (plus `'unsafe-eval'` outside production). | A nonce-based policy (Clerk strict mode) requires dynamic rendering of every page. | Revisit with Clerk strict mode if pages become dynamic. XSS is mainly prevented by React escaping and the absence of raw HTML rendering. |
| **No time-based rate limiting.** Only count caps are implemented. | Clerk's bot protection covers sign-up. Count caps bound the damage per account. | Add Convex's rate-limiter component on `requestLoan` and `createTool`, and an edge rate limit on `/integrations/*`. |
| **Single secret per direction** means rotation has a short mismatch window. | Kept the protocol simple. | Dual-secret verification during rotation. |
| **Admins see all loan metadata.** | Required for moderation. | Every privileged *write* is audited. Audit admin *reads* too if the data becomes more sensitive. |
| **The audit log is append-only by convention**, not cryptographically tamper-evident. | Operators with database access could alter it. | Ship audit events to an external write-once store. |
| **Local n8n uses HTTP on 127.0.0.1.** | Local development only. Convex refuses non-loopback HTTP webhooks. | TLS and a private network in production. |
| **First names are visible to all signed-in users** (as lender names). | A neighborhood marketplace needs some identity. | Opt-in display names or initials. |
| **Public catalog is enumerable** (names and categories). | That is the intended public view. | Cap is 48 entries. Add pagination with rate limits if it grows. |

## Carrying this over to privacy-sensitive domains (e.g. healthcare)

LendLoop isn't a healthcare system and claims no compliance. These patterns
would carry over:

- **Authorization in the data layer**, with participant-scoped records and
  `NOT_FOUND` for outsiders. This is the same shape as patient-record access
  limited to the care team.
- **Explicit response projections** and *never returning raw documents*. That
  maps directly to "minimum necessary" disclosure.
- **Opaque identifiers at integration boundaries.** Downstream systems (here
  n8n) never receive direct identifiers, so a compromised automation tier
  leaks far less.
- **Signed, replay-protected, idempotent integrations** with correlation ids.
  Integrity and traceability of every cross-system write.
- **Sanitized operational data:** failures are diagnosable from ids and codes
  without copying payloads into logs or incident tools.
- **Separation of duties:** admins moderate, operators grant roles, and
  nobody grants themselves privileges. Privileged actions are audited.
- **Retention by design:** short-lived technical records are pruned on a
  schedule, and user-facing history is kept deliberately.

A real health deployment would also need:

- a formal risk analysis;
- signed agreements with processors (Clerk, Convex, n8n hosting, notification provider);
- encryption-key management and access reviews;
- tamper-evident audit logs, including reads;
- data-subject rights workflows;
- breach procedures.

None of these are implemented here.
