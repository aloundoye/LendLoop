import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { enqueueLoanEvent, newId } from "./automation/outbox";
import { describeActivity } from "./domain/automation";
import { checkRequestedRange, rangesOverlap, utcDay, type DateRange } from "./domain/dates";
import { canTransition, LOAN_ACTIONS, type LoanAction } from "./domain/loanStateMachine";
import { LIMITS } from "./domain/tools";
import { requireLoanParticipant, requireUser } from "./lib/auth";
import { appError } from "./lib/errors";
import {
  activityKindValidator,
  isoDateValidator,
  loanClosedReasonValidator,
  loanStatusValidator,
  toolCategoryValidator,
} from "./validators";

/**
 * Loan lifecycle. Every rule lives in a mutation, and each mutation is one
 * serializable transaction, so checks and writes can't interleave with a
 * concurrent request: two lenders' tabs approving overlapping requests at the
 * same moment conflict, Convex retries the loser, and the retry sees the
 * other approval and rejects (see tests/convex/loans.test.ts).
 */

/** First approved loan on the tool that shares a day with `range`, if any. */
async function findApprovedOverlap(
  ctx: QueryCtx,
  toolId: Id<"tools">,
  range: DateRange,
): Promise<Doc<"loans"> | null> {
  // Index range narrows to loans ending on/after our start; the start-date
  // half of the overlap test is checked in code. Approved loans for one tool
  // never overlap each other, so this scan is short.
  const candidates = ctx.db
    .query("loans")
    .withIndex("by_tool_status_end", (q) =>
      q.eq("toolId", toolId).eq("status", "approved").gte("endDate", range.startDate),
    );
  for await (const loan of candidates) {
    if (loan.startDate > range.endDate) continue;
    if (rangesOverlap(loan, range)) return loan;
  }
  return null;
}

export const requestLoan = mutation({
  args: { toolId: v.id("tools"), startDate: isoDateValidator, endDate: isoDateValidator },
  returns: v.id("loans"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const tool = await ctx.db.get("tools", args.toolId);
    if (tool === null || tool.status !== "active") {
      throw appError("NOT_FOUND", "This tool is no longer listed.");
    }
    if (tool.ownerId === user._id) throw appError("FORBIDDEN", "You can't borrow your own tool.");

    const now = Date.now();
    const range = { startDate: args.startDate, endDate: args.endDate };
    const check = checkRequestedRange(range, utcDay(now));
    if (!check.ok) throw appError("INVALID_INPUT", check.message);

    const myPending = await ctx.db
      .query("loans")
      .withIndex("by_borrower_status", (q) => q.eq("borrowerId", user._id).eq("status", "pending"))
      .take(LIMITS.maxPendingRequestsPerBorrower);
    if (myPending.some((loan) => loan.toolId === tool._id && rangesOverlap(loan, range))) {
      throw appError("CONFLICT", "You already have a pending request for this tool on those dates.");
    }
    if (myPending.length >= LIMITS.maxPendingRequestsPerBorrower) {
      throw appError(
        "LIMIT_EXCEEDED",
        `You can have at most ${LIMITS.maxPendingRequestsPerBorrower} pending requests. Cancel one first.`,
      );
    }
    const toolPending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status_end", (q) => q.eq("toolId", tool._id).eq("status", "pending"))
      .take(LIMITS.maxPendingRequestsPerTool);
    if (toolPending.length >= LIMITS.maxPendingRequestsPerTool) {
      throw appError("LIMIT_EXCEEDED", "This tool has too many open requests right now. Try again later.");
    }
    if ((await findApprovedOverlap(ctx, tool._id, range)) !== null) {
      throw appError("CONFLICT", "Those dates are already booked. Pick different dates.");
    }

    const loanId = await ctx.db.insert("loans", {
      toolId: tool._id,
      lenderId: tool.ownerId,
      borrowerId: user._id,
      startDate: range.startDate,
      endDate: range.endDate,
      status: "pending",
      requestedAt: now,
      updatedAt: now,
    });
    const loan = await ctx.db.get("loans", loanId);
    if (loan === null) throw new Error("Loan insert was not readable");
    await enqueueLoanEvent(ctx, {
      loan,
      type: "loan.requested",
      toolName: tool.name,
      correlationId: newId(),
    });
    return loanId;
  },
});

async function transitionLoan(ctx: MutationCtx, loanId: Id<"loans">, action: LoanAction) {
  const rule = LOAN_ACTIONS[action];
  const { loan, role } = await requireLoanParticipant(ctx, loanId);
  if (role !== rule.actor) {
    throw appError("FORBIDDEN", `Only the ${rule.actor} can ${rule.verb} this request.`);
  }
  if (loan.status !== rule.from || !canTransition(loan.status, rule.to)) {
    throw appError("CONFLICT", rule.invalidMessage);
  }

  const tool = await ctx.db.get("tools", loan.toolId);
  const toolName = tool?.name ?? "Removed listing";
  const now = Date.now();
  const correlationId = newId();

  if (action === "approve") {
    if (tool === null || tool.status !== "active") {
      throw appError("CONFLICT", "This listing was removed, so the request can't be approved.");
    }
    if (loan.startDate < utcDay(now)) {
      throw appError(
        "CONFLICT",
        "This request's start date has passed. Decline it so the borrower can ask for new dates.",
      );
    }
    if ((await findApprovedOverlap(ctx, loan.toolId, loan)) !== null) {
      throw appError("CONFLICT", "These dates overlap a loan you already approved.");
    }
  }

  const patch =
    action === "approve" || action === "decline"
      ? { status: rule.to, decidedAt: now, updatedAt: now }
      : action === "cancel"
        ? { status: rule.to, cancelledAt: now, updatedAt: now }
        : { status: rule.to, returnedAt: now, updatedAt: now };
  await ctx.db.patch("loans", loanId, patch);
  const updated = { ...loan, ...patch };

  const eventType = {
    approve: "loan.approved",
    decline: "loan.declined",
    cancel: "loan.cancelled",
    markReturned: "loan.returned",
  } as const;
  await enqueueLoanEvent(ctx, { loan: updated, type: eventType[action], toolName, correlationId });

  if (action === "approve") {
    // Other pending requests for overlapping days can no longer be approved;
    // close them now instead of leaving borrowers waiting on a dead request.
    const pending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status_end", (q) => q.eq("toolId", loan.toolId).eq("status", "pending"))
      .take(LIMITS.maxPendingRequestsPerTool);
    for (const other of pending) {
      if (other._id === loanId || !rangesOverlap(other, loan)) continue;
      const declinedPatch = {
        status: "declined" as const,
        closedReason: "dates_unavailable" as const,
        decidedAt: now,
        updatedAt: now,
      };
      await ctx.db.patch("loans", other._id, declinedPatch);
      await enqueueLoanEvent(ctx, {
        loan: { ...other, ...declinedPatch },
        type: "loan.declined",
        toolName,
        correlationId,
      });
    }
  }
}

const loanIdArgs = { loanId: v.id("loans") };

export const approveLoan = mutation({
  args: loanIdArgs,
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    await transitionLoan(ctx, loanId, "approve");
    return null;
  },
});

export const declineLoan = mutation({
  args: loanIdArgs,
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    await transitionLoan(ctx, loanId, "decline");
    return null;
  },
});

export const cancelLoan = mutation({
  args: loanIdArgs,
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    await transitionLoan(ctx, loanId, "cancel");
    return null;
  },
});

export const markLoanReturned = mutation({
  args: loanIdArgs,
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    await transitionLoan(ctx, loanId, "markReturned");
    return null;
  },
});

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

const loanSummaryValidator = v.object({
  id: v.id("loans"),
  tool: v.object({ name: v.string(), category: toolCategoryValidator, isRemoved: v.boolean() }),
  counterpartName: v.string(),
  startDate: isoDateValidator,
  endDate: isoDateValidator,
  status: loanStatusValidator,
  closedReason: v.optional(loanClosedReasonValidator),
  requestedAt: v.number(),
  decidedAt: v.optional(v.number()),
  returnedAt: v.optional(v.number()),
  conflictsWithApproved: v.boolean(),
});

const LIST_LIMIT = 100;

async function summarize(ctx: QueryCtx, loan: Doc<"loans">, viewerRole: "lender" | "borrower") {
  const tool = await ctx.db.get("tools", loan.toolId);
  const counterpart = await ctx.db.get(
    "users",
    viewerRole === "lender" ? loan.borrowerId : loan.lenderId,
  );
  const conflictsWithApproved =
    viewerRole === "lender" && loan.status === "pending"
      ? (await findApprovedOverlap(ctx, loan.toolId, loan)) !== null
      : false;
  return {
    id: loan._id,
    tool: {
      name: tool?.name ?? "Removed listing",
      category: tool?.category ?? ("other" as const),
      isRemoved: tool === null || tool.status === "removed",
    },
    counterpartName: counterpart?.displayName ?? "Neighbor",
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    ...(loan.closedReason ? { closedReason: loan.closedReason } : {}),
    requestedAt: loan.requestedAt,
    ...(loan.decidedAt !== undefined ? { decidedAt: loan.decidedAt } : {}),
    ...(loan.returnedAt !== undefined ? { returnedAt: loan.returnedAt } : {}),
    conflictsWithApproved,
  };
}

/** Requests the signed-in user made, newest first. */
export const myRequests = query({
  args: {},
  returns: v.array(loanSummaryValidator),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", user._id))
      .order("desc")
      .take(LIST_LIMIT);
    return await Promise.all(loans.map((loan) => summarize(ctx, loan, "borrower")));
  },
});

/** Requests for tools the signed-in user lends, newest first. */
export const incomingRequests = query({
  args: {},
  returns: v.array(loanSummaryValidator),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_lender", (q) => q.eq("lenderId", user._id))
      .order("desc")
      .take(LIST_LIMIT);
    return await Promise.all(loans.map((loan) => summarize(ctx, loan, "lender")));
  },
});

/** Recent automation activity for one loan; participants only. */
export const loanActivity = query({
  args: loanIdArgs,
  returns: v.array(
    v.object({
      id: v.id("loanActivity"),
      kind: activityKindValidator,
      label: v.string(),
      occurredAt: v.number(),
    }),
  ),
  handler: async (ctx, { loanId }) => {
    await requireLoanParticipant(ctx, loanId);
    const entries = await ctx.db
      .query("loanActivity")
      .withIndex("by_loan_occurred", (q) => q.eq("loanId", loanId))
      .order("desc")
      .take(10);
    return entries.map((entry) => ({
      id: entry._id,
      kind: entry.kind,
      label: describeActivity(entry.kind, entry.subject),
      occurredAt: entry.occurredAt,
    }));
  },
});
