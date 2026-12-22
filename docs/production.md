# Production considerations

What would change before LendLoop serves real neighbors. Each area separates
**implemented** (in this repository, today) from **recommended** (not built).

## Deployment architecture

```mermaid
flowchart LR
  U["Users"] -->|HTTPS| V["Next.js on a managed host<br/>(e.g. Vercel), preview + prod"]
  U -->|WSS| CX["Convex Cloud<br/>prod deployment"]
  V --> CK["Clerk production instance<br/>custom domain"]
  CX -->|"HTTPS, signed"| GW["TLS ingress / WAF"]
  GW --> N8["n8n (queue mode)<br/>main + workers"]
  N8 -->|"HTTPS, signed"| CX
  N8 --- PG[("PostgreSQL<br/>backups, PITR")]
  N8 --- RD[("Redis<br/>queue")]
  N8 --> NP["Notification provider<br/>(email/SMS/push, idempotency keys)"]
  N8 --> OBS["Logs, metrics, alerts"]
  CX --> OBS
```

| Area | Implemented | Recommended |
|---|---|---|
| App hosting | `next build` / `next start`. Static landing page, partially prerendered app pages. | A managed host with preview deployments per PR, and production deploys from `main` only. |
| Backend | Convex (local dev backend or any Convex deployment). `convex.config.ts` declares the required env vars, so a deploy fails fast if one is missing. | Separate Convex **dev**, **preview** and **prod** deployments. `npx convex deploy` from CI with a deploy key. |
| Identity | Clerk dev instance, Convex JWT audience check. | Clerk production instance on a custom domain, MFA available, bot protection and email verification enforced, session lifetime reviewed. |
| Automation | n8n 2.50.18 in Docker Compose on 127.0.0.1, SQLite in a named volume. | n8n in **queue mode** (main plus workers, Redis) with **PostgreSQL**, behind TLS, on a private network. Convex reaches it only through an ingress that exposes `/webhook/lendloop-*` and nothing else. The editor stays behind SSO/VPN. |

## Persistent n8n storage and backups

- **Implemented:** a named volume (`n8n_data`) holds the database and the
  encryption key. Execution history is pruned after 7 days. Workflows are
  exported to git (`n8n/workflows/`).
- **Recommended:**
  - Store n8n's data in managed PostgreSQL, with daily snapshots and
    point-in-time recovery.
  - Back up `N8N_ENCRYPTION_KEY` in a secrets manager. Without it, stored
    credentials can't be decrypted.
  - Treat git as the source of truth for workflows and import them in CI or
    at deploy time, instead of editing production workflows by hand.

## TLS and network security

- **Implemented:**
  - Convex refuses non-HTTPS webhook URLs except on loopback, and doesn't
    follow redirects.
  - Convex endpoints are HTTPS by default.
  - n8n is bound to 127.0.0.1 locally.
  - Baseline security headers and CSP (see security.md).
- **Recommended:**
  - Terminate TLS in front of n8n, with HSTS on the app domain (most hosts
    add it).
  - Rate-limit `/webhook/*` and `/integrations/*` at the edge or WAF.
  - Optionally allow-list Convex's egress IPs where the plan provides them.
  - Run the n8n editor on a separate hostname from webhooks.

## Secrets and rotation

- **Implemented:**
  - Separate HMAC secrets per direction, each at least 32 characters.
  - Secrets are held only in the Convex env and `n8n/.env`.
  - No secrets in git or exported workflows; a test checks the workflows.
- **Recommended:**
  - Store secrets in a manager (Doppler, Vault, AWS/GCP secret managers) and
    inject them into Convex and n8n at deploy time.
  - Rotate every 90 days and immediately when staff leave.
  - Add **dual-secret verification** (accept current and previous) so
    rotation has no mismatch window.
  - Restrict n8n workflow editing to operators, or move signing out of Code
    nodes, because env access exposes the secrets to workflow authors
    (security.md, residual risks).
  - Rotate Clerk keys and the Convex deploy key on the same schedule.

## Observability and alerting

- **Implemented:**
  - Structured JSON logs in Convex (`logEvent`) and n8n.
  - Correlation ids across loan actions, outbox events, n8n executions and
    incidents.
  - The Admin → Automation page shows gave-up notifications, queued events,
    failed reminders, open incidents and the audit log.
- **Recommended:**
  - Stream Convex logs (log streams) and n8n logs to a log platform.
  - Alert on:
    - `outbox.delivery_exhausted`;
    - more than N pending events older than 15 minutes;
    - any open `automationIncidents`;
    - Workflow B not completing by 09:30 UTC (a dead-man's switch: B pings a
      heartbeat at the end of each run);
    - `integration.rejected` spikes, which may mean a probe or a secret
      mismatch;
    - `lendloop.incident_report_failed` in n8n logs.
  - Dashboards for delivery latency and success rate.

## Audit logging and retention

- **Implemented:**
  - `auditEvents` covers role changes, badge changes, admin removals, replays
    and incident resolution.
  - Pruning: replay records after 24 h, delivered outbox events after 30
    days, n8n executions after 7 days.
  - Loan activity and failed events are kept.
- **Recommended:**
  - Write a retention policy per table (for example loans for N years,
    activity for 1 year, incidents for 90 days after resolution) and
    implement it as crons.
  - Export audit events to write-once storage.
  - Log admin *reads* if loan data is considered sensitive.
  - Support account deletion: anonymize the `users` row and keep loans
    referentially intact.

## Rate limiting and abuse prevention

- **Implemented:**
  - Count limits per account and per tool.
  - Bounded date ranges, paginated or capped lists.
  - 64 KiB body cap on integration endpoints.
  - Clerk bot protection on sign-up and sign-in.
- **Recommended:**
  - Time-window limits with the Convex rate-limiter component (for example
    20 requests per user per hour on `requestLoan`, 10 per hour on
    `createTool`).
  - Edge limits on public routes.
  - Content moderation for listing text.
  - A report-listing flow for neighbors.

## Disaster recovery

- **Implemented:**
  - The loan state is safe in Convex whatever happens to automation.
  - The outbox lets notifications catch up after an n8n outage.
  - The reminder workflow is safe to re-run.
- **Recommended:**
  - Convex scheduled backups (or snapshot export) with a tested restore
    runbook.
  - Postgres PITR for n8n.
  - Documented RPO and RTO targets, for example RPO 1 h and RTO 4 h.
  - A quarterly restore drill.
  - Runbooks for:
    - "n8n down for hours": each event retries for roughly 8 to 15 minutes, then goes to
      failed; replay them from Admin → Automation.
    - "secret leaked": rotate, then audit `integrationRequests` and the
      incidents.

## Dependency and vulnerability scanning

- **Implemented:**
  - pnpm lockfile.
  - CI (`.github/workflows/ci.yml`) runs `pnpm audit --prod` and fails on
    high-severity advisories.
  - Dependabot (`.github/dependabot.yml`) updates npm packages, Actions and
    the n8n Docker image weekly.
  - The n8n image is pinned to an exact version.
- **Recommended:**
  - CodeQL or Semgrep on PRs.
  - Container image scanning (Trivy) for n8n.
  - Secret scanning with push protection.
  - SBOM generation on release.
  - Renovate-style grouping for framework upgrades (Next.js, Clerk, Convex move fast).

## CI/CD and environment separation

- **Implemented:** CI runs lint, type checks (app and Convex), unit and
  Convex tests and a production build on every push and PR. E2E tests need
  real Clerk keys, so they are run on demand.
- **Recommended:**
  - Required checks on `main`.
  - Preview deployments, each with its own Convex preview deployment and a
    Clerk dev instance.
  - E2E against preview on every PR, using CI secrets.
  - Production deploys gated on green CI and a manual approval.
  - Run `npx convex deploy` before the frontend deploy.
  - Import n8n workflows per environment, with environment-specific
    `LENDLOOP_*` variables.

## Scalability and workflow concurrency

- **Implemented:**
  - All queries use indexes.
  - Approval and removal scans are bounded by per-tool limits.
  - Outbox delivery is one scheduled action per event, with leases.
  - Workflow B pages through overdue loans 50 at a time, at most 1,000 per run.
  - Leases make concurrent runs safe.
- **Recommended:**
  - Use n8n queue mode with several workers. Workflow A is stateless apart
    from its duplicate list, which should move to Redis or a database table
    with a unique key (it's per-instance static data today).
  - Keep one active schedule for Workflow B. Concurrent runs are safe but
    wasteful.
  - Monitor Convex function duration and bandwidth.
  - If the outbox grows large, batch deliveries or move to a delivery
    component (for example Convex Workpool) for concurrency control.

## Privacy and regulatory considerations

- **Implemented:** see security.md (data minimization, opaque ids to n8n, no
  contact data stored, sanitized operational data). No compliance is claimed.
- **Recommended:**
  - A privacy notice and lawful basis for processing loan data.
  - Data processing agreements with Clerk, Convex, the n8n host and the
    notification provider.
  - Check data residency (Convex and Clerk regions).
  - Data export and deletion on request.
  - A DPIA if usage grows or sensitive categories appear.

## Notification provider delivery guarantees

- **Implemented:**
  - At-least-once delivery to n8n.
  - Duplicate suppression on `eventId` inside Workflow A (best effort).
  - Stable idempotency keys (`eventId`, `reminderKey`) in every payload.
  - The mock provider only logs.
- **Recommended:**
  - Pick a provider that accepts an **idempotency key**, and pass `eventId`
    or `reminderKey` as that key. This closes the duplicate window described
    in integration-protocol.md.
  - The provider resolves the recipient's address from the opaque user id
    (via a Clerk lookup inside n8n, with a scoped key).
  - Handle provider bounces and complaints with webhooks back to Convex.
  - Respect user notification preferences and quiet hours.
  - Don't claim exactly-once delivery: even with idempotency keys, end-user
    channels like email can't guarantee it.
