import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

type AuditInput = Omit<Doc<"auditEvents">, "_id" | "_creationTime" | "createdAt"> & {
  actorId?: Id<"users">;
};

/** Appends to the audit log in the same transaction as the audited change. */
export async function recordAudit(ctx: MutationCtx, entry: AuditInput): Promise<void> {
  await ctx.db.insert("auditEvents", { ...entry, createdAt: Date.now() });
}
