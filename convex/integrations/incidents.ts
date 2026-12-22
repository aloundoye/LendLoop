import { v } from "convex/values";
import { internalMutation } from "../_generated/server";
import { sanitizeOperationalText } from "../domain/sanitize";
import { logEvent } from "../lib/log";
import { integrationResponseValidator, requestMetaValidator, runIdempotent } from "./idempotency";

/** Workflow C: records a failed n8n execution once per execution id. */
export const recordWorkflowFailure = internalMutation({
  args: {
    meta: requestMetaValidator,
    executionId: v.string(),
    workflowId: v.optional(v.string()),
    workflowName: v.string(),
    nodeName: v.optional(v.string()),
    correlationId: v.optional(v.string()),
    message: v.string(),
    occurredAt: v.number(),
  },
  returns: integrationResponseValidator,
  handler: async (ctx, { meta, ...report }) =>
    runIdempotent(ctx, meta, async () => {
      const existing = await ctx.db
        .query("automationIncidents")
        .withIndex("by_executionId", (q) => q.eq("executionId", report.executionId))
        .first();
      if (existing !== null) return { status: 200, body: { status: "duplicate" } };

      await ctx.db.insert("automationIncidents", {
        executionId: report.executionId,
        ...(report.workflowId ? { workflowId: report.workflowId } : {}),
        workflowName: sanitizeOperationalText(report.workflowName, 128),
        ...(report.nodeName ? { nodeName: sanitizeOperationalText(report.nodeName, 128) } : {}),
        ...(report.correlationId ? { correlationId: report.correlationId } : {}),
        message: sanitizeOperationalText(report.message),
        occurredAt: report.occurredAt,
        receivedAt: Date.now(),
        status: "open",
      });
      logEvent("warn", "automation.incident_recorded", {
        executionId: report.executionId,
        workflowId: report.workflowId,
        correlationId: report.correlationId,
      });
      return { status: 201, body: { status: "recorded" } };
    }),
});
