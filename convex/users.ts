import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { sanitizeDisplayName } from "./domain/validation";
import { getViewer } from "./lib/auth";
import { appError } from "./lib/errors";
import { roleValidator } from "./validators";

const viewerValidator = v.object({
  id: v.id("users"),
  displayName: v.string(),
  role: roleValidator,
  isTrustedLender: v.boolean(),
});

function toViewer(user: Doc<"users">) {
  return {
    id: user._id,
    displayName: user.displayName,
    role: user.role,
    isTrustedLender: user.isTrustedLender,
  };
}

/**
 * Creates or refreshes the caller's user record from the verified identity.
 * Takes no arguments: nothing about the user (least of all the role) can be
 * supplied by the client. New users always start as `user`.
 */
export const ensureCurrentUser = mutation({
  args: {},
  returns: viewerValidator,
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (identity === null) throw appError("UNAUTHENTICATED", "Please sign in to continue.");

    const displayName =
      sanitizeDisplayName(identity.givenName) ??
      sanitizeDisplayName(identity.name) ??
      sanitizeDisplayName(identity.nickname) ??
      "Neighbor";
    const now = Date.now();

    const existing = await ctx.db
      .query("users")
      .withIndex("by_tokenIdentifier", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing !== null) {
      if (existing.displayName !== displayName) {
        await ctx.db.patch("users", existing._id, { displayName, updatedAt: now });
        return toViewer({ ...existing, displayName });
      }
      return toViewer(existing);
    }

    const id = await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      clerkUserId: identity.subject,
      displayName,
      role: "user",
      isTrustedLender: false,
      createdAt: now,
      updatedAt: now,
    });
    const created = await ctx.db.get("users", id);
    if (created === null) throw new Error("User insert was not readable");
    return toViewer(created);
  },
});

/** The signed-in user's own profile, or null when signed out / not stored yet. */
export const viewer = query({
  args: {},
  returns: v.union(viewerValidator, v.null()),
  handler: async (ctx) => {
    const user = await getViewer(ctx);
    return user === null ? null : toViewer(user);
  },
});
