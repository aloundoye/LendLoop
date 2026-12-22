import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { LoanParticipantRole } from "../domain/loanStateMachine";
import { appError } from "./errors";

/**
 * Authorization helpers. Every public query and mutation goes through one of
 * these. Identity always comes from the verified JWT (`ctx.auth`), never from
 * arguments, and the role comes from our own database, never from the token.
 *
 * `QueryCtx` is accepted everywhere because a MutationCtx is a superset, so
 * the same checks serve reads and writes.
 */

/** The signed-in user's record, or null when signed out or not yet stored. */
export async function getViewer(ctx: QueryCtx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_tokenIdentifier", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
}

export async function requireUser(ctx: QueryCtx): Promise<Doc<"users">> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) throw appError("UNAUTHENTICATED", "Please sign in to continue.");
  const user = await ctx.db
    .query("users")
    .withIndex("by_tokenIdentifier", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
  if (user === null) {
    // The client creates the record right after sign-in (users.ensureCurrentUser).
    throw appError("UNAUTHENTICATED", "Your account is still being set up. Please retry.");
  }
  return user;
}

export async function requireAdmin(ctx: QueryCtx): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (user.role !== "admin") throw appError("FORBIDDEN", "Administrator access is required.");
  return user;
}

/**
 * The signed-in user must own the tool. Listings are visible to every
 * signed-in user, so "forbidden" reveals nothing that isn't already public.
 */
export async function requireOwnedTool(
  ctx: QueryCtx,
  toolId: Id<"tools">,
): Promise<{ user: Doc<"users">; tool: Doc<"tools"> }> {
  const user = await requireUser(ctx);
  const tool = await ctx.db.get("tools", toolId);
  if (tool === null || tool.status !== "active") {
    throw appError("NOT_FOUND", "That listing doesn't exist or was removed.");
  }
  if (tool.ownerId !== user._id) throw appError("FORBIDDEN", "You can only change your own listings.");
  return { user, tool };
}

/**
 * The signed-in user must be the lender or the borrower of the loan.
 * Outsiders get NOT_FOUND, the same answer as for an id that doesn't exist,
 * so loan ids can't be probed.
 */
export async function requireLoanParticipant(
  ctx: QueryCtx,
  loanId: Id<"loans">,
): Promise<{ user: Doc<"users">; loan: Doc<"loans">; role: LoanParticipantRole }> {
  const user = await requireUser(ctx);
  const loan = await ctx.db.get("loans", loanId);
  if (loan !== null) {
    if (loan.lenderId === user._id) return { user, loan, role: "lender" };
    if (loan.borrowerId === user._id) return { user, loan, role: "borrower" };
  }
  throw appError("NOT_FOUND", "That request doesn't exist.");
}
