import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { enqueueLoanEvent, newId } from "./automation/outbox";
import { isIsoDate } from "./domain/dates";
import { LIMITS } from "./domain/tools";
import { toolInputSchema } from "./domain/validation";
import { requireOwnedTool, requireUser } from "./lib/auth";
import { appError } from "./lib/errors";
import {
  isoDateValidator,
  toolCategoryValidator,
  toolConditionValidator,
  toolRemovalReasonValidator,
} from "./validators";

const PUBLIC_CATALOG_SIZE = 48;

function parseToday(today: string): string {
  if (!isIsoDate(today)) throw appError("INVALID_INPUT", "Invalid date.");
  return today;
}

function parseToolInput(input: unknown) {
  const parsed = toolInputSchema.safeParse(input);
  if (!parsed.success) {
    throw appError("INVALID_INPUT", parsed.error.issues[0]?.message ?? "Invalid listing.");
  }
  return parsed.data;
}

// ---------------------------------------------------------------------------
// Public (unauthenticated)
// ---------------------------------------------------------------------------

/**
 * Landing-page catalog. Explicit projection: name and category only. No ids,
 * owners, descriptions, timestamps or availability leave this endpoint.
 */
export const listPublicCatalog = query({
  args: {},
  returns: v.array(v.object({ name: v.string(), category: toolCategoryValidator })),
  handler: async (ctx) => {
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_status_category", (q) => q.eq("status", "active"))
      .order("desc")
      .take(PUBLIC_CATALOG_SIZE);
    return tools.map((tool) => ({ name: tool.name, category: tool.category }));
  },
});

// ---------------------------------------------------------------------------
// Explore (signed-in users)
// ---------------------------------------------------------------------------

const dateRangeValidator = v.object({ startDate: isoDateValidator, endDate: isoDateValidator });

const exploreItemValidator = v.object({
  id: v.id("tools"),
  name: v.string(),
  category: toolCategoryValidator,
  condition: toolConditionValidator,
  description: v.string(),
  owner: v.object({ displayName: v.string(), isTrustedLender: v.boolean() }),
  isOwnTool: v.boolean(),
  viewerHasPendingRequest: v.boolean(),
  onLoanToday: v.boolean(),
  bookedRanges: v.array(dateRangeValidator),
});

/** Approved, unreturned loans that still block dates (current or upcoming). */
async function upcomingBookings(ctx: QueryCtx, toolId: Id<"tools">, today: string) {
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_tool_status_end", (q) =>
      q.eq("toolId", toolId).eq("status", "approved").gte("endDate", today),
    )
    .take(10);
  return loans
    .map((loan) => ({ startDate: loan.startDate, endDate: loan.endDate }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

async function hasOverdueLoan(ctx: QueryCtx, toolId: Id<"tools">, today: string) {
  const overdue = await ctx.db
    .query("loans")
    .withIndex("by_tool_status_end", (q) =>
      q.eq("toolId", toolId).eq("status", "approved").lt("endDate", today),
    )
    .first();
  return overdue !== null;
}

/**
 * Browse active listings, optionally by category. `today` comes from the
 * client (Convex queries should not read the clock) and only affects the
 * availability summary, never authorization.
 */
export const explore = query({
  args: {
    paginationOpts: paginationOptsValidator,
    category: v.optional(toolCategoryValidator),
    today: isoDateValidator,
  },
  returns: paginationResultValidator(exploreItemValidator),
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    const today = parseToday(args.today);
    const category = args.category;

    const base = ctx.db.query("tools");
    const indexed =
      category === undefined
        ? base.withIndex("by_status_category", (q) => q.eq("status", "active"))
        : base.withIndex("by_status_category", (q) =>
            q.eq("status", "active").eq("category", category),
          );
    const result = await indexed.order("desc").paginate(args.paginationOpts);

    const myPending = await ctx.db
      .query("loans")
      .withIndex("by_borrower_status", (q) => q.eq("borrowerId", viewer._id).eq("status", "pending"))
      .take(LIMITS.maxPendingRequestsPerBorrower);
    const pendingToolIds = new Set(myPending.map((loan) => loan.toolId));

    const owners = new Map<Id<"users">, Doc<"users"> | null>();
    const page = await Promise.all(
      result.page.map(async (tool) => {
        if (!owners.has(tool.ownerId)) owners.set(tool.ownerId, await ctx.db.get("users", tool.ownerId));
        const owner = owners.get(tool.ownerId) ?? null;
        const bookedRanges = await upcomingBookings(ctx, tool._id, today);
        const onLoanToday =
          bookedRanges.some((range) => range.startDate <= today) ||
          (await hasOverdueLoan(ctx, tool._id, today));
        return {
          id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          owner: {
            displayName: owner?.displayName ?? "Neighbor",
            isTrustedLender: owner?.isTrustedLender ?? false,
          },
          isOwnTool: tool.ownerId === viewer._id,
          viewerHasPendingRequest: pendingToolIds.has(tool._id),
          onLoanToday,
          bookedRanges,
        };
      }),
    );
    return { ...result, page };
  },
});

// ---------------------------------------------------------------------------
// My listings
// ---------------------------------------------------------------------------

export const myListings = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id("tools"),
      name: v.string(),
      category: toolCategoryValidator,
      condition: toolConditionValidator,
      description: v.string(),
      createdAt: v.number(),
      updatedAt: v.number(),
      pendingRequestCount: v.number(),
      approvedLoans: v.array(
        v.object({
          loanId: v.id("loans"),
          borrowerName: v.string(),
          startDate: isoDateValidator,
          endDate: isoDateValidator,
        }),
      ),
    }),
  ),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner_status", (q) => q.eq("ownerId", user._id).eq("status", "active"))
      .order("desc")
      .take(LIMITS.maxActiveListingsPerUser);

    return await Promise.all(
      tools.map(async (tool) => {
        const pending = await ctx.db
          .query("loans")
          .withIndex("by_tool_status_end", (q) => q.eq("toolId", tool._id).eq("status", "pending"))
          .take(LIMITS.maxPendingRequestsPerTool);
        const approved = await ctx.db
          .query("loans")
          .withIndex("by_tool_status_end", (q) => q.eq("toolId", tool._id).eq("status", "approved"))
          .take(20);
        const approvedLoans = await Promise.all(
          approved.map(async (loan) => ({
            loanId: loan._id,
            borrowerName: (await ctx.db.get("users", loan.borrowerId))?.displayName ?? "Neighbor",
            startDate: loan.startDate,
            endDate: loan.endDate,
          })),
        );
        approvedLoans.sort((a, b) => a.startDate.localeCompare(b.startDate));
        return {
          id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          createdAt: tool.createdAt,
          updatedAt: tool.updatedAt,
          pendingRequestCount: pending.length,
          approvedLoans,
        };
      }),
    );
  },
});

const toolInputArgs = {
  name: v.string(),
  category: toolCategoryValidator,
  condition: toolConditionValidator,
  description: v.string(),
};

export const createTool = mutation({
  args: toolInputArgs,
  returns: v.id("tools"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const input = parseToolInput(args);
    const active = await ctx.db
      .query("tools")
      .withIndex("by_owner_status", (q) => q.eq("ownerId", user._id).eq("status", "active"))
      .take(LIMITS.maxActiveListingsPerUser);
    if (active.length >= LIMITS.maxActiveListingsPerUser) {
      throw appError(
        "LIMIT_EXCEEDED",
        `You can have at most ${LIMITS.maxActiveListingsPerUser} active listings.`,
      );
    }
    const now = Date.now();
    return await ctx.db.insert("tools", {
      ownerId: user._id,
      ...input,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateTool = mutation({
  args: { toolId: v.id("tools"), ...toolInputArgs },
  returns: v.null(),
  handler: async (ctx, { toolId, ...rest }) => {
    await requireOwnedTool(ctx, toolId);
    const input = parseToolInput(rest);
    await ctx.db.patch("tools", toolId, { ...input, updatedAt: Date.now() });
    return null;
  },
});

export const deleteTool = mutation({
  args: { toolId: v.id("tools") },
  returns: v.union(v.literal("deleted"), v.literal("archived")),
  handler: async (ctx, { toolId }) => {
    const { user, tool } = await requireOwnedTool(ctx, toolId);
    return await removeToolListing(ctx, { tool, actorId: user._id, reason: "owner_deleted" });
  },
});

/**
 * Listing removal, shared by owners and administrators. Integrity rules:
 *
 * 1. A tool with an approved, unreturned loan can't be removed: someone has
 *    it (or is about to). The lender marks the loan returned first.
 * 2. Pending requests are declined with reason `listing_removed`, and the
 *    borrowers are notified through the outbox.
 * 3. If any loan ever referenced the tool, it is archived (soft-deleted) so
 *    loan history keeps resolving the tool's name. Otherwise it is deleted.
 */
export async function removeToolListing(
  ctx: MutationCtx,
  input: {
    tool: Doc<"tools">;
    actorId: Id<"users">;
    reason: typeof toolRemovalReasonValidator.type;
  },
): Promise<"deleted" | "archived"> {
  const { tool } = input;
  const activeLoan = await ctx.db
    .query("loans")
    .withIndex("by_tool_status_end", (q) => q.eq("toolId", tool._id).eq("status", "approved"))
    .first();
  if (activeLoan !== null) {
    throw appError(
      "CONFLICT",
      "This tool has an approved loan that hasn't been returned. Mark it returned before removing the listing.",
    );
  }

  const now = Date.now();
  const pending = await ctx.db
    .query("loans")
    .withIndex("by_tool_status_end", (q) => q.eq("toolId", tool._id).eq("status", "pending"))
    .take(LIMITS.maxPendingRequestsPerTool);
  const correlationId = newId();
  for (const loan of pending) {
    const declined = {
      ...loan,
      status: "declined" as const,
      closedReason: "listing_removed" as const,
      decidedAt: now,
      updatedAt: now,
    };
    await ctx.db.patch("loans", loan._id, {
      status: declined.status,
      closedReason: declined.closedReason,
      decidedAt: now,
      updatedAt: now,
    });
    await enqueueLoanEvent(ctx, {
      loan: declined,
      type: "loan.declined",
      toolName: tool.name,
      correlationId,
    });
  }

  const anyLoan = await ctx.db
    .query("loans")
    .withIndex("by_tool_status_end", (q) => q.eq("toolId", tool._id))
    .first();
  if (anyLoan === null) {
    await ctx.db.delete("tools", tool._id);
    return "deleted";
  }
  await ctx.db.patch("tools", tool._id, {
    status: "removed",
    removedAt: now,
    removedBy: input.actorId,
    removalReason: input.reason,
    updatedAt: now,
  });
  return "archived";
}
