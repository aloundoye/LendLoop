import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { addDays } from "../../convex/domain/dates";
import { INTEGRATION_PATHS } from "../../convex/integrations/schemas";
import {
  createTool,
  day,
  INBOUND_SECRET,
  makeAdmin,
  NOW,
  setupConvex,
  signedFetch,
  signIn,
  TODAY,
  type TestConvex,
} from "./setup";

let t: TestConvex;
const DAY_MS = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  process.env.N8N_TO_CONVEX_SIGNING_SECRET = INBOUND_SECRET;
  t = setupConvex();
});
afterEach(() => {
  delete process.env.N8N_TO_CONVEX_SIGNING_SECRET;
  vi.useRealTimers();
});

type ClaimResponse = {
  runDate: string;
  reminders: Array<{
    reminderKey: string;
    loanId: string;
    recipientUserId: string;
    toolName: string;
    dueDate: string;
    daysOverdue: number;
  }>;
  cursor: string;
  isDone: boolean;
};

/** Creates `count` approved loans and moves the clock until they're overdue. */
async function overdueLoans(count: number) {
  const lender = await signIn(t, "Lena");
  const borrower = await signIn(t, "Bo");
  const loanIds: Id<"loans">[] = [];
  for (let i = 0; i < count; i++) {
    const toolId = await createTool(lender.as, `Tool ${i}`);
    const loanId = await borrower.as.mutation(api.loans.requestLoan, {
      toolId,
      startDate: day(0),
      endDate: day(1),
    });
    await lender.as.mutation(api.loans.approveLoan, { loanId });
    loanIds.push(loanId);
  }
  vi.setSystemTime(new Date(NOW.getTime() + 3 * DAY_MS)); // ended day(1), now day(3)
  return { lender, borrower, loanIds, today: addDays(TODAY, 3) };
}

const claim = (runId: string, extra: Partial<{ runDate: string | null; cursor: string | null; batchSize: number }> = {}) =>
  signedFetch(t, INTEGRATION_PATHS.claimReminders, {
    runId,
    runDate: null,
    cursor: null,
    batchSize: 50,
    ...extra,
  });

const report = (runId: string, results: Array<{ reminderKey: string; outcome: "sent" | "failed"; errorCode?: string }>) =>
  signedFetch(t, INTEGRATION_PATHS.reminderResults, { runId, results });

const RUN_A = "0b8c9a3e-3c0e-4f4f-9a38-1a1f6c1e0a01";
const RUN_B = "0b8c9a3e-3c0e-4f4f-9a38-1a1f6c1e0a02";

describe("request authentication", () => {
  it("accepts a valid signature", async () => {
    const response = await claim(RUN_A);
    expect(response.status).toBe(200);
  });

  it("rejects an invalid signature, a missing signature and the wrong secret", async () => {
    const wrongSecret = await signedFetch(
      t,
      INTEGRATION_PATHS.claimReminders,
      { runId: RUN_A, runDate: null, cursor: null, batchSize: 5 },
      { secret: "not-the-right-secret-0123456789abcdef0123" },
    );
    expect(wrongSecret.status).toBe(401);
    expect(await wrongSecret.json()).toEqual({ error: "unauthorized" });

    const unsigned = await t.fetch(INTEGRATION_PATHS.claimReminders, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ runId: RUN_A, runDate: null, cursor: null, batchSize: 5 }),
    });
    expect(unsigned.status).toBe(401);
  });

  it("rejects expired and future timestamps", async () => {
    const now = Math.floor(Date.now() / 1000);
    for (const timestampSeconds of [now - 301, now + 301]) {
      const response = await signedFetch(
        t,
        INTEGRATION_PATHS.claimReminders,
        { runId: RUN_A, runDate: null, cursor: null, batchSize: 5 },
        { timestampSeconds },
      );
      expect(response.status).toBe(401);
    }
  });

  it("rejects a payload modified after signing", async () => {
    const signed = JSON.stringify({ runId: RUN_A, runDate: null, cursor: null, batchSize: 5 });
    const tampered = JSON.stringify({ runId: RUN_A, runDate: null, cursor: null, batchSize: 50 });
    const response = await signedFetch(t, INTEGRATION_PATHS.claimReminders, null, {
      signedBody: signed,
      rawBody: tampered,
    });
    expect(response.status).toBe(401);
  });

  it("rejects a signature made for a different endpoint", async () => {
    const response = await signedFetch(
      t,
      INTEGRATION_PATHS.claimReminders,
      { runId: RUN_A, runDate: null, cursor: null, batchSize: 5 },
      { signedPath: INTEGRATION_PATHS.reminderResults },
    );
    expect(response.status).toBe(401);
  });

  it("fails closed when the secret isn't configured", async () => {
    delete process.env.N8N_TO_CONVEX_SIGNING_SECRET;
    expect((await claim(RUN_A)).status).toBe(503);
  });

  it("validates payloads strictly", async () => {
    const extraField = await signedFetch(t, INTEGRATION_PATHS.claimReminders, {
      runId: RUN_A,
      runDate: null,
      cursor: null,
      batchSize: 5,
      admin: true,
    });
    expect(extraField.status).toBe(400);
    const tooBig = await claim(RUN_A, { batchSize: 500 });
    expect(tooBig.status).toBe(400);
    expect(await tooBig.json()).toMatchObject({ error: "invalid_payload", fields: ["batchSize"] });
    const badJson = await signedFetch(t, INTEGRATION_PATHS.claimReminders, null, { rawBody: "{not json" });
    expect(badJson.status).toBe(400);
  });
});

describe("replay protection", () => {
  it("returns the stored response for a replayed request without re-running it", async () => {
    const { loanIds } = await overdueLoans(1);
    const requestId = "5d1f2b8e-7a6c-4e3b-9f10-112233445566";
    const body = { runId: RUN_A, runDate: null, cursor: null, batchSize: 50 };
    const first = await signedFetch(t, INTEGRATION_PATHS.claimReminders, body, { requestId });
    const replay = await signedFetch(t, INTEGRATION_PATHS.claimReminders, body, { requestId });
    expect(replay.status).toBe(200);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    expect(await replay.json()).toEqual(await first.json());
    const reminders = await t.run((ctx) => ctx.db.query("overdueReminders").collect());
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({ loanId: loanIds[0], attempts: 1 });
  });

  it("rejects a request id reused with a different body", async () => {
    const requestId = "5d1f2b8e-7a6c-4e3b-9f10-112233445567";
    await signedFetch(t, INTEGRATION_PATHS.claimReminders, { runId: RUN_A, runDate: null, cursor: null, batchSize: 5 }, { requestId });
    const reused = await signedFetch(
      t,
      INTEGRATION_PATHS.claimReminders,
      { runId: RUN_B, runDate: null, cursor: null, batchSize: 5 },
      { requestId },
    );
    expect(reused.status).toBe(409);
    expect(await reused.json()).toEqual({ error: "request_id_reused" });
  });
});

describe("overdue reminders (Workflow B)", () => {
  it("returns only minimal data for each overdue loan", async () => {
    const { loanIds, borrower, today } = await overdueLoans(1);
    const body = (await (await claim(RUN_A)).json()) as ClaimResponse;
    expect(body).toMatchObject({ runDate: today, isDone: true });
    expect(body.reminders).toEqual([
      {
        reminderKey: `overdue:${loanIds[0]}:${today}`,
        loanId: loanIds[0],
        recipientUserId: borrower.userId,
        toolName: "Tool 0",
        dueDate: day(1),
        daysOverdue: 2,
      },
    ]);
  });

  it("pages through overdue loans in bounded batches", async () => {
    await overdueLoans(5);
    const first = (await (await claim(RUN_A, { batchSize: 2 })).json()) as ClaimResponse;
    expect(first.reminders).toHaveLength(2);
    expect(first.isDone).toBe(false);
    let cursor = first.cursor;
    let total = first.reminders.length;
    for (let page = 0; page < 5 && cursor; page++) {
      const next = (await (await claim(RUN_A, { batchSize: 2, runDate: first.runDate, cursor })).json()) as ClaimResponse;
      total += next.reminders.length;
      if (next.isDone) break;
      cursor = next.cursor;
    }
    expect(total).toBe(5);
  });

  it("does not send duplicate reminders on repeated or concurrent runs", async () => {
    await overdueLoans(2);
    const runA = (await (await claim(RUN_A)).json()) as ClaimResponse;
    expect(runA.reminders).toHaveLength(2);
    // A concurrent run while A holds the leases gets nothing.
    const runB = (await (await claim(RUN_B)).json()) as ClaimResponse;
    expect(runB.reminders).toHaveLength(0);

    await report(
      RUN_A,
      runA.reminders.map((r) => ({ reminderKey: r.reminderKey, outcome: "sent" as const })),
    );
    // Later the same day, after leases would have expired, still nothing.
    vi.setSystemTime(new Date(Date.now() + 60 * 60_000));
    const rerun = (await (await claim("0b8c9a3e-3c0e-4f4f-9a38-1a1f6c1e0a03")).json()) as ClaimResponse;
    expect(rerun.reminders).toHaveLength(0);
  });

  it("records a reminder outcome once, even if reported twice", async () => {
    const { loanIds, borrower } = await overdueLoans(1);
    const runA = (await (await claim(RUN_A)).json()) as ClaimResponse;
    const results = [{ reminderKey: runA.reminders[0].reminderKey, outcome: "sent" as const }];
    expect(await (await report(RUN_A, results)).json()).toEqual({ accepted: 1, ignored: 0, unknown: 0 });
    expect(await (await report(RUN_A, results)).json()).toEqual({ accepted: 0, ignored: 1, unknown: 0 });
    const activity = await borrower.as.query(api.loans.loanActivity, { loanId: loanIds[0] });
    expect(activity).toEqual([expect.objectContaining({ kind: "reminder_sent", label: "Overdue reminder sent" })]);
  });

  it("recovers partial failures: failed reminders are retried by the next run", async () => {
    await overdueLoans(2);
    const runA = (await (await claim(RUN_A)).json()) as ClaimResponse;
    const [ok, broken] = runA.reminders;
    await report(RUN_A, [
      { reminderKey: ok.reminderKey, outcome: "sent" },
      { reminderKey: broken.reminderKey, outcome: "failed", errorCode: "provider_timeout" },
    ]);

    const admin = await signIn(t, "Ada");
    await makeAdmin(t, admin.userId);
    const overview = await admin.as.query(api.admin.automationOverview, {});
    expect(overview.failedReminders).toEqual([
      expect.objectContaining({ attempts: 1, errorCode: "provider_timeout" }),
    ]);

    // The same run doesn't loop on its own failure; the next run retries it.
    const sameRun = (await (await claim(RUN_A)).json()) as ClaimResponse;
    expect(sameRun.reminders).toHaveLength(0);
    const runB = (await (await claim(RUN_B)).json()) as ClaimResponse;
    expect(runB.reminders.map((r) => r.reminderKey)).toEqual([broken.reminderKey]);
  });

  it("recovers a crashed run once its leases expire", async () => {
    await overdueLoans(1);
    const runA = (await (await claim(RUN_A)).json()) as ClaimResponse;
    expect(runA.reminders).toHaveLength(1);
    // Run A dies without reporting. Before the lease expires nobody can claim it...
    expect(((await (await claim(RUN_B)).json()) as ClaimResponse).reminders).toHaveLength(0);
    // ...after it expires, the next run can.
    vi.setSystemTime(new Date(Date.now() + 16 * 60_000));
    const runC = (await (await claim("0b8c9a3e-3c0e-4f4f-9a38-1a1f6c1e0a03")).json()) as ClaimResponse;
    expect(runC.reminders).toHaveLength(1);
    // A late "failed" report from the dead run can't clobber the new claim.
    expect(
      await (await report(RUN_A, [{ reminderKey: runA.reminders[0].reminderKey, outcome: "failed" }])).json(),
    ).toEqual({ accepted: 0, ignored: 1, unknown: 0 });
  });

  it("stops retrying a loan after the daily attempt limit and shows the failure", async () => {
    const { loanIds, borrower } = await overdueLoans(1);
    const runs = ["0b8c9a3e-3c0e-4f4f-9a38-1a1f6c1e0b01", "0b8c9a3e-3c0e-4f4f-9a38-1a1f6c1e0b02", "0b8c9a3e-3c0e-4f4f-9a38-1a1f6c1e0b03"];
    for (const runId of runs) {
      const page = (await (await claim(runId)).json()) as ClaimResponse;
      expect(page.reminders).toHaveLength(1);
      await report(runId, [{ reminderKey: page.reminders[0].reminderKey, outcome: "failed" }]);
    }
    const fourth = (await (await claim("0b8c9a3e-3c0e-4f4f-9a38-1a1f6c1e0b04")).json()) as ClaimResponse;
    expect(fourth.reminders).toHaveLength(0);
    const activity = await borrower.as.query(api.loans.loanActivity, { loanId: loanIds[0] });
    expect(activity.map((entry) => entry.kind)).toEqual(["reminder_failed"]);
  });

  it("stops a run that crosses midnight UTC", async () => {
    await overdueLoans(1);
    const response = await claim(RUN_A, { runDate: TODAY, cursor: null });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "run_date_changed" });
  });

  it("ignores loans that are returned or not yet overdue", async () => {
    const { lender, loanIds } = await overdueLoans(2);
    await lender.as.mutation(api.loans.markLoanReturned, { loanId: loanIds[0] });
    const page = (await (await claim(RUN_A)).json()) as ClaimResponse;
    expect(page.reminders.map((r) => r.loanId)).toEqual([loanIds[1]]);
  });
});

describe("workflow failures (Workflow C)", () => {
  const failure = {
    executionId: "1234",
    workflowId: "LLoverdueRemind1",
    workflowName: "LendLoop · B · Daily overdue reminders",
    nodeName: "Fetch overdue page",
    correlationId: "0b8c9a3e-3c0e-4f4f-9a38-1a1f6c1e0a01",
    message: "Request failed with status 500 token=abc123secret\n    at stack frame",
    occurredAt: "2026-03-10T12:00:00.000Z",
  };

  it("records a sanitized incident once per execution", async () => {
    expect((await signedFetch(t, INTEGRATION_PATHS.workflowFailures, failure)).status).toBe(201);
    const duplicate = await signedFetch(t, INTEGRATION_PATHS.workflowFailures, failure);
    expect(await duplicate.json()).toEqual({ status: "duplicate" });

    const incidents = await t.run((ctx) => ctx.db.query("automationIncidents").collect());
    expect(incidents).toHaveLength(1);
    expect(incidents[0].message).not.toContain("abc123secret");
    expect(incidents[0].message).not.toContain("stack frame");
    expect(incidents[0]).toMatchObject({ correlationId: failure.correlationId, status: "open" });

    const admin = await signIn(t, "Ada");
    await makeAdmin(t, admin.userId);
    const overview = await admin.as.query(api.admin.automationOverview, {});
    expect(overview.openIncidents).toHaveLength(1);
    await admin.as.mutation(api.admin.resolveIncident, { incidentId: incidents[0]._id });
    expect((await admin.as.query(api.admin.automationOverview, {})).openIncidents).toEqual([]);
  });
});
