import { z } from "zod";
import { isIsoDate } from "../domain/dates";
import { REMINDER_POLICY } from "../domain/automation";

/**
 * Strict request schemas for the signed n8n -> Convex endpoints. `.strict()`
 * rejects unknown keys so a workflow can't smuggle fields we don't expect.
 */

export const INTEGRATION_PATHS = {
  claimReminders: "/integrations/n8n/overdue-reminders/claim",
  reminderResults: "/integrations/n8n/overdue-reminders/results",
  workflowFailures: "/integrations/n8n/workflow-failures",
} as const;

const isoDate = z.string().refine(isIsoDate, "Expected a YYYY-MM-DD date.");
const opaqueId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const claimRemindersSchema = z
  .object({
    runId: z.uuid(),
    /** null on the first page; afterwards the `runDate` the server returned. */
    runDate: isoDate.nullable(),
    cursor: z.string().min(1).max(4096).nullable(),
    batchSize: z.number().int().min(1).max(REMINDER_POLICY.maxBatchSize),
  })
  .strict()
  .refine((body) => body.cursor === null || body.runDate !== null, {
    message: "A cursor requires the runDate from the previous page.",
    path: ["runDate"],
  });

export const reminderResultsSchema = z
  .object({
    runId: z.uuid(),
    results: z
      .array(
        z
          .object({
            reminderKey: z.string().regex(/^overdue:[A-Za-z0-9]{1,64}:\d{4}-\d{2}-\d{2}$/),
            outcome: z.enum(["sent", "failed"]),
            errorCode: z
              .string()
              .regex(/^[a-z0-9_]{1,40}$/)
              .optional(),
          })
          .strict(),
      )
      .min(1)
      .max(REMINDER_POLICY.maxBatchSize),
  })
  .strict();

export const workflowFailureSchema = z
  .object({
    executionId: opaqueId,
    workflowId: opaqueId.optional(),
    workflowName: z.string().min(1).max(128),
    nodeName: z.string().min(1).max(128).optional(),
    correlationId: opaqueId.optional(),
    message: z.string().min(1).max(2000),
    occurredAt: z.iso.datetime({ offset: true }),
  })
  .strict();
