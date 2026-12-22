import type { PublicHttpAction } from "convex/server";
import type { z } from "zod";
import { internal } from "../_generated/api";
import { env, httpAction, type ActionCtx } from "../_generated/server";
import { isUsableSecret, verifyRequest } from "../domain/signing";
import { logEvent } from "../lib/log";
import type { IntegrationResponse, RequestMeta } from "./idempotency";
import {
  claimRemindersSchema,
  INTEGRATION_PATHS,
  reminderResultsSchema,
  workflowFailureSchema,
} from "./schemas";

const MAX_BODY_BYTES = 64 * 1024;

function jsonResponse(status: number, body: string | object, headers: Record<string, string> = {}) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...headers,
    },
  });
}

/**
 * Wraps an n8n -> Convex endpoint. Checks run in this order, cheapest first,
 * and nothing reaches business logic unless all of them pass:
 *
 *   configured secret -> no query string -> JSON content type -> body size
 *   -> HMAC signature + timestamp window -> JSON parse -> strict Zod schema
 *   -> idempotent mutation (replay protection lives there, atomically)
 *
 * Rejections return a generic error code. The precise reason goes to the
 * server log only, so callers can't use the responses as an oracle.
 */
function signedEndpoint<Schema extends z.ZodType>(
  endpoint: string,
  schema: Schema,
  handle: (ctx: ActionCtx, input: z.infer<Schema>, meta: RequestMeta) => Promise<IntegrationResponse>,
): PublicHttpAction {
  return httpAction(async (ctx, request) => {
    const secret = env.N8N_TO_CONVEX_SIGNING_SECRET;
    if (!isUsableSecret(secret)) {
      logEvent("error", "integration.not_configured", { endpoint });
      return jsonResponse(503, { error: "integration_not_configured" });
    }

    const url = new URL(request.url);
    if (url.search !== "") return jsonResponse(400, { error: "unexpected_query" });
    const contentType = request.headers.get("content-type") ?? "";
    if (!/^application\/json\s*(;|$)/i.test(contentType)) {
      return jsonResponse(415, { error: "unsupported_media_type" });
    }
    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      return jsonResponse(413, { error: "payload_too_large" });
    }
    const rawBody = new Uint8Array(await request.arrayBuffer());
    if (rawBody.byteLength > MAX_BODY_BYTES) return jsonResponse(413, { error: "payload_too_large" });

    const verification = await verifyRequest({
      secret,
      method: request.method,
      path: url.pathname,
      headers: request.headers,
      rawBody,
      nowSeconds: Math.floor(Date.now() / 1000),
    });
    if (!verification.ok) {
      logEvent("warn", "integration.rejected", { endpoint, reason: verification.reason });
      return jsonResponse(401, { error: "unauthorized" });
    }

    let decoded: unknown;
    try {
      decoded = JSON.parse(new TextDecoder().decode(rawBody));
    } catch {
      return jsonResponse(400, { error: "invalid_json" });
    }
    const parsed = schema.safeParse(decoded);
    if (!parsed.success) {
      const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".") || "(root)"))];
      logEvent("warn", "integration.invalid_payload", { endpoint, requestId: verification.requestId });
      return jsonResponse(400, { error: "invalid_payload", fields: fields.slice(0, 10) });
    }

    const meta = { requestId: verification.requestId, bodySha256: verification.bodySha256, endpoint };
    const result = await handle(ctx, parsed.data, meta);
    logEvent("info", "integration.handled", {
      endpoint,
      requestId: verification.requestId,
      status: result.status,
      replayed: result.replayed,
    });
    return jsonResponse(result.status, result.body, result.replayed ? { "idempotent-replayed": "true" } : {});
  });
}

export const claimOverdueReminders = signedEndpoint(
  INTEGRATION_PATHS.claimReminders,
  claimRemindersSchema,
  (ctx, input, meta): Promise<IntegrationResponse> =>
    ctx.runMutation(internal.integrations.reminders.claimOverdueBatch, { meta, ...input }),
);

export const reportReminderResults = signedEndpoint(
  INTEGRATION_PATHS.reminderResults,
  reminderResultsSchema,
  (ctx, input, meta): Promise<IntegrationResponse> =>
    ctx.runMutation(internal.integrations.reminders.recordReminderResults, { meta, ...input }),
);

export const reportWorkflowFailure = signedEndpoint(
  INTEGRATION_PATHS.workflowFailures,
  workflowFailureSchema,
  (ctx, { occurredAt, ...input }, meta): Promise<IntegrationResponse> =>
    ctx.runMutation(internal.integrations.incidents.recordWorkflowFailure, {
      meta,
      ...input,
      occurredAt: Date.parse(occurredAt),
    }),
);
