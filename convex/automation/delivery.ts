import { v } from "convex/values";
import { internal } from "../_generated/api";
import { env, internalAction } from "../_generated/server";
import { DELIVERY_POLICY } from "../domain/backoff";
import { isUsableSecret, signRequest } from "../domain/signing";
import { logEvent } from "../lib/log";
import { newId } from "./outbox";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export type WebhookTarget =
  | { ok: true; url: URL }
  | { ok: false; code: "not_configured" | "invalid_url" | "insecure_url" };

/**
 * HTTPS is required. Plain HTTP is accepted only for loopback hosts, which is
 * what local development with Docker Compose uses.
 */
export function resolveWebhookTarget(raw: string | undefined): WebhookTarget {
  if (!raw) return { ok: false, code: "not_configured" };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, code: "invalid_url" };
  }
  if (url.username || url.password || url.search || url.hash) return { ok: false, code: "invalid_url" };
  if (url.protocol === "https:") return { ok: true, url };
  if (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname)) return { ok: true, url };
  return { ok: false, code: "insecure_url" };
}

/** 4xx responses that retrying the same signed payload cannot fix. */
function isPermanentRejection(status: number): boolean {
  return status === 400 || status === 413 || status === 415 || status === 422;
}

/**
 * Delivers one outbox event to the n8n webhook (Workflow A). Never throws for
 * delivery problems: every outcome is recorded on the outbox row so retries,
 * exhaustion and replays stay visible.
 */
export const deliverEvent = internalAction({
  args: { outboxId: v.id("outboxEvents") },
  returns: v.null(),
  handler: async (ctx, { outboxId }) => {
    const claim = await ctx.runMutation(internal.automation.outbox.claimForDelivery, { outboxId });
    if (claim === null) return null;

    const fail = (code: string, retryable: boolean, httpStatus?: number) =>
      ctx.runMutation(internal.automation.outbox.recordDeliveryFailure, {
        outboxId,
        attempt: claim.attempt,
        error: httpStatus === undefined ? { code } : { code, httpStatus },
        retryable,
      });

    const target = resolveWebhookTarget(env.N8N_LOAN_EVENTS_WEBHOOK_URL);
    const secret = env.CONVEX_TO_N8N_SIGNING_SECRET;
    if (!target.ok) {
      await fail(target.code, true);
      return null;
    }
    if (!isUsableSecret(secret)) {
      await fail("secret_not_configured", true);
      return null;
    }

    const body = JSON.stringify(claim.payload);
    const signed = await signRequest({
      secret,
      method: "POST",
      path: target.url.pathname,
      body,
      timestampSeconds: Math.floor(Date.now() / 1000),
      requestId: newId(),
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DELIVERY_POLICY.requestTimeoutMs);
    let response: Response;
    try {
      response = await fetch(target.url, {
        method: "POST",
        headers: {
          ...signed,
          "content-type": "application/json",
          "x-lendloop-event-id": claim.eventId,
          "x-lendloop-correlation-id": claim.correlationId,
        },
        body,
        signal: controller.signal,
        redirect: "error",
      });
      // Drain the body so the connection is released; its content is not stored.
      await response.text();
    } catch (error) {
      const timedOut = controller.signal.aborted;
      logEvent("warn", "outbox.delivery_transport_error", {
        eventId: claim.eventId,
        correlationId: claim.correlationId,
        attempt: claim.attempt,
        code: timedOut ? "timeout" : "network_error",
        errorName: error instanceof Error ? error.name : "unknown",
      });
      await fail(timedOut ? "timeout" : "network_error", true);
      return null;
    } finally {
      clearTimeout(timer);
    }

    if (response.ok) {
      await ctx.runMutation(internal.automation.outbox.markDelivered, {
        outboxId,
        attempt: claim.attempt,
      });
    } else {
      await fail(`http_${response.status}`, !isPermanentRejection(response.status), response.status);
    }
    return null;
  },
});
