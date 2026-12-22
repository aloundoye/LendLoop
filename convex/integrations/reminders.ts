import { v } from "convex/values";
import { internalMutation } from "../_generated/server";
import { recordActivity } from "../automation/activity";
import { REMINDER_POLICY, reminderKey } from "../domain/automation";
import { daysBetween, utcDay } from "../domain/dates";
import { logEvent } from "../lib/log";
import { integrationResponseValidator, requestMetaValidator, runIdempotent } from "./idempotency";

/**
 * Workflow B (daily overdue reminders) is a lease-based work queue:
 *
 * 1. n8n calls `claim` page by page. Each overdue loan that has no reminder
 *    sent today (UTC) is claimed for this run with a 15-minute lease, and
 *    returned with a stable `reminderKey = overdue:<loanId>:<YYYY-MM-DD>`.
 * 2. n8n sends the reminders and reports each outcome to `results`.
 *
 * Consequences: a repeated or concurrent run skips loans already sent or
 * leased today (no duplicate reminders); a crashed run's leases expire, so
 * the next run picks those loans up (recovery); failures are retried by
 * later runs, up to `maxAttemptsPerLoanPerDay`, and stay visible to admins.
 */

export const claimOverdueBatch = internalMutation({
  args: {
    meta: requestMetaValidator,
    runId: v.string(),
    runDate: v.union(v.string(), v.null()),
    cursor: v.union(v.string(), v.null()),
    batchSize: v.number(),
  },
  returns: integrationResponseValidator,
  handler: async (ctx, args) =>
    runIdempotent(ctx, args.meta, async () => {
      const now = Date.now();
      const today = utcDay(now);
      if (args.runDate !== null && args.runDate !== today) {
        // The run crossed midnight UTC: stop; tomorrow's run takes over.
        return { status: 409, body: { error: "run_date_changed", runDate: today } };
      }

      const page = await ctx.db
        .query("loans")
        .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", today))
        .paginate({ cursor: args.cursor, numItems: args.batchSize });

      const reminders = [];
      for (const loan of page.page) {
        const key = reminderKey(loan._id, today);
        const existing = await ctx.db
          .query("overdueReminders")
          .withIndex("by_reminderKey", (q) => q.eq("reminderKey", key))
          .first();
        const leaseExpiresAt = now + REMINDER_POLICY.claimLeaseMs;

        if (existing === null) {
          await ctx.db.insert("overdueReminders", {
            reminderKey: key,
            loanId: loan._id,
            reminderDate: today,
            status: "claimed",
            attempts: 1,
            claimRunId: args.runId,
            leaseExpiresAt,
            createdAt: now,
            updatedAt: now,
          });
        } else {
          const leased =
            existing.status === "claimed" &&
            existing.leaseExpiresAt !== undefined &&
            existing.leaseExpiresAt > now;
          if (
            existing.status === "sent" ||
            leased ||
            existing.claimRunId === args.runId ||
            existing.attempts >= REMINDER_POLICY.maxAttemptsPerLoanPerDay
          ) {
            continue;
          }
          await ctx.db.patch("overdueReminders", existing._id, {
            status: "claimed",
            attempts: existing.attempts + 1,
            claimRunId: args.runId,
            leaseExpiresAt,
            updatedAt: now,
          });
        }

        const tool = await ctx.db.get("tools", loan.toolId);
        reminders.push({
          reminderKey: key,
          loanId: loan._id,
          recipientUserId: loan.borrowerId,
          toolName: tool?.name ?? "a borrowed tool",
          dueDate: loan.endDate,
          daysOverdue: daysBetween(loan.endDate, today),
        });
      }

      logEvent("info", "reminders.claimed", {
        runId: args.runId,
        claimed: reminders.length,
        scanned: page.page.length,
        isDone: page.isDone,
      });
      return {
        status: 200,
        body: { runDate: today, reminders, cursor: page.continueCursor, isDone: page.isDone },
      };
    }),
});

export const recordReminderResults = internalMutation({
  args: {
    meta: requestMetaValidator,
    runId: v.string(),
    results: v.array(
      v.object({
        reminderKey: v.string(),
        outcome: v.union(v.literal("sent"), v.literal("failed")),
        errorCode: v.optional(v.string()),
      }),
    ),
  },
  returns: integrationResponseValidator,
  handler: async (ctx, args) =>
    runIdempotent(ctx, args.meta, async () => {
      const now = Date.now();
      let accepted = 0;
      let ignored = 0;
      let unknown = 0;

      for (const result of args.results) {
        const reminder = await ctx.db
          .query("overdueReminders")
          .withIndex("by_reminderKey", (q) => q.eq("reminderKey", result.reminderKey))
          .first();
        if (reminder === null) {
          unknown++;
          continue;
        }
        if (reminder.status === "sent") {
          ignored++; // already recorded; duplicates are no-ops
          continue;
        }

        if (result.outcome === "sent") {
          // Accepted even from a run whose lease expired: the reminder went out.
          await ctx.db.patch("overdueReminders", reminder._id, {
            status: "sent",
            sentAt: now,
            leaseExpiresAt: undefined,
            lastErrorCode: undefined,
            updatedAt: now,
          });
          await recordActivity(ctx, {
            loanId: reminder.loanId,
            kind: "reminder_sent",
            subject: "overdue_reminder",
            sourceKey: `reminder:${reminder.reminderKey}`,
            occurredAt: now,
          });
          accepted++;
          continue;
        }

        if (reminder.claimRunId !== args.runId) {
          ignored++; // a stale run can't fail a claim another run now owns
          continue;
        }
        await ctx.db.patch("overdueReminders", reminder._id, {
          status: "failed",
          leaseExpiresAt: undefined,
          lastErrorCode: result.errorCode ?? "unspecified",
          updatedAt: now,
        });
        if (reminder.attempts >= REMINDER_POLICY.maxAttemptsPerLoanPerDay) {
          await recordActivity(ctx, {
            loanId: reminder.loanId,
            kind: "reminder_failed",
            subject: "overdue_reminder",
            sourceKey: `reminder-failed:${reminder.reminderKey}`,
            occurredAt: now,
          });
        }
        accepted++;
      }

      logEvent("info", "reminders.results_recorded", { runId: args.runId, accepted, ignored, unknown });
      return { status: 200, body: { accepted, ignored, unknown } };
    }),
});
