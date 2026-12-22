import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { logEvent } from "./lib/log";

const DELIVERED_EVENT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const BATCH = 500;

/**
 * Retention: expired replay-protection records and old delivered outbox rows
 * are deleted in bounded batches. Loan activity (what users see) and failed
 * events (what operators need) are kept.
 */
export const pruneExpiredRecords = internalMutation({
  args: {},
  returns: v.object({ requests: v.number(), events: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const requests = await ctx.db
      .query("integrationRequests")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .take(BATCH);
    for (const request of requests) await ctx.db.delete("integrationRequests", request._id);

    const events = await ctx.db
      .query("outboxEvents")
      .withIndex("by_status_updated", (q) =>
        q.eq("status", "delivered").lt("updatedAt", now - DELIVERED_EVENT_RETENTION_MS),
      )
      .take(BATCH);
    for (const event of events) await ctx.db.delete("outboxEvents", event._id);

    if (requests.length > 0 || events.length > 0) {
      logEvent("info", "maintenance.pruned", { requests: requests.length, events: events.length });
    }
    return { requests: requests.length, events: events.length };
  },
});
