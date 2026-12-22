import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { signRequest, verifyRequest } from "../../convex/domain/signing";

/**
 * Tests the exported n8n workflows as shipped: the JavaScript inside each Code
 * node is extracted from the JSON and executed with the same globals n8n
 * provides ($env, $input, $json, this.helpers, require). Signatures are
 * produced and checked with the Convex implementation, so both directions of
 * the protocol are verified across the two codebases.
 */

const WORKFLOW_DIR = path.resolve(__dirname, "../../n8n/workflows");
type Node = { name: string; type: string; parameters: Record<string, unknown> };
type Workflow = { id: string; name: string; nodes: Node[]; settings: Record<string, unknown> };

const workflows: Record<string, Workflow> = Object.fromEntries(
  readdirSync(WORKFLOW_DIR)
    .filter((file) => file.endsWith(".json"))
    .map((file) => [file, JSON.parse(readFileSync(path.join(WORKFLOW_DIR, file), "utf8")) as Workflow]),
);
const byId = (id: string) => {
  const wf = Object.values(workflows).find((w) => w.id === id);
  if (!wf) throw new Error(`workflow ${id} not exported`);
  return wf;
};
const codeOf = (wf: Workflow, nodeName: string) => {
  const node = wf.nodes.find((n) => n.name === nodeName);
  if (!node) throw new Error(`node ${nodeName} missing`);
  return node.parameters.jsCode as string;
};

const nodeRequire = createRequire(import.meta.url);
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (
  ...args: string[]
) => (...args: unknown[]) => Promise<unknown>;

type Item = { json: Record<string, unknown>; binary?: Record<string, unknown> };
function runCode(
  code: string,
  opts: {
    env: Record<string, string>;
    items?: Item[];
    json?: Record<string, unknown>;
    helpers?: Record<string, unknown>;
    staticData?: Record<string, unknown>;
  },
) {
  const items = opts.items ?? [];
  const $input = { first: () => items[0], all: () => items };
  const staticData = opts.staticData ?? {};
  const fn = new AsyncFunction("$env", "$input", "$json", "$getWorkflowStaticData", "require", "console", code);
  const quiet = { log: () => {}, error: () => {}, warn: () => {} };
  return fn.call(
    { helpers: opts.helpers ?? {} },
    opts.env,
    $input,
    opts.json ?? {},
    () => staticData,
    nodeRequire,
    quiet,
  );
}

const INBOUND = "n8n-to-convex-test-secret-0123456789abcdef";
const OUTBOUND = "convex-to-n8n-test-secret-0123456789abcdef";
const env = {
  LENDLOOP_CONVEX_TO_N8N_SECRET: OUTBOUND,
  LENDLOOP_N8N_TO_CONVEX_SECRET: INBOUND,
  LENDLOOP_CONVEX_SITE_URL: "https://example.convex.site",
};

describe("exported workflows", () => {
  it("exports workflows A, B and C", () => {
    expect(Object.values(workflows).map((w) => w.id).sort()).toEqual(
      ["LLerrorHandler01", "LLloanEvents0001", "LLoverdueRemind1"].sort(),
    );
  });

  it("route failures of A and B to the error workflow", () => {
    expect(byId("LLloanEvents0001").settings.errorWorkflow).toBe("LLerrorHandler01");
    expect(byId("LLoverdueRemind1").settings.errorWorkflow).toBe("LLerrorHandler01");
  });

  it("contain no secrets or credentials", () => {
    for (const [file, wf] of Object.entries(workflows)) {
      const text = JSON.stringify(wf);
      expect(text, file).not.toMatch(/"credentials"\s*:/);
      // Long random-looking tokens (base64/hex secrets) must not appear.
      expect(text, file).not.toMatch(/[A-Za-z0-9+/]{40,}={0,2}/);
      const envNames = [...text.matchAll(/\$env\.([A-Z0-9_]+)/g)].map((m) => m[1]);
      for (const name of envNames) {
        expect(name, file).toMatch(/^LENDLOOP_/);
      }
    }
  });

  it("verifies Workflow A over the raw body and runs daily at 09:00 UTC for B", () => {
    const webhook = byId("LLloanEvents0001").nodes.find((n) => n.type === "n8n-nodes-base.webhook");
    expect(webhook?.parameters).toMatchObject({ httpMethod: "POST", options: { rawBody: true } });
    const schedule = byId("LLoverdueRemind1").nodes.find((n) => n.type === "n8n-nodes-base.scheduleTrigger");
    expect(JSON.stringify(schedule?.parameters)).toContain("0 9 * * *");
    expect(byId("LLoverdueRemind1").settings.timezone).toBe("UTC");
  });
});

describe("Workflow A: signature verification node", () => {
  const verify = codeOf(byId("LLloanEvents0001"), "Verify signature & payload");
  const WEBHOOK_PATH = "/webhook/lendloop-loan-events";
  const event = {
    schemaVersion: 1,
    eventId: "0d5a7f2e-6f0c-4d3e-9a51-3c2f1b0a9e88",
    type: "loan.approved",
    occurredAt: "2026-03-10T12:00:00.000Z",
    correlationId: "6c1f0b7a-2e4d-4f8a-b9c3-1d2e3f4a5b6c",
    loan: { id: "jn7abc", status: "approved", startDate: "2026-03-12", endDate: "2026-03-14" },
    tool: { name: "Cordless drill" },
    recipient: { userId: "k57xyz", role: "borrower" },
  };

  async function deliver(
    body: string,
    opts: { secret?: string; path?: string; timestampSeconds?: number; signedBody?: string } = {},
  ) {
    const headers = await signRequest({
      secret: opts.secret ?? OUTBOUND,
      method: "POST",
      path: opts.path ?? WEBHOOK_PATH,
      body: opts.signedBody ?? body,
      timestampSeconds: opts.timestampSeconds ?? Math.floor(Date.now() / 1000),
      requestId: "8f14e45f-ceea-467a-9575-6f9b2a1c7d3e",
    });
    const result = (await runCode(verify, {
      env,
      items: [{ json: { headers, webhookUrl: `https://n8n.example.test${WEBHOOK_PATH}` }, binary: { data: {} } }],
      helpers: { getBinaryDataBuffer: async () => Buffer.from(body, "utf8") },
    })) as Item[];
    return result[0]!.json;
  }

  it("accepts a request signed by Convex and passes on only the needed fields", async () => {
    const out = await deliver(JSON.stringify(event));
    expect(out).toMatchObject({ ok: true, eventId: event.eventId, type: "loan.approved", toolName: "Cordless drill" });
    expect(out.recipient).toEqual({ userId: "k57xyz", role: "borrower" });
  });

  it("rejects a modified body", async () => {
    const signed = JSON.stringify(event);
    const out = await deliver(signed.replace("drill", "drilL"), { signedBody: signed });
    expect(out).toEqual({ ok: false, status: 401, reason: "unauthorized" });
  });

  it("rejects the wrong secret, a different path and a stale timestamp", async () => {
    const body = JSON.stringify(event);
    expect(await deliver(body, { secret: "some-other-secret-that-is-long-enough-1234" })).toMatchObject({ status: 401 });
    expect(await deliver(body, { path: "/webhook/other" })).toMatchObject({ status: 401 });
    expect(await deliver(body, { timestampSeconds: Math.floor(Date.now() / 1000) - 301 })).toMatchObject({
      status: 401,
    });
  });

  it("rejects authentic but malformed payloads with 422", async () => {
    expect(await deliver(JSON.stringify({ ...event, email: "a@b.c" }))).toMatchObject({ status: 422 });
    expect(await deliver(JSON.stringify({ ...event, type: "loan.exploded" }))).toMatchObject({ status: 422 });
    expect(await deliver("not json")).toMatchObject({ status: 400 });
  });

  it("fails loudly when the secret is not configured", async () => {
    await expect(
      runCode(verify, { env: { ...env, LENDLOOP_CONVEX_TO_N8N_SECRET: "short" }, items: [{ json: {} }] }),
    ).rejects.toThrow(/LENDLOOP_CONVEX_TO_N8N_SECRET/);
  });
});

describe("Workflow A: duplicate suppression", () => {
  const wf = byId("LLloanEvents0001");
  it("only remembers an event after it was notified, and recognizes it afterwards", async () => {
    const staticData: Record<string, unknown> = {};
    const item = { json: { eventId: "evt-1", correlationId: "c-1" } };
    const first = (await runCode(codeOf(wf, "Already notified?"), { env, items: [item], staticData })) as Item[];
    expect(first[0]!.json.duplicate).toBe(false);
    await runCode(codeOf(wf, "Remember event"), { env, items: [item], staticData });
    const second = (await runCode(codeOf(wf, "Already notified?"), { env, items: [item], staticData })) as Item[];
    expect(second[0]!.json.duplicate).toBe(true);
  });
});

/** A fake Convex endpoint that verifies requests with the real implementation. */
function fakeConvex(respond: (path: string, body: unknown, attempt: number) => { statusCode: number; body: unknown }) {
  const calls: Array<{ path: string; body: unknown; requestId: string }> = [];
  const httpRequest = async (options: { url: string; body: string; headers: Record<string, string> }) => {
    const url = new URL(options.url);
    const verification = await verifyRequest({
      secret: INBOUND,
      method: "POST",
      path: url.pathname,
      headers: new Headers(options.headers),
      rawBody: new TextEncoder().encode(options.body),
      nowSeconds: Math.floor(Date.now() / 1000),
    });
    if (!verification.ok) return { statusCode: 401, body: '{"error":"unauthorized"}', headers: {} };
    const parsed = JSON.parse(options.body) as unknown;
    calls.push({ path: url.pathname, body: parsed, requestId: verification.requestId });
    const attempt = calls.filter((c) => c.requestId === verification.requestId).length;
    const res = respond(url.pathname, parsed, attempt);
    return { statusCode: res.statusCode, body: JSON.stringify(res.body), headers: {} };
  };
  return { calls, helpers: { httpRequest } };
}

describe("Workflow B: reminders", () => {
  const wf = byId("LLoverdueRemind1");
  const reminder = (n: number) => ({
    reminderKey: `overdue:loan${n}:2026-03-10`,
    loanId: `loan${n}`,
    recipientUserId: `user${n}`,
    toolName: "Ladder",
    dueDate: "2026-03-08",
    daysOverdue: 2,
  });

  it("claims every page with signed requests and stops when done", async () => {
    const convex = fakeConvex((_path, body) => {
      const { cursor } = body as { cursor: string | null };
      return cursor === null
        ? { statusCode: 200, body: { runDate: "2026-03-10", reminders: [reminder(1)], cursor: "c1", isDone: false } }
        : { statusCode: 200, body: { runDate: "2026-03-10", reminders: [reminder(2)], cursor: "c2", isDone: true } };
    });
    const out = (await runCode(codeOf(wf, "Claim overdue loans"), { env, helpers: convex.helpers })) as Item[];
    expect(out.map((i) => i.json.reminderKey)).toEqual([reminder(1).reminderKey, reminder(2).reminderKey]);
    expect(convex.calls).toHaveLength(2);
    expect(convex.calls[1]!.body).toMatchObject({ runDate: "2026-03-10", cursor: "c1", batchSize: 50 });
  });

  it("stops quietly when the run crosses midnight UTC (409)", async () => {
    const convex = fakeConvex(() => ({ statusCode: 409, body: { error: "run_date_changed" } }));
    const out = (await runCode(codeOf(wf, "Claim overdue loans"), { env, helpers: convex.helpers })) as Item[];
    expect(out).toEqual([]);
  });

  it("retries a transient failure with the same request id", async () => {
    const convex = fakeConvex((_p, _b, attempt) =>
      attempt === 1
        ? { statusCode: 503, body: {} }
        : { statusCode: 200, body: { runDate: "2026-03-10", reminders: [], cursor: "c", isDone: true } },
    );
    await runCode(codeOf(wf, "Claim overdue loans"), { env, helpers: convex.helpers });
    expect(convex.calls).toHaveLength(2);
    expect(convex.calls[0]!.requestId).toBe(convex.calls[1]!.requestId);
  }, 10_000);

  it("reports every outcome and fails the run when a reminder failed (partial failure)", async () => {
    const convex = fakeConvex(() => ({ statusCode: 200, body: { accepted: 2, ignored: 0, unknown: 0 } }));
    const items = [
      { json: { runId: "6c1f0b7a-2e4d-4f8a-b9c3-1d2e3f4a5b6c", reminderKey: reminder(1).reminderKey, outcome: "sent" } },
      {
        json: {
          runId: "6c1f0b7a-2e4d-4f8a-b9c3-1d2e3f4a5b6c",
          reminderKey: reminder(2).reminderKey,
          outcome: "failed",
          errorCode: "provider_error",
        },
      },
    ];
    await expect(runCode(codeOf(wf, "Report outcomes"), { env, items, helpers: convex.helpers })).rejects.toThrow(
      /1 of 2 overdue reminder\(s\) failed to send; outcomes recorded \[correlationId=6c1f0b7a/,
    );
    expect(convex.calls).toHaveLength(1);
    expect(convex.calls[0]!.body).toEqual({
      runId: "6c1f0b7a-2e4d-4f8a-b9c3-1d2e3f4a5b6c",
      results: [
        { reminderKey: reminder(1).reminderKey, outcome: "sent" },
        { reminderKey: reminder(2).reminderKey, outcome: "failed", errorCode: "provider_error" },
      ],
    });
  });

  it("reports in batches of at most 50", async () => {
    const convex = fakeConvex(() => ({ statusCode: 200, body: { accepted: 1, ignored: 0, unknown: 0 } }));
    const items = Array.from({ length: 120 }, (_, i) => ({
      json: { runId: "6c1f0b7a-2e4d-4f8a-b9c3-1d2e3f4a5b6c", reminderKey: reminder(i).reminderKey, outcome: "sent" },
    }));
    await runCode(codeOf(wf, "Report outcomes"), { env, items, helpers: convex.helpers });
    expect(convex.calls.map((c) => (c.body as { results: unknown[] }).results.length)).toEqual([50, 50, 20]);
  });
});

describe("Workflow C: error handler", () => {
  const code = codeOf(byId("LLerrorHandler01"), "Record incident in LendLoop");

  it("sends identifiers and a sanitized one-line message, with the correlation id", async () => {
    const convex = fakeConvex(() => ({ statusCode: 201, body: { status: "recorded" } }));
    await runCode(code, {
      env,
      helpers: convex.helpers,
      items: [
        {
          json: {
            execution: {
              id: "231",
              lastNodeExecuted: "Notify recipient (mock)",
              error: {
                message:
                  "Provider rejected sam@example.com token=abc123 [correlationId=6c1f0b7a-2e4d-4f8a-b9c3-1d2e3f4a5b6c]\n    at stack (/x.js:1:1)",
                stack: "Error: ...\n at secret place",
              },
            },
            workflow: { id: "LLloanEvents0001", name: "LendLoop · A · Loan event notifications" },
          },
        },
      ],
    });
    expect(convex.calls).toHaveLength(1);
    const report = convex.calls[0]!.body as Record<string, string>;
    expect(convex.calls[0]!.path).toBe("/integrations/n8n/workflow-failures");
    expect(report).toMatchObject({
      executionId: "231",
      workflowId: "LLloanEvents0001",
      nodeName: "Notify recipient (mock)",
      correlationId: "6c1f0b7a-2e4d-4f8a-b9c3-1d2e3f4a5b6c",
    });
    expect(report.message).not.toContain("sam@example.com");
    expect(report.message).not.toContain("abc123");
    expect(report.message).not.toContain("at stack");
    expect(JSON.stringify(report)).not.toContain("secret place");
  });

  it("does not swallow a failure to record the incident", async () => {
    const convex = fakeConvex(() => ({ statusCode: 400, body: { error: "invalid_payload" } }));
    await expect(
      runCode(code, {
        env,
        helpers: convex.helpers,
        items: [{ json: { execution: { id: "9", error: { message: "boom" } }, workflow: { name: "X" } } }],
      }),
    ).rejects.toThrow(/Could not record incident/);
  });
});
