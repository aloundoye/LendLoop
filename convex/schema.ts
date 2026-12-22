import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  activityKindValidator,
  activitySubjectValidator,
  deliveryErrorValidator,
  isoDateValidator,
  loanClosedReasonValidator,
  loanEventPayloadValidator,
  loanEventTypeValidator,
  loanStatusValidator,
  roleValidator,
  toolCategoryValidator,
  toolConditionValidator,
  toolRemovalReasonValidator,
  toolStatusValidator,
} from "./validators";

/**
 * Data model. Invariants are documented in docs/architecture.md; the most
 * important ones are restated next to the table they constrain.
 */
export default defineSchema({
  /**
   * One row per Clerk identity. Only what the app needs: no email, no phone,
   * no avatar. `role` is changed only by the operator-only provisioning
   * mutation; `isTrustedLender` is a reputation flag, not a permission.
   */
  users: defineTable({
    tokenIdentifier: v.string(),
    clerkUserId: v.string(),
    displayName: v.string(),
    role: roleValidator,
    isTrustedLender: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_tokenIdentifier", ["tokenIdentifier"])
    .index("by_clerkUserId", ["clerkUserId"]),

  /**
   * Listings. Removal is a soft delete when any loan references the tool, so
   * historical loans keep pointing at a real document. Ownership never changes.
   */
  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: toolCategoryValidator,
    condition: toolConditionValidator,
    description: v.string(),
    status: toolStatusValidator,
    removedAt: v.optional(v.number()),
    removedBy: v.optional(v.id("users")),
    removalReason: v.optional(toolRemovalReasonValidator),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_status_category", ["status", "category"])
    .index("by_owner_status", ["ownerId", "status"]),

  /**
   * Borrow requests and the loans they become. `lenderId` is copied from the
   * tool at request time (ownership is immutable) so authorization checks
   * need no join. Invariant: approved loans for one tool never overlap.
   */
  loans: defineTable({
    toolId: v.id("tools"),
    lenderId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: isoDateValidator,
    endDate: isoDateValidator,
    status: loanStatusValidator,
    closedReason: v.optional(loanClosedReasonValidator),
    requestedAt: v.number(),
    decidedAt: v.optional(v.number()),
    cancelledAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_tool_status_end", ["toolId", "status", "endDate"])
    .index("by_status_end", ["status", "endDate"])
    .index("by_borrower", ["borrowerId"])
    .index("by_borrower_status", ["borrowerId", "status"])
    .index("by_lender", ["lenderId"]),

  /**
   * Transactional outbox. Rows are inserted in the same mutation as the loan
   * change they describe, then delivered asynchronously (at least once).
   */
  outboxEvents: defineTable({
    eventId: v.string(),
    type: loanEventTypeValidator,
    loanId: v.id("loans"),
    correlationId: v.string(),
    payload: loanEventPayloadValidator,
    status: v.union(v.literal("pending"), v.literal("delivered"), v.literal("failed")),
    attempts: v.number(),
    nextAttemptAt: v.number(),
    leaseExpiresAt: v.optional(v.number()),
    lastAttemptAt: v.optional(v.number()),
    lastError: v.optional(deliveryErrorValidator),
    deliveredAt: v.optional(v.number()),
    failedAt: v.optional(v.number()),
    replayCount: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_eventId", ["eventId"])
    .index("by_status_nextAttempt", ["status", "nextAttemptAt"])
    .index("by_status_updated", ["status", "updatedAt"])
    .index("by_loan", ["loanId"]),

  /**
   * User-facing automation history. `sourceKey` is unique (enforced in
   * mutations) so a retried or replayed write never duplicates an entry.
   */
  loanActivity: defineTable({
    loanId: v.id("loans"),
    kind: activityKindValidator,
    subject: activitySubjectValidator,
    sourceKey: v.string(),
    occurredAt: v.number(),
  })
    .index("by_loan_occurred", ["loanId", "occurredAt"])
    .index("by_sourceKey", ["sourceKey"]),

  /**
   * Idempotency records for Workflow B: one row per (loan, UTC day). The
   * claim/lease fields stop two runs from reminding the same borrower twice.
   */
  overdueReminders: defineTable({
    reminderKey: v.string(),
    loanId: v.id("loans"),
    reminderDate: isoDateValidator,
    status: v.union(v.literal("claimed"), v.literal("sent"), v.literal("failed")),
    attempts: v.number(),
    claimRunId: v.string(),
    leaseExpiresAt: v.optional(v.number()),
    sentAt: v.optional(v.number()),
    lastErrorCode: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_reminderKey", ["reminderKey"])
    .index("by_status_updated", ["status", "updatedAt"]),

  /**
   * Replay protection and idempotency for signed n8n -> Convex requests.
   * A repeated request id with the same body gets the stored response back.
   */
  integrationRequests: defineTable({
    requestId: v.string(),
    endpoint: v.string(),
    bodySha256: v.string(),
    statusCode: v.number(),
    responseBody: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_requestId", ["requestId"])
    .index("by_expiresAt", ["expiresAt"]),

  /** Sanitized failures reported by the n8n error workflow (Workflow C). */
  automationIncidents: defineTable({
    executionId: v.string(),
    workflowId: v.optional(v.string()),
    workflowName: v.string(),
    nodeName: v.optional(v.string()),
    correlationId: v.optional(v.string()),
    message: v.string(),
    occurredAt: v.number(),
    receivedAt: v.number(),
    status: v.union(v.literal("open"), v.literal("resolved")),
    resolvedAt: v.optional(v.number()),
    resolvedBy: v.optional(v.id("users")),
  })
    .index("by_executionId", ["executionId"])
    .index("by_status_received", ["status", "receivedAt"]),

  /** Append-only record of privileged actions. */
  auditEvents: defineTable({
    actorType: v.union(v.literal("admin"), v.literal("operator"), v.literal("system")),
    actorId: v.optional(v.id("users")),
    action: v.union(
      v.literal("user.role_changed"),
      v.literal("user.trusted_lender_changed"),
      v.literal("tool.removed_by_admin"),
      v.literal("outbox.event_replayed"),
      v.literal("incident.resolved"),
    ),
    targetType: v.union(
      v.literal("user"),
      v.literal("tool"),
      v.literal("outboxEvent"),
      v.literal("incident"),
    ),
    targetId: v.string(),
    detail: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_createdAt", ["createdAt"]),
});
