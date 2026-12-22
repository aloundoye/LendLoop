import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { DELIVERY_POLICY } from "../../convex/domain/backoff";
import { verifyRequest } from "../../convex/domain/signing";
import {
  createTool,
  day,
  makeAdmin,
  NOW,
  OUTBOUND_SECRET,
  setupConvex,
  signIn,
  WEBHOOK_URL,
  type TestConvex,
} from "./setup";

type Captured = { url: string; init: RequestInit };

let t: TestConvex;
let calls: Captured[];
let respond: (call: number) => Promise<Response>;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  process.env.N8N_LOAN_EVENTS_WEBHOOK_URL = WEBHOOK_URL;
  process.env.CONVEX_TO_N8N_SIGNING_SECRET = OUTBOUND_SECRET;
  calls = [];
  respond = async () => Response.json({ status: "sent" });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return respond(calls.length);
  }) as typeof fetch;
  t = setupConvex();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.N8N_LOAN_EVENTS_WEBHOOK_URL;
  delete process.env.CONVEX_TO_N8N_SIGNING_SECRET;
  vi.useRealTimers();
});

async function requestedLoan() {
  const lender = await signIn(t, "Lena");
  const borrower = await signIn(t, "Bo");
  const toolId = await createTool(lender.as);
  const loanId = await borrower.as.mutation(api.loans.requestLoan, {
    toolId,
    startDate: day(1),
    endDate: day(2),
  });
  return { lender, borrower, toolId, loanId };
}

const outboxFor = (loanId: Id<"loans">) =>
  t.run((ctx) => ctx.db.query("outboxEvents").withIndex("by_loan", (q) => q.eq("loanId", loanId)).collect());
const activityFor = (loanId: Id<"loans">) =>
  t.run((ctx) =>
    ctx.db
      .query("loanActivity")
      .withIndex("by_loan_occurred", (q) => q.eq("loanId", loanId))
      .collect(),
  );
const drain = () => t.finishAllScheduledFunctions(vi.runAllTimers);

describe("transactional outbox", () => {
  it("writes the loan change and its event in the same mutation", async () => {
    const { loanId, lender } = await requestedLoan();
    const [event] = await outboxFor(loanId);
    expect(event).toMatchObject({ type: "loan.requested", status: "pending", attempts: 0 });
    expect(event.payload).toMatchObject({
      schemaVersion: 1,
      eventId: event.eventId,
      type: "loan.requested",
      loan: { id: loanId, status: "pending", startDate: day(1), endDate: day(2) },
      tool: { name: "Cordless drill" },
      recipient: { userId: lender.userId, role: "lender" },
    });
  });

  it("sends only the minimum: no names, descriptions or contact details", async () => {
    const { loanId } = await requestedLoan();
    const [event] = await outboxFor(loanId);
    const serialized = JSON.stringify(event.payload);
    expect(serialized).not.toMatch(/Lena|Bo"|displayName|description|email|18V drill/);
    expect(Object.keys(event.payload).sort()).toEqual(
      ["correlationId", "eventId", "loan", "occurredAt", "recipient", "schemaVersion", "tool", "type"].sort(),
    );
  });

  it("writes no event when the business mutation fails", async () => {
    const lender = await signIn(t, "Lena");
    const toolId = await createTool(lender.as);
    await expect(
      lender.as.mutation(api.loans.requestLoan, { toolId, startDate: day(1), endDate: day(2) }),
    ).rejects.toThrow();
    expect(await t.run((ctx) => ctx.db.query("outboxEvents").collect())).toEqual([]);
  });
});

describe("delivery", () => {
  it("delivers a signed request and records the notification once", async () => {
    const { loanId, lender } = await requestedLoan();
    await drain();

    expect(calls).toHaveLength(1);
    const [{ url, init }] = calls;
    expect(url).toBe(WEBHOOK_URL);
    const headers = new Headers(init.headers);
    const verification = await verifyRequest({
      secret: OUTBOUND_SECRET,
      method: "POST",
      path: new URL(url).pathname,
      headers,
      rawBody: new TextEncoder().encode(String(init.body)),
      nowSeconds: Math.floor(Date.now() / 1000),
    });
    expect(verification.ok).toBe(true);
    const [event] = await outboxFor(loanId);
    expect(headers.get("x-lendloop-event-id")).toBe(event.eventId);
    expect(JSON.parse(String(init.body))).toEqual(event.payload);

    expect(event).toMatchObject({ status: "delivered", attempts: 1 });
    const activity = await lender.as.query(api.loans.loanActivity, { loanId });
    expect(activity).toEqual([
      expect.objectContaining({ kind: "notification_sent", label: "Borrow request notification sent to the lender" }),
    ]);
  });

  it("retries failed deliveries with backoff until they succeed", async () => {
    respond = async (call) => (call < 3 ? new Response("boom", { status: 500 }) : Response.json({ status: "sent" }));
    const { loanId } = await requestedLoan();

    vi.runOnlyPendingTimers();
    await t.finishInProgressScheduledFunctions();
    const [afterFirst] = await outboxFor(loanId);
    expect(afterFirst).toMatchObject({ status: "pending", attempts: 1, lastError: { code: "http_500", httpStatus: 500 } });
    const delay = afterFirst.nextAttemptAt - Date.now();
    expect(delay).toBeGreaterThanOrEqual(DELIVERY_POLICY.baseDelayMs / 2);
    expect(delay).toBeLessThanOrEqual(DELIVERY_POLICY.baseDelayMs);

    await drain();
    const [final] = await outboxFor(loanId);
    expect(final).toMatchObject({ status: "delivered", attempts: 3 });
    expect(final.lastError).toBeUndefined();
    expect(calls).toHaveLength(3);
    expect(await activityFor(loanId)).toHaveLength(1);
  });

  it("retries network errors and timeouts", async () => {
    respond = async (call) => {
      if (call === 1) throw new TypeError("fetch failed");
      if (call === 2) {
        const signal = calls[1].init.signal!;
        return await new Promise<Response>((_, reject) =>
          signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
        );
      }
      return Response.json({ status: "sent" });
    };
    const { loanId } = await requestedLoan();
    await drain();
    const [event] = await outboxFor(loanId);
    expect(event).toMatchObject({ status: "delivered", attempts: 3 });
  });

  it("makes exhausted events visible, and an admin replay recovers them", async () => {
    respond = async () => new Response("unavailable", { status: 503 });
    const { loanId, lender } = await requestedLoan();
    await drain();

    const [failed] = await outboxFor(loanId);
    expect(failed).toMatchObject({
      status: "failed",
      attempts: DELIVERY_POLICY.maxAttempts,
      lastError: { code: "http_503" },
    });
    expect(calls).toHaveLength(DELIVERY_POLICY.maxAttempts);
    expect(await lender.as.query(api.loans.loanActivity, { loanId })).toEqual([
      expect.objectContaining({
        kind: "notification_failed",
        label: "Borrow request notification to the lender failed to deliver",
      }),
    ]);

    const admin = await signIn(t, "Ada");
    await makeAdmin(t, admin.userId);
    const overview = await admin.as.query(api.admin.automationOverview, {});
    expect(overview.failedEvents).toEqual([
      expect.objectContaining({ eventId: failed.eventId, errorCode: "http_503", correlationId: failed.correlationId }),
    ]);

    respond = async () => Response.json({ status: "sent" });
    await admin.as.mutation(api.admin.replayOutboxEvent, { outboxId: failed._id });
    await drain();
    const [replayed] = await outboxFor(loanId);
    expect(replayed).toMatchObject({ status: "delivered", replayCount: 1, eventId: failed.eventId });
    const kinds = (await activityFor(loanId)).map((entry) => entry.kind);
    expect(kinds.sort()).toEqual(["notification_failed", "notification_sent"]);
    expect((await admin.as.query(api.admin.automationOverview, {})).failedEvents).toEqual([]);
  });

  it("does not retry payloads n8n rejects as invalid", async () => {
    respond = async () => new Response("bad", { status: 422 });
    const { loanId } = await requestedLoan();
    await drain();
    expect((await outboxFor(loanId))[0]).toMatchObject({ status: "failed", attempts: 1 });
  });

  it("refuses plain-HTTP webhook URLs outside localhost without calling them", async () => {
    process.env.N8N_LOAN_EVENTS_WEBHOOK_URL = "http://n8n.example.test/webhook/lendloop-loan-events";
    const { loanId } = await requestedLoan();
    await drain();
    expect(calls).toHaveLength(0);
    expect((await outboxFor(loanId))[0]).toMatchObject({ status: "failed", lastError: { code: "insecure_url" } });
  });

  it("never lets automation failures affect the loan itself", async () => {
    respond = async () => new Response("down", { status: 503 });
    const { loanId, lender } = await requestedLoan();
    await lender.as.mutation(api.loans.approveLoan, { loanId });
    await drain();
    expect((await t.run((ctx) => ctx.db.get("loans", loanId)))?.status).toBe("approved");
  });
});

describe("idempotency and recovery", () => {
  it("ignores duplicate acknowledgements", async () => {
    const { loanId } = await requestedLoan();
    const [event] = await outboxFor(loanId);
    await t.mutation(internal.automation.outbox.markDelivered, { outboxId: event._id, attempt: 1 });
    await t.mutation(internal.automation.outbox.markDelivered, { outboxId: event._id, attempt: 1 });
    expect(await activityFor(loanId)).toHaveLength(1);
  });

  it("re-delivers events whose scheduled delivery was lost, sending them once", async () => {
    const { loanId } = await requestedLoan();
    // Pretend the scheduled action vanished: time passes without running it.
    vi.setSystemTime(new Date(NOW.getTime() + 5 * 60_000));
    const rescheduled = await t.mutation(internal.automation.outbox.sweepStalledEvents, {});
    expect(rescheduled).toBe(1);
    await drain();
    expect(calls).toHaveLength(1); // the original and the swept delivery raced; one claim won
    expect((await outboxFor(loanId))[0]).toMatchObject({ status: "delivered" });
  });

  it("ignores stale failure reports from an attempt that no longer owns the event", async () => {
    const { loanId } = await requestedLoan();
    const [event] = await outboxFor(loanId);
    await t.mutation(internal.automation.outbox.recordDeliveryFailure, {
      outboxId: event._id,
      attempt: 7,
      error: { code: "http_500" },
      retryable: true,
    });
    expect((await outboxFor(loanId))[0]).toMatchObject({ status: "pending", attempts: 0 });
  });
});
