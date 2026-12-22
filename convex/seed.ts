import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { addDays, utcDay } from "./domain/dates";
import type { ToolCategory, ToolCondition } from "./domain/tools";

/**
 * Demo data for local evaluation: `npx convex run seed:demoData`.
 *
 * Internal, so only an operator with deployment credentials can run it (it is
 * not reachable from the browser or the HTTP router). It creates three
 * neighbors who can't sign in (their identities don't exist in Clerk), their
 * listings, and loans in every state, including one overdue loan so the
 * daily reminder workflow has something to do.
 *
 * Seed loans are written directly, without outbox events: they describe
 * history, not changes anyone needs to be notified about. Idempotent: does
 * nothing if the seed users already exist.
 */

const NEIGHBORS = [
  { key: "ana", displayName: "Ana", trusted: true },
  { key: "sam", displayName: "Sam", trusted: false },
  { key: "lee", displayName: "Lee", trusted: false },
] as const;

type SeedTool = {
  owner: (typeof NEIGHBORS)[number]["key"];
  name: string;
  category: ToolCategory;
  condition: ToolCondition;
  description: string;
};

const TOOLS: SeedTool[] = [
  {
    owner: "ana",
    name: "Cordless drill with two batteries",
    category: "power_tools",
    condition: "like_new",
    description: "18V drill/driver, two batteries and charger, plus a basic bit set. Batteries last a full afternoon.",
  },
  {
    owner: "ana",
    name: "Extension ladder (6 m)",
    category: "hand_tools",
    condition: "good",
    description: "Aluminium two-section ladder. Heavy: you'll want a car or a second person to carry it.",
  },
  {
    owner: "sam",
    name: "Pressure washer",
    category: "power_tools",
    condition: "good",
    description: "Electric, 130 bar, with a patio cleaner attachment. Bring your own outdoor extension cord.",
  },
  {
    owner: "sam",
    name: "Four-person tent",
    category: "camping",
    condition: "fair",
    description: "Dome tent with rain fly and footprint. One pole sleeve is patched but holds up fine in rain.",
  },
  {
    owner: "lee",
    name: "Stand mixer",
    category: "kitchen",
    condition: "like_new",
    description: "5-quart stand mixer with dough hook, whisk and paddle. Great for holiday baking.",
  },
  {
    owner: "lee",
    name: "Hedge trimmer",
    category: "gardening",
    condition: "worn",
    description: "Corded hedge trimmer, 55 cm blade. Works well but the guard is scratched.",
  },
  {
    owner: "lee",
    name: "Car jack and stands",
    category: "automotive",
    condition: "good",
    description: "2-ton trolley jack with a pair of axle stands. For tire changes and light maintenance.",
  },
];

async function insertLoan(
  ctx: MutationCtx,
  loan: {
    toolId: Id<"tools">;
    lenderId: Id<"users">;
    borrowerId: Id<"users">;
    startDate: string;
    endDate: string;
    status: "pending" | "approved" | "returned" | "declined";
    now: number;
  },
) {
  const { now, ...rest } = loan;
  await ctx.db.insert("loans", {
    ...rest,
    requestedAt: now,
    updatedAt: now,
    ...(loan.status !== "pending" ? { decidedAt: now } : {}),
    ...(loan.status === "returned" ? { returnedAt: now } : {}),
  });
}

export const demoData = internalMutation({
  args: {},
  returns: v.union(v.literal("seeded"), v.literal("already_seeded")),
  handler: async (ctx) => {
    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", "seed_ana"))
      .unique();
    if (existing !== null) return "already_seeded" as const;

    const now = Date.now();
    const today = utcDay(now);
    const users = new Map<string, Id<"users">>();
    for (const neighbor of NEIGHBORS) {
      users.set(
        neighbor.key,
        await ctx.db.insert("users", {
          tokenIdentifier: `seed|${neighbor.key}`,
          clerkUserId: `seed_${neighbor.key}`,
          displayName: neighbor.displayName,
          role: "user",
          isTrustedLender: neighbor.trusted,
          createdAt: now,
          updatedAt: now,
        }),
      );
    }
    const user = (key: string) => {
      const id = users.get(key);
      if (id === undefined) throw new Error(`Unknown seed user ${key}`);
      return id;
    };

    const tools = new Map<string, Id<"tools">>();
    for (const tool of TOOLS) {
      const { owner, ...fields } = tool;
      tools.set(
        tool.name,
        await ctx.db.insert("tools", {
          ownerId: user(owner),
          ...fields,
          status: "active",
          createdAt: now,
          updatedAt: now,
        }),
      );
    }
    const tool = (name: string) => {
      const id = tools.get(name);
      if (id === undefined) throw new Error(`Unknown seed tool ${name}`);
      return id;
    };

    // Overdue: Sam has had Ana's ladder since last week; it was due 2 days ago.
    await insertLoan(ctx, {
      toolId: tool("Extension ladder (6 m)"),
      lenderId: user("ana"),
      borrowerId: user("sam"),
      startDate: addDays(today, -7),
      endDate: addDays(today, -2),
      status: "approved",
      now,
    });
    // Upcoming approved loan: Lee borrows Sam's pressure washer next week.
    await insertLoan(ctx, {
      toolId: tool("Pressure washer"),
      lenderId: user("sam"),
      borrowerId: user("lee"),
      startDate: addDays(today, 5),
      endDate: addDays(today, 7),
      status: "approved",
      now,
    });
    // Pending request waiting on Ana.
    await insertLoan(ctx, {
      toolId: tool("Cordless drill with two batteries"),
      lenderId: user("ana"),
      borrowerId: user("lee"),
      startDate: addDays(today, 2),
      endDate: addDays(today, 3),
      status: "pending",
      now,
    });
    // History.
    await insertLoan(ctx, {
      toolId: tool("Four-person tent"),
      lenderId: user("sam"),
      borrowerId: user("ana"),
      startDate: addDays(today, -30),
      endDate: addDays(today, -27),
      status: "returned",
      now,
    });
    return "seeded" as const;
  },
});
