import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { replayFailedEvent } from "./automation/outbox";
import { requireAdmin } from "./lib/auth";
import { recordAudit } from "./lib/audit";
import { appError } from "./lib/errors";
import { removeToolListing } from "./tools";
import {
  isoDateValidator,
  loanClosedReasonValidator,
  loanEventTypeValidator,
  loanStatusValidator,
  roleValidator,
  toolCategoryValidator,
} from "./validators";

/**
 * Administration. Every function starts with `requireAdmin`. Admins can see
 * loan metadata for moderation but not other people's automation payloads,
 * and they cannot change roles (see provisioning.ts).
 */

async function displayName(ctx: QueryCtx, userId: Id<"users">): Promise<string> {
  return (await ctx.db.get("users", userId))?.displayName ?? "Unknown";
}

export const listLoans = query({
  args: { paginationOpts: paginationOptsValidator, status: v.optional(loanStatusValidator) },
  returns: paginationResultValidator(
    v.object({
      id: v.id("loans"),
      toolName: v.string(),
      toolRemoved: v.boolean(),
      lenderName: v.string(),
      borrowerName: v.string(),
      startDate: isoDateValidator,
      endDate: isoDateValidator,
      status: loanStatusValidator,
      closedReason: v.optional(loanClosedReasonValidator),
      requestedAt: v.number(),
    }),
  ),
  handler: async (ctx, { paginationOpts, status }) => {
    await requireAdmin(ctx);
    const result =
      status === undefined
        ? await ctx.db.query("loans").order("desc").paginate(paginationOpts)
        : await ctx.db
            .query("loans")
            .withIndex("by_status_end", (q) => q.eq("status", status))
            .order("desc")
            .paginate(paginationOpts);
    const page = await Promise.all(
      result.page.map(async (loan) => {
        const tool = await ctx.db.get("tools", loan.toolId);
        return {
          id: loan._id,
          toolName: tool?.name ?? "Removed listing",
          toolRemoved: tool === null || tool.status === "removed",
          lenderName: await displayName(ctx, loan.lenderId),
          borrowerName: await displayName(ctx, loan.borrowerId),
          startDate: loan.startDate,
          endDate: loan.endDate,
          status: loan.status,
          ...(loan.closedReason ? { closedReason: loan.closedReason } : {}),
          requestedAt: loan.requestedAt,
        };
      }),
    );
    return { ...result, page };
  },
});

export const listTools = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      id: v.id("tools"),
      name: v.string(),
      category: toolCategoryValidator,
      ownerName: v.string(),
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx, { paginationOpts }) => {
    await requireAdmin(ctx);
    const result = await ctx.db
      .query("tools")
      .withIndex("by_status_category", (q) => q.eq("status", "active"))
      .order("desc")
      .paginate(paginationOpts);
    const page = await Promise.all(
      result.page.map(async (tool) => ({
        id: tool._id,
        name: tool.name,
        category: tool.category,
        ownerName: await displayName(ctx, tool.ownerId),
        createdAt: tool.createdAt,
      })),
    );
    return { ...result, page };
  },
});

export const listUsers = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      id: v.id("users"),
      displayName: v.string(),
      role: roleValidator,
      isTrustedLender: v.boolean(),
      isSelf: v.boolean(),
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx, { paginationOpts }) => {
    const admin = await requireAdmin(ctx);
    const result = await ctx.db.query("users").order("desc").paginate(paginationOpts);
    return {
      ...result,
      page: result.page.map((user) => ({
        id: user._id,
        displayName: user.displayName,
        role: user.role,
        isTrustedLender: user.isTrustedLender,
        isSelf: user._id === admin._id,
        createdAt: user.createdAt,
      })),
    };
  },
});

/** Trusted-lender is a reputation badge only; it grants no permissions. */
export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { userId, trusted }) => {
    const admin = await requireAdmin(ctx);
    if (userId === admin._id) {
      throw appError("FORBIDDEN", "Another administrator has to change your own trusted status.");
    }
    const user = await ctx.db.get("users", userId);
    if (user === null) throw appError("NOT_FOUND", "That user doesn't exist.");
    if (user.isTrustedLender === trusted) return null;
    await ctx.db.patch("users", userId, { isTrustedLender: trusted, updatedAt: Date.now() });
    await recordAudit(ctx, {
      actorType: "admin",
      actorId: admin._id,
      action: "user.trusted_lender_changed",
      targetType: "user",
      targetId: userId,
      detail: trusted ? "trusted" : "not trusted",
    });
    return null;
  },
});

/** Same integrity rules as an owner's delete (see tools.removeToolListing). */
export const removeTool = mutation({
  args: { toolId: v.id("tools") },
  returns: v.union(v.literal("deleted"), v.literal("archived")),
  handler: async (ctx, { toolId }) => {
    const admin = await requireAdmin(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (tool === null || tool.status !== "active") {
      throw appError("NOT_FOUND", "That listing doesn't exist or was already removed.");
    }
    const outcome = await removeToolListing(ctx, { tool, actorId: admin._id, reason: "admin_removed" });
    await recordAudit(ctx, {
      actorType: "admin",
      actorId: admin._id,
      action: "tool.removed_by_admin",
      targetType: "tool",
      targetId: toolId,
      detail: outcome,
    });
    return outcome;
  },
});

// ---------------------------------------------------------------------------
// Automation health and recovery
// ---------------------------------------------------------------------------

const OVERVIEW_LIMIT = 25;

export const automationOverview = query({
  args: {},
  returns: v.object({
    failedEvents: v.array(
      v.object({
        id: v.id("outboxEvents"),
        eventId: v.string(),
        type: loanEventTypeValidator,
        correlationId: v.string(),
        attempts: v.number(),
        replayCount: v.number(),
        errorCode: v.optional(v.string()),
        failedAt: v.optional(v.number()),
      }),
    ),
    pendingEvents: v.array(
      v.object({
        id: v.id("outboxEvents"),
        type: loanEventTypeValidator,
        correlationId: v.string(),
        attempts: v.number(),
        nextAttemptAt: v.number(),
        errorCode: v.optional(v.string()),
      }),
    ),
    failedReminders: v.array(
      v.object({
        id: v.id("overdueReminders"),
        reminderDate: isoDateValidator,
        attempts: v.number(),
        errorCode: v.optional(v.string()),
        updatedAt: v.number(),
      }),
    ),
    openIncidents: v.array(
      v.object({
        id: v.id("automationIncidents"),
        workflowName: v.string(),
        nodeName: v.optional(v.string()),
        executionId: v.string(),
        correlationId: v.optional(v.string()),
        message: v.string(),
        occurredAt: v.number(),
      }),
    ),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const failed = await ctx.db
      .query("outboxEvents")
      .withIndex("by_status_updated", (q) => q.eq("status", "failed"))
      .order("desc")
      .take(OVERVIEW_LIMIT);
    const pending = await ctx.db
      .query("outboxEvents")
      .withIndex("by_status_nextAttempt", (q) => q.eq("status", "pending"))
      .take(OVERVIEW_LIMIT);
    const reminders = await ctx.db
      .query("overdueReminders")
      .withIndex("by_status_updated", (q) => q.eq("status", "failed"))
      .order("desc")
      .take(OVERVIEW_LIMIT);
    const incidents = await ctx.db
      .query("automationIncidents")
      .withIndex("by_status_received", (q) => q.eq("status", "open"))
      .order("desc")
      .take(OVERVIEW_LIMIT);
    return {
      failedEvents: failed.map((event) => ({
        id: event._id,
        eventId: event.eventId,
        type: event.type,
        correlationId: event.correlationId,
        attempts: event.attempts,
        replayCount: event.replayCount,
        ...(event.lastError ? { errorCode: event.lastError.code } : {}),
        ...(event.failedAt !== undefined ? { failedAt: event.failedAt } : {}),
      })),
      pendingEvents: pending.map((event) => ({
        id: event._id,
        type: event.type,
        correlationId: event.correlationId,
        attempts: event.attempts,
        nextAttemptAt: event.nextAttemptAt,
        ...(event.lastError ? { errorCode: event.lastError.code } : {}),
      })),
      failedReminders: reminders.map((reminder) => ({
        id: reminder._id,
        reminderDate: reminder.reminderDate,
        attempts: reminder.attempts,
        ...(reminder.lastErrorCode ? { errorCode: reminder.lastErrorCode } : {}),
        updatedAt: reminder.updatedAt,
      })),
      openIncidents: incidents.map((incident) => ({
        id: incident._id,
        workflowName: incident.workflowName,
        ...(incident.nodeName ? { nodeName: incident.nodeName } : {}),
        executionId: incident.executionId,
        ...(incident.correlationId ? { correlationId: incident.correlationId } : {}),
        message: incident.message,
        occurredAt: incident.occurredAt,
      })),
    };
  },
});

/** Manual replay of an event whose retries were exhausted. */
export const replayOutboxEvent = mutation({
  args: { outboxId: v.id("outboxEvents") },
  returns: v.null(),
  handler: async (ctx, { outboxId }) => {
    const admin = await requireAdmin(ctx);
    const event = await ctx.db.get("outboxEvents", outboxId);
    if (event === null) throw appError("NOT_FOUND", "That event doesn't exist.");
    if (event.status !== "failed") throw appError("CONFLICT", "Only failed events can be replayed.");
    await replayFailedEvent(ctx, event);
    await recordAudit(ctx, {
      actorType: "admin",
      actorId: admin._id,
      action: "outbox.event_replayed",
      targetType: "outboxEvent",
      targetId: event.eventId,
    });
    return null;
  },
});

export const resolveIncident = mutation({
  args: { incidentId: v.id("automationIncidents") },
  returns: v.null(),
  handler: async (ctx, { incidentId }) => {
    const admin = await requireAdmin(ctx);
    const incident = await ctx.db.get("automationIncidents", incidentId);
    if (incident === null) throw appError("NOT_FOUND", "That incident doesn't exist.");
    if (incident.status === "resolved") return null;
    const now = Date.now();
    await ctx.db.patch("automationIncidents", incidentId, {
      status: "resolved",
      resolvedAt: now,
      resolvedBy: admin._id,
    });
    await recordAudit(ctx, {
      actorType: "admin",
      actorId: admin._id,
      action: "incident.resolved",
      targetType: "incident",
      targetId: incident.executionId,
    });
    return null;
  },
});

export const recentAuditEvents = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id("auditEvents"),
      actorType: v.string(),
      actorName: v.optional(v.string()),
      action: v.string(),
      targetType: v.string(),
      detail: v.optional(v.string()),
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const events = await ctx.db
      .query("auditEvents")
      .withIndex("by_createdAt")
      .order("desc")
      .take(20);
    return await Promise.all(
      events.map(async (event) => ({
        id: event._id,
        actorType: event.actorType,
        ...(event.actorId ? { actorName: await displayName(ctx, event.actorId) } : {}),
        action: event.action,
        targetType: event.targetType,
        ...(event.detail ? { detail: event.detail } : {}),
        createdAt: event.createdAt,
      })),
    );
  },
});
