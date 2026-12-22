import { v } from "convex/values";
import type { MutationCtx } from "../_generated/server";

/** How long a request id is remembered. Must exceed the timestamp tolerance. */
export const REQUEST_RETENTION_MS = 24 * 60 * 60 * 1000;

export const requestMetaValidator = v.object({
  requestId: v.string(),
  bodySha256: v.string(),
  endpoint: v.string(),
});
export type RequestMeta = typeof requestMetaValidator.type;

export const integrationResponseValidator = v.object({
  status: v.number(),
  body: v.string(),
  replayed: v.boolean(),
});
export type IntegrationResponse = typeof integrationResponseValidator.type;

/**
 * Replay protection for state-changing integration requests, in the same
 * transaction as the work itself:
 *
 * - new request id            -> run `work`, store its response
 * - seen id, same body/path   -> return the stored response, don't re-run
 *                                (an n8n retry after a lost response)
 * - seen id, different body   -> 409; a request id is single-use
 *
 * Signed timestamps older than the tolerance are rejected before this point,
 * so ids only need to be retained a little longer than that window.
 */
export async function runIdempotent(
  ctx: MutationCtx,
  meta: RequestMeta,
  work: () => Promise<{ status: number; body: object }>,
): Promise<IntegrationResponse> {
  const prior = await ctx.db
    .query("integrationRequests")
    .withIndex("by_requestId", (q) => q.eq("requestId", meta.requestId))
    .first();
  if (prior !== null) {
    if (prior.bodySha256 !== meta.bodySha256 || prior.endpoint !== meta.endpoint) {
      return { status: 409, body: JSON.stringify({ error: "request_id_reused" }), replayed: false };
    }
    return { status: prior.statusCode, body: prior.responseBody, replayed: true };
  }

  const result = await work();
  const body = JSON.stringify(result.body);
  const now = Date.now();
  await ctx.db.insert("integrationRequests", {
    requestId: meta.requestId,
    endpoint: meta.endpoint,
    bodySha256: meta.bodySha256,
    statusCode: result.status,
    responseBody: body,
    createdAt: now,
    expiresAt: now + REQUEST_RETENTION_MS,
  });
  return { status: result.status, body, replayed: false };
}
