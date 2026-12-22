import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { recordAudit } from "./lib/audit";
import { roleValidator } from "./validators";

/**
 * Operator-only role management. These are internal functions: they can't be
 * called from a browser, only by someone holding deployment credentials:
 *
 *   npx convex run provisioning:setUserRole \
 *     '{"clerkUserId":"user_2abc...","role":"admin"}'        # add --prod for production
 *
 * There is deliberately no public mutation that changes a role, so no admin
 * session (stolen or not) can mint further admins.
 */
export const setUserRole = internalMutation({
  args: { clerkUserId: v.string(), role: roleValidator },
  returns: v.object({ userId: v.id("users"), previousRole: roleValidator, role: roleValidator }),
  handler: async (ctx, { clerkUserId, role }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", clerkUserId))
      .unique();
    if (user === null) {
      throw new Error("No LendLoop user has that Clerk user id. They must sign in once first.");
    }
    if (user.role !== role) {
      await ctx.db.patch("users", user._id, { role, updatedAt: Date.now() });
      await recordAudit(ctx, {
        actorType: "operator",
        action: "user.role_changed",
        targetType: "user",
        targetId: user._id,
        detail: `${user.role} -> ${role}`,
      });
    }
    return { userId: user._id, previousRole: user.role, role };
  },
});

export const listAdmins = internalQuery({
  args: {},
  returns: v.array(v.object({ userId: v.id("users"), clerkUserId: v.string(), displayName: v.string() })),
  handler: async (ctx) => {
    const users = await ctx.db.query("users").take(1000);
    return users
      .filter((user) => user.role === "admin")
      .map((user) => ({ userId: user._id, clerkUserId: user.clerkUserId, displayName: user.displayName }));
  },
});
