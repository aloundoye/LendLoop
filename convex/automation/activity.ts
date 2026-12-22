import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { ActivityKind, ActivitySubject } from "../domain/automation";

/**
 * Appends a loan activity entry exactly once per `sourceKey`. Retried
 * deliveries and replayed write-backs reuse the same key, so they are no-ops.
 * Returns whether a new entry was written.
 */
export async function recordActivity(
  ctx: MutationCtx,
  entry: {
    loanId: Id<"loans">;
    kind: ActivityKind;
    subject: ActivitySubject;
    sourceKey: string;
    occurredAt: number;
  },
): Promise<boolean> {
  const existing = await ctx.db
    .query("loanActivity")
    .withIndex("by_sourceKey", (q) => q.eq("sourceKey", entry.sourceKey))
    .first();
  if (existing !== null) return false;
  await ctx.db.insert("loanActivity", entry);
  return true;
}
