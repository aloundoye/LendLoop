# Integration protocol: Convex ⇄ n8n

How LendLoop and n8n talk to each other: the signing scheme, the endpoints,
retries and idempotency, and what happens when something fails. The source
of truth for signing is [`convex/domain/signing.ts`](../convex/domain/signing.ts).
The n8n Code nodes implement the same scheme with `node:crypto`, and
`tests/unit/n8n-workflows.test.ts` runs those nodes against the Convex code.

## Directions and secrets

| Direction | Used by | Convex env var | n8n env var |
|---|---|---|---|
| Convex → n8n | Workflow A webhook (loan events) | `CONVEX_TO_N8N_SIGNING_SECRET` | `LENDLOOP_CONVEX_TO_N8N_SECRET` |
| n8n → Convex | Workflow B (reminders), Workflow C (incidents) | `N8N_TO_CONVEX_SIGNING_SECRET` | `LENDLOOP_N8N_TO_CONVEX_SECRET` |

- Each direction has its own secret. A leaked inbound secret lets someone call
  the Convex endpoints but not forge loan events to n8n, and the reverse is
  also true.
- Secrets must be at least 32 characters. Both sides refuse shorter ones.
  Generate them with `openssl rand -base64 48`.
- Secrets live only in the Convex deployment environment and in `n8n/.env`.
  They never appear in source code, in the exported workflows (which reference
  `$env.*`), in logs, or in client bundles.

## Signature scheme `LENDLOOP-HMAC-SHA256-V1`

### Canonical string

Six lines joined with a single `\n` (LF), with no trailing newline:

```
LENDLOOP-HMAC-SHA256-V1
<METHOD>
<PATH>
<TIMESTAMP>
<REQUEST_ID>
<BODY_SHA256>
```

| Field | Rule |
|---|---|
| `METHOD` | HTTP method, uppercased (`POST`). |
| `PATH` | URL pathname exactly as sent, starting with `/`. No scheme, host, query or fragment. The endpoints reject any request that has a query string. |
| `TIMESTAMP` | Unix time in whole seconds, decimal ASCII, 1 to 12 digits. |
| `REQUEST_ID` | 16 to 64 characters of `[A-Za-z0-9-]` (a UUID in practice). New for every logical request; reused only when retrying that same request. |
| `BODY_SHA256` | Lowercase hex SHA-256 of the **raw body bytes** as transmitted. Not re-serialized JSON: the verifier hashes the bytes it received. |

The signature is `hex(HMAC-SHA256(secret, UTF-8(canonical)))`, sent as
`v1=<64 lowercase hex chars>`.

### Headers

| Header | Value |
|---|---|
| `X-LendLoop-Timestamp` | `TIMESTAMP` |
| `X-LendLoop-Request-Id` | `REQUEST_ID` |
| `X-LendLoop-Signature` | `v1=<hex>` |
| `Content-Type` | `application/json` |

Loan-event webhooks also carry `X-LendLoop-Event-Id` and
`X-LendLoop-Correlation-Id` for tracing. They aren't signed, but both values
also appear inside the signed body, and the body is what n8n trusts.

### Verification (both sides)

1. Reject if any of the three headers is missing or malformed (regexes as above).
2. Reject if `|now − timestamp| > 300 s`. The tolerance applies in both
   directions, which covers clock skew and stale captures.
3. Hash the raw body, rebuild the canonical string from the verifier's own
   view of method and path, and compute the HMAC.
4. Compare in constant time: `crypto.subtle.verify` in Convex,
   `crypto.timingSafeEqual` in n8n after a length check.
5. Only then parse JSON and validate the payload strictly. The Convex side
   uses Zod `.strict()` schemas, so unknown keys are rejected.

All authentication failures return a generic `401 {"error":"unauthorized"}`.
The precise reason (`missing_headers`, `malformed_headers`, `stale_timestamp`,
`bad_signature`) is logged server-side only, so the responses can't be used as
an oracle.

The scheme uses the platform's HMAC and SHA-256 (Web Crypto, `node:crypto`).
No cryptographic primitive is implemented by hand.

### Worked example

This example is pinned by a unit test (`tests/unit/signing.test.ts`, "documented test vector").

```
secret     = docs-example-secret-not-for-real-use-0123
method     = POST
path       = /integrations/n8n/overdue-reminders/claim
timestamp  = 1798000000
request id = b6d0f3a2-9c41-4e7b-8f15-2a6c9e0d4b71
body       = {"runId":"3f1e2d4c-5b6a-4789-8abc-def012345678","runDate":null,"cursor":null,"batchSize":50}

sha256(body) = 91c6c581684ce8015449760839e7725ee7368ac5ae9cae5850144069607a9c73
signature    = v1=fd07350f46593063b38cb81ac7e49fece0291978d164d6efcb15b0f9dc2dab0c
```

Reproduce it with OpenSSL:

```sh
BODY='{"runId":"3f1e2d4c-5b6a-4789-8abc-def012345678","runDate":null,"cursor":null,"batchSize":50}'
D=$(printf '%s' "$BODY" | openssl dgst -sha256 -hex | awk '{print $NF}')
printf 'LENDLOOP-HMAC-SHA256-V1\nPOST\n/integrations/n8n/overdue-reminders/claim\n1798000000\nb6d0f3a2-9c41-4e7b-8f15-2a6c9e0d4b71\n%s' "$D" \
  | openssl dgst -sha256 -hmac 'docs-example-secret-not-for-real-use-0123' -hex
```

## Convex → n8n: loan events (Workflow A)

`POST {N8N_LOAN_EVENTS_WEBHOOK_URL}`, for example
`https://n8n.example.org/webhook/lendloop-loan-events`. HTTPS is required.
Plain HTTP is accepted only for `localhost`, `127.0.0.1` and `[::1]`
(`resolveWebhookTarget`). URLs containing credentials, a query or a fragment
are refused, and redirects are not followed.

Body (`schemaVersion` 1, exactly these fields):

```json
{
  "schemaVersion": 1,
  "eventId": "0b9a3c1e-7d2f-4e8a-9b6c-5f4e3d2c1b0a",
  "type": "loan.approved",
  "occurredAt": "2026-12-22T10:15:00.000Z",
  "correlationId": "7f3c9a2e-41d0-4b8e-9c55-2a6f1e0b7d34",
  "loan": { "id": "k57…", "status": "approved", "startDate": "2026-12-24", "endDate": "2026-12-26" },
  "tool": { "name": "Cordless drill with two batteries" },
  "recipient": { "userId": "j97…", "role": "borrower" }
}
```

- `type` is one of `loan.requested`, `loan.approved`, `loan.declined`,
  `loan.cancelled` or `loan.returned`.
- `loan.closedReason` is present only on system declines (`listing_removed`,
  `dates_unavailable`).
- The recipient is an **opaque LendLoop user id**. No names, emails, phone
  numbers or descriptions leave Convex. A real notification channel resolves
  the address on its own side.

n8n's responses:

| Status | Meaning | Convex reaction |
|---|---|---|
| `200 {"status":"sent"}` | Verified, notified (mock) and remembered. | `delivered`, plus activity "… notification sent". |
| `200 {"status":"duplicate"}` | Event id already notified. | `delivered`. No second notification. |
| `401` | Signature, timestamp or headers rejected. | Retry: a clock or secret problem may be transient. |
| `400` / `413` / `415` / `422` | Body missing or invalid. | **Permanent**: `failed` at once. Retrying the same payload can't help. |
| `5xx`, timeout, network error | n8n or the provider failed. The n8n error workflow (C) records an incident. | Retry with backoff. |

## n8n → Convex: signed HTTP endpoints

Base URL: the deployment's **`.convex.site`** origin (HTTP actions), not
`.convex.cloud`. Every endpoint is `POST` with `application/json`, a body of
at most 64 KiB and no query string.

Checks run in this order, cheapest first:

1. Secret configured. Otherwise `503 integration_not_configured`.
2. No query string. Otherwise `400`.
3. JSON content type. Otherwise `415`.
4. Body size. Otherwise `413`.
5. Signature and timestamp. Otherwise `401`.
6. JSON parse, then strict schema. Otherwise `400 invalid_payload`, listing the offending field paths but not their values.
7. Idempotent mutation.

### `POST /integrations/n8n/overdue-reminders/claim`

```json
{ "runId": "<uuid>", "runDate": null, "cursor": null, "batchSize": 50 }
```

- First page: `runDate: null` and `cursor: null`.
- Later pages send back the `runDate` and `cursor` from the previous response.
- `batchSize` is between 1 and 50.

Response `200`:

```json
{
  "runDate": "2026-12-22",
  "reminders": [
    { "reminderKey": "overdue:k57…:2026-12-22", "loanId": "k57…", "recipientUserId": "j97…",
      "toolName": "Extension ladder (6 m)", "dueDate": "2026-12-20", "daysOverdue": 2 }
  ],
  "cursor": "…",
  "isDone": false
}
```

Each returned loan is **claimed** for this `runId` with a 15-minute lease.
Loans already reminded today, leased by another run, already claimed by this
run, or out of attempts for today are skipped. `409 {"error":"run_date_changed"}`
means the run crossed midnight UTC. The workflow stops and the next day's run
takes over.

### `POST /integrations/n8n/overdue-reminders/results`

```json
{ "runId": "<uuid>", "results": [ { "reminderKey": "overdue:k57…:2026-12-22", "outcome": "sent" },
                                    { "reminderKey": "overdue:x12…:2026-12-22", "outcome": "failed", "errorCode": "provider_error" } ] }
```

The request takes 1 to 50 results. The response is
`200 {"accepted": n, "ignored": n, "unknown": n}`, with these rules:

- `sent` is final, and a repeated `sent` is a no-op (`ignored`).
- A `sent` from a run whose lease expired is still accepted, because the
  reminder did go out.
- A `failed` is accepted only from the run that owns the claim.
- When a reminder reaches the daily attempt limit, the borrower's loan shows
  "Overdue reminder could not be delivered".

### `POST /integrations/n8n/workflow-failures`

```json
{ "executionId": "118", "workflowId": "LLloanEvents0001", "workflowName": "LendLoop · A · Loan event notifications",
  "nodeName": "Notify recipient (mock)", "correlationId": "7f3c9a2e-…",
  "message": "Mock notification provider unavailable [correlationId=7f3c9a2e-…]",
  "occurredAt": "2026-12-22T10:15:03.000Z" }
```

- Identifiers are restricted to `[A-Za-z0-9_-]{1,64}`.
- `message` is at most 2,000 characters. Convex keeps the first line only,
  redacts signatures, bearer tokens, JWTs, API keys, emails and long hex
  strings, and stores at most 300 characters (`sanitizeOperationalText`).
- Recording is idempotent per `executionId`: the response is `201 {"status":"recorded"}` the first time, and `200 {"status":"duplicate"}` for a repeat.

### Replay protection and idempotent responses

Every request id is stored with its endpoint, body hash and response, in the
**same transaction** as the work (`runIdempotent`, table `integrationRequests`,
kept for 24 h, which is longer than the 300 s timestamp window):

| Situation | Result |
|---|---|
| New request id | Work runs; response stored. |
| Same id, same endpoint and body (an n8n retry after a lost response) | Stored response returned with header `Idempotent-Replayed: true`. The work does **not** run again. |
| Same id, different body or endpoint | `409 request_id_reused`. |
| Captured request replayed after 300 s | `401`: the timestamp is outside the window. |

The n8n side (the `signedPost` helper shared by B and C) retries `5xx`, `429` and
network errors up to 3 times. Delays are 1 s and then 3 s, with a 10 s timeout
per call. Retries reuse the **same request id and body**, with a fresh
timestamp and signature, which is what makes them safe.

## Reliability

### Outbox delivery (Convex → n8n)

```mermaid
stateDiagram-v2
  [*] --> pending: business mutation commits (same transaction)
  pending --> delivered: 2xx
  pending --> pending: retryable error, attempts left (backoff)
  pending --> failed: permanent 4xx, or 6th attempt failed
  failed --> pending: admin "Retry now" (audited)
```

| Setting | Value (`DELIVERY_POLICY`) |
|---|---|
| Attempts | 6, including the first |
| Backoff | Exponential, `30 s · 2^(n−1)`, capped at 15 min, with "equal jitter" (the delay is between half and all of that value) |
| Lease per attempt | 60 s (stops a parallel sweep sending the same event) |
| Network timeout | 10 s per webhook call |
| Stalled-event sweep | Cron every 2 min reschedules `pending` events that are overdue by more than 60 s and not leased |

- A delivery's outcome never changes the loan. The loan change is already
  committed by the time delivery starts.
- Every notification failure is recorded on the outbox row and shown as
  activity on the loan.
- Exhausted events stay `failed` until an admin replays them. Replay resets
  the attempt count, keeps the **same `eventId`** and increments `replayCount`.

### Idempotency keys

| Key | Scope | Where enforced |
|---|---|---|
| `eventId` (UUID) | One loan event, stable across retries and replays | Workflow A duplicate check (n8n static data, 14 days, at most 10,000 ids) |
| Request id | One HTTP request to Convex, stable across n8n retries | `integrationRequests` (24 h) |
| `reminderKey = overdue:<loanId>:<YYYY-MM-DD>` | One reminder per loan per UTC day | `overdueReminders` row |
| Activity `sourceKey` (`notification:<eventId>`, `reminder:<reminderKey>`, …) | One activity entry | `loanActivity` unique lookup |
| `executionId` | One failed n8n execution | `automationIncidents` |
| `correlationId` (UUID) | One user action, across all of its events, logs and incidents | Carried in payloads, log lines and error messages (`[correlationId=…]`) |

### Reminder policy (Workflow B)

- At most **one successful reminder per overdue loan per UTC day**, and at
  most 3 attempts per loan per day.
- A run claims at most 20 pages of 50 (1,000 reminders). Anything left over
  is picked up by the next run.
- A run whose reminders failed (or whose outcomes couldn't be reported)
  **fails visibly**: the error workflow records an incident with the run id
  as `correlationId`. Re-running the workflow ("Run now (recovery)" in n8n)
  retries only what isn't `sent`.

## Failure scenarios

| Scenario | What happens | User-visible effect |
|---|---|---|
| n8n is down or unreachable | Each attempt fails (`network_error`/`timeout`) and is retried with backoff, then marked `failed` after 6 attempts. | Loan unaffected. The notification is late, or shows as "failed to deliver". Admin sees it under "Notifications that gave up" and can replay it. |
| **n8n sends the notification but Convex never receives the 2xx** (timeout, connection drop) | Convex retries with the same `eventId`. Workflow A finds the id in its "already notified" list and answers `200 duplicate` without notifying again. | One notification, delivered once. |
| …and n8n crashed between sending and remembering the event id | The retry isn't recognized as a duplicate and the user is **notified twice**. This is the at-least-once trade-off. Exactly-once needs the provider to deduplicate on the `eventId` (an idempotency key), which a mock or plain SMTP provider doesn't. | Possible duplicate notification. |
| The same event reaches n8n twice in parallel | The duplicate check isn't transactional, so both executions may notify. Rare: Convex sends one attempt at a time, so a retry has to arrive while a timed-out earlier attempt is still running inside n8n. | Possible duplicate notification. |
| Delivery action crashes after claiming an attempt | The lease expires after 60 s and the 2-minute sweep reschedules the event. | Notification a few minutes late. |
| A 2xx arrives after the event was marked failed | The 2xx is authoritative: the event becomes `delivered` and the activity reads "sent". The earlier failure entry stays, as history. | Correct final state. |
| Signing secret missing or mismatched | Convex records `secret_not_configured` or `http_401` and retries, then fails after 6 attempts. n8n's verify node throws on a missing secret, so Workflow C records an incident. Inbound endpoints answer `503`/`401`. | Notifications delayed until fixed. Admins can replay once fixed. |
| Workflow B crashes mid-run | Its claimed reminders keep their 15-minute leases. After they expire, a re-run (or tomorrow's run) claims them again. | Reminder late. |
| Workflow B sends a reminder but can't report it (3 failed tries) | The run throws, an incident is recorded and the claim stays until its lease expires. A re-run would **send that reminder again**. This is the at-least-once trade-off, the same as above. | Possible duplicate reminder after a manual re-run. |
| Workflow B run crosses midnight UTC | `409 run_date_changed`: the run stops and the next day's run starts fresh. | None. |
| Two Workflow B runs at the same time | Leases make the second run skip loans the first one holds. | No duplicate reminders. |
| Workflow C can't reach Convex | The error workflow itself fails, logs `lendloop.incident_report_failed` and stays in n8n's execution list. The failure is never silently dropped. | Operators must check n8n executions. See production.md for alerting. |
| Someone replays a captured request | Within 300 s, a reused request id returns the stored response and does nothing new. After 300 s, `401`. A captured webhook replayed to n8n is caught by the event-id duplicate check. | None. |

## Secret rotation

Each side accepts exactly one secret per direction. Rotating means a short
window where signatures don't match:

1. Generate a new secret.
2. Update n8n (`n8n/.env`, then `docker compose up -d --force-recreate`) and Convex
   (`npx convex env set …`) back to back.
3. Loan events that fail during the gap are retried automatically. If the gap
   outlasts the six attempts, replay them from Admin → Automation.
4. Re-run Workflow B if it ran during the gap.

Zero-downtime rotation (verifiers accept a current and a previous secret) is
listed under future work in [production.md](production.md).
