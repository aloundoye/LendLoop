import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { EVENT_RECIPIENT, type LoanEventType } from "../domain/automation";
import { DELIVERY_POLICY, retryDelayMs } from "../domain/backoff";
import { logEvent } from "../lib/log";
import { deliveryErrorValidator, loanEventPayloadValidator } from "../validators";
import { recordActivity } from "./activity";

/**
 * Transactional outbox for loan events.
 *
 * `enqueueLoanEvent` is called inside the business mutation, so the loan
 * change and its event commit (or roll back) together, and the delivery
 * action is scheduled only if the mutation commits. Delivery is at least
 * once: n8n may see an event more than once and must deduplicate on
 * `eventId`.
 *
 *   pending --2xx--> delivered
 *   pending --error, attempts left--> pending (nextAttemptAt = now + backoff)
 *   pending --error, attempts exhausted--> failed --admin replay--> pending
 */

export function newId(): string {
  return crypto.randomUUID();
}

export async function enqueueLoanEvent(
  ctx: MutationCtx,
  input: {
    loan: Doc<"loans">;
    type: LoanEventType;
    toolName: string;
    correlationId: string;
  },
): Promise<Id<"outboxEvents">> {
  const { loan, type } = input;
  const now = Date.now();
  const eventId = newId();
  const recipientRole = EVENT_RECIPIENT[type];
  const payload = {
    schemaVersion: 1 as const,
    eventId,
    type,
    occurredAt: new Date(now).toISOString(),
    correlationId: input.correlationId,
    loan: {
      id: loan._id,
      status: loan.status,
      startDate: loan.startDate,
      endDate: loan.endDate,
      ...(loan.closedReason ? { closedReason: loan.closedReason } : {}),
    },
    tool: { name: input.toolName },
    recipient: {
      userId: recipientRole === "lender" ? loan.lenderId : loan.borrowerId,
      role: recipientRole,
    },
  };
  const outboxId = await ctx.db.insert("outboxEvents", {
    eventId,
    type,
    loanId: loan._id,
    correlationId: input.correlationId,
    payload,
    status: "pending",
    attempts: 0,
    nextAttemptAt: now,
    replayCount: 0,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.scheduler.runAfter(0, internal.automation.delivery.deliverEvent, { outboxId });
  return outboxId;
}

/**
 * Claims the next attempt: increments the attempt counter and takes a short
 * lease so a concurrent sweep can't send the same event in parallel.
 * Returns null when there is nothing to do.
 */
export const claimForDelivery = internalMutation({
  args: { outboxId: v.id("outboxEvents") },
  returns: v.union(
    v.null(),
    v.object({
      attempt: v.number(),
      eventId: v.string(),
      correlationId: v.string(),
      payload: loanEventPayloadValidator,
    }),
  ),
  handler: async (ctx, { outboxId }) => {
    const event = await ctx.db.get("outboxEvents", outboxId);
    if (event === null || event.status !== "pending") return null;
    const now = Date.now();
    if (event.leaseExpiresAt !== undefined && event.leaseExpiresAt > now) return null;
    const attempt = event.attempts + 1;
    await ctx.db.patch("outboxEvents", outboxId, {
      attempts: attempt,
      leaseExpiresAt: now + DELIVERY_POLICY.leaseMs,
      lastAttemptAt: now,
      updatedAt: now,
    });
    return {
      attempt,
      eventId: event.eventId,
      correlationId: event.correlationId,
      payload: event.payload,
    };
  },
});

/** Idempotent: a duplicate acknowledgement changes nothing. */
export const markDelivered = internalMutation({
  args: { outboxId: v.id("outboxEvents"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { outboxId, attempt }) => {
    const event = await ctx.db.get("outboxEvents", outboxId);
    if (event === null || event.status === "delivered") return null;
    const now = Date.now();
    // A 2xx is authoritative even if this attempt's lease had expired and the
    // event was meanwhile marked failed: n8n did accept it.
    await ctx.db.patch("outboxEvents", outboxId, {
      status: "delivered",
      deliveredAt: now,
      leaseExpiresAt: undefined,
      lastError: undefined,
      updatedAt: now,
    });
    await recordActivity(ctx, {
      loanId: event.loanId,
      kind: "notification_sent",
      subject: event.type,
      sourceKey: `notification:${event.eventId}`,
      occurredAt: now,
    });
    logEvent("info", "outbox.delivered", {
      eventId: event.eventId,
      correlationId: event.correlationId,
      type: event.type,
      attempt,
    });
    return null;
  },
});

export const recordDeliveryFailure = internalMutation({
  args: {
    outboxId: v.id("outboxEvents"),
    attempt: v.number(),
    error: deliveryErrorValidator,
    retryable: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { outboxId, attempt, error, retryable }) => {
    const event = await ctx.db.get("outboxEvents", outboxId);
    // Ignore stale reports: the event moved on, or a newer attempt owns it.
    if (event === null || event.status !== "pending" || event.attempts !== attempt) return null;
    const now = Date.now();
    const fields = {
      eventId: event.eventId,
      correlationId: event.correlationId,
      type: event.type,
      attempt,
      code: error.code,
      httpStatus: error.httpStatus,
    };

    if (!retryable || attempt >= DELIVERY_POLICY.maxAttempts) {
      await ctx.db.patch("outboxEvents", outboxId, {
        status: "failed",
        failedAt: now,
        lastError: error,
        leaseExpiresAt: undefined,
        updatedAt: now,
      });
      await recordActivity(ctx, {
        loanId: event.loanId,
        kind: "notification_failed",
        subject: event.type,
        sourceKey: `notification-failed:${event.eventId}:${event.replayCount}`,
        occurredAt: now,
      });
      logEvent("error", "outbox.delivery_exhausted", fields);
      return null;
    }

    const delayMs = retryDelayMs(attempt, Math.random());
    await ctx.db.patch("outboxEvents", outboxId, {
      nextAttemptAt: now + delayMs,
      lastError: error,
      leaseExpiresAt: undefined,
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(delayMs, internal.automation.delivery.deliverEvent, { outboxId });
    logEvent("warn", "outbox.delivery_retry_scheduled", { ...fields, delayMs });
    return null;
  },
});

/**
 * Recovery for deliveries whose scheduled action never ran to completion
 * (for example, the action crashed after claiming). Runs from a cron.
 * Scheduling a duplicate is harmless: `claimForDelivery` lets one through.
 */
export const sweepStalledEvents = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const now = Date.now();
    const graceMs = 60_000;
    const due = await ctx.db
      .query("outboxEvents")
      .withIndex("by_status_nextAttempt", (q) =>
        q.eq("status", "pending").lte("nextAttemptAt", now - graceMs),
      )
      .take(50);
    let rescheduled = 0;
    for (const event of due) {
      if (event.leaseExpiresAt !== undefined && event.leaseExpiresAt > now) continue;
      await ctx.scheduler.runAfter(0, internal.automation.delivery.deliverEvent, {
        outboxId: event._id,
      });
      rescheduled++;
    }
    if (rescheduled > 0) logEvent("warn", "outbox.sweep_rescheduled", { count: rescheduled });
    return rescheduled;
  },
});

/** Puts an exhausted event back in the queue. Used by the admin replay. */
export async function replayFailedEvent(
  ctx: MutationCtx,
  event: Doc<"outboxEvents">,
): Promise<void> {
  const now = Date.now();
  await ctx.db.patch("outboxEvents", event._id, {
    status: "pending",
    attempts: 0,
    nextAttemptAt: now,
    leaseExpiresAt: undefined,
    failedAt: undefined,
    replayCount: event.replayCount + 1,
    updatedAt: now,
  });
  await ctx.scheduler.runAfter(0, internal.automation.delivery.deliverEvent, {
    outboxId: event._id,
  });
  logEvent("info", "outbox.replayed", {
    eventId: event.eventId,
    correlationId: event.correlationId,
    replayCount: event.replayCount + 1,
  });
}
