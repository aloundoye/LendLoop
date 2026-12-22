import { v } from "convex/values";
import { ACTIVITY_KINDS, LOAN_EVENT_TYPES } from "./domain/automation";
import { LOAN_CLOSED_REASONS, LOAN_STATUSES } from "./domain/loanStateMachine";
import { TOOL_CATEGORIES, TOOL_CONDITIONS } from "./domain/tools";

/** Convex validators derived from the domain constants (single source of truth). */

export const roleValidator = v.union(v.literal("user"), v.literal("admin"));
export const toolCategoryValidator = v.union(...TOOL_CATEGORIES.map((c) => v.literal(c)));
export const toolConditionValidator = v.union(...TOOL_CONDITIONS.map((c) => v.literal(c)));
export const toolStatusValidator = v.union(v.literal("active"), v.literal("removed"));
export const toolRemovalReasonValidator = v.union(
  v.literal("owner_deleted"),
  v.literal("admin_removed"),
);

export const loanStatusValidator = v.union(...LOAN_STATUSES.map((s) => v.literal(s)));
export const loanClosedReasonValidator = v.union(
  ...LOAN_CLOSED_REASONS.map((r) => v.literal(r)),
);
export const participantRoleValidator = v.union(v.literal("lender"), v.literal("borrower"));

export const loanEventTypeValidator = v.union(...LOAN_EVENT_TYPES.map((t) => v.literal(t)));
export const activityKindValidator = v.union(...ACTIVITY_KINDS.map((k) => v.literal(k)));
export const activitySubjectValidator = v.union(
  ...LOAN_EVENT_TYPES.map((t) => v.literal(t)),
  v.literal("overdue_reminder"),
);

/** `YYYY-MM-DD`; format and calendar validity are re-checked in handlers. */
export const isoDateValidator = v.string();

/**
 * The exact document sent to n8n for a loan event. It carries opaque ids,
 * the tool name and the dates; never names, contact details or descriptions.
 * The notification channel resolves the recipient's address itself.
 */
export const loanEventPayloadValidator = v.object({
  schemaVersion: v.literal(1),
  eventId: v.string(),
  type: loanEventTypeValidator,
  occurredAt: v.string(),
  correlationId: v.string(),
  loan: v.object({
    id: v.string(),
    status: loanStatusValidator,
    startDate: isoDateValidator,
    endDate: isoDateValidator,
    closedReason: v.optional(loanClosedReasonValidator),
  }),
  tool: v.object({ name: v.string() }),
  recipient: v.object({ userId: v.string(), role: participantRoleValidator }),
});

export const deliveryErrorValidator = v.object({
  code: v.string(),
  httpStatus: v.optional(v.number()),
});
