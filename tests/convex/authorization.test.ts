import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { createTool, day, makeAdmin, NOW, setupConvex, signIn, type TestConvex } from "./setup";

let t: TestConvex;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  t = setupConvex();
});
afterEach(() => {
  vi.useRealTimers();
});

const expectCode = (code: string) => expect.objectContaining({ data: expect.objectContaining({ code }) });

describe("unauthenticated callers", () => {
  it("cannot call protected queries or mutations", async () => {
    await expect(t.query(api.tools.myListings, {})).rejects.toThrow(expectCode("UNAUTHENTICATED"));
    await expect(t.query(api.loans.myRequests, {})).rejects.toThrow(expectCode("UNAUTHENTICATED"));
    await expect(
      t.mutation(api.tools.createTool, {
        name: "Ladder",
        category: "hand_tools",
        condition: "good",
        description: "Six-step aluminium ladder.",
      }),
    ).rejects.toThrow(expectCode("UNAUTHENTICATED"));
    await expect(t.mutation(api.users.ensureCurrentUser, {})).rejects.toThrow(expectCode("UNAUTHENTICATED"));
    await expect(t.query(api.admin.automationOverview, {})).rejects.toThrow(expectCode("UNAUTHENTICATED"));
  });

  it("get null, not an error, from the viewer query", async () => {
    expect(await t.query(api.users.viewer, {})).toBeNull();
  });
});

describe("public catalog", () => {
  it("exposes only tool names and categories", async () => {
    const alice = await signIn(t, "Alice");
    await createTool(alice.as, "Cordless drill");
    const catalog = await t.query(api.tools.listPublicCatalog, {});
    expect(catalog).toEqual([{ name: "Cordless drill", category: "power_tools" }]);
    for (const item of catalog) expect(Object.keys(item).sort()).toEqual(["category", "name"]);
  });

  it("omits removed listings", async () => {
    const alice = await signIn(t, "Alice");
    const toolId = await createTool(alice.as);
    await alice.as.mutation(api.tools.deleteTool, { toolId });
    expect(await t.query(api.tools.listPublicCatalog, {})).toEqual([]);
  });
});

describe("listing ownership", () => {
  it("prevents users from editing or deleting other users' listings", async () => {
    const alice = await signIn(t, "Alice");
    const mallory = await signIn(t, "Mallory");
    const toolId = await createTool(alice.as);
    await expect(
      mallory.as.mutation(api.tools.updateTool, {
        toolId,
        name: "Mine now",
        category: "power_tools",
        condition: "good",
        description: "Trying to take over this listing.",
      }),
    ).rejects.toThrow(expectCode("FORBIDDEN"));
    await expect(mallory.as.mutation(api.tools.deleteTool, { toolId })).rejects.toThrow(expectCode("FORBIDDEN"));
    const tool = await t.run((ctx) => ctx.db.get("tools", toolId));
    expect(tool).toMatchObject({ name: "Cordless drill", status: "active" });
  });

  it("assigns ownership from the identity, ignoring client-supplied owners", async () => {
    const alice = await signIn(t, "Alice");
    await expect(
      alice.as.mutation(api.tools.createTool, {
        name: "Ladder",
        category: "hand_tools",
        condition: "good",
        description: "Six-step aluminium ladder.",
        // @ts-expect-error ownerId is not an accepted argument
        ownerId: alice.userId,
      }),
    ).rejects.toThrow();
  });
});

describe("loan participant authorization", () => {
  async function pendingLoan() {
    const lender = await signIn(t, "Lena");
    const borrower = await signIn(t, "Bo");
    const outsider = await signIn(t, "Mallory");
    const toolId = await createTool(lender.as);
    const loanId = await borrower.as.mutation(api.loans.requestLoan, {
      toolId,
      startDate: day(1),
      endDate: day(3),
    });
    return { lender, borrower, outsider, loanId };
  }

  it("prevents users from approving, declining or returning unrelated requests", async () => {
    const { outsider, loanId } = await pendingLoan();
    for (const fn of [api.loans.approveLoan, api.loans.declineLoan, api.loans.markLoanReturned, api.loans.cancelLoan]) {
      await expect(outsider.as.mutation(fn, { loanId })).rejects.toThrow(expectCode("NOT_FOUND"));
    }
    const loan = await t.run((ctx) => ctx.db.get("loans", loanId));
    expect(loan?.status).toBe("pending");
  });

  it("only lets the lender decide and only the borrower cancel", async () => {
    const { lender, borrower, loanId } = await pendingLoan();
    await expect(borrower.as.mutation(api.loans.approveLoan, { loanId })).rejects.toThrow(expectCode("FORBIDDEN"));
    await expect(borrower.as.mutation(api.loans.declineLoan, { loanId })).rejects.toThrow(expectCode("FORBIDDEN"));
    await expect(lender.as.mutation(api.loans.cancelLoan, { loanId })).rejects.toThrow(expectCode("FORBIDDEN"));
    await lender.as.mutation(api.loans.approveLoan, { loanId });
    await expect(borrower.as.mutation(api.loans.markLoanReturned, { loanId })).rejects.toThrow(
      expectCode("FORBIDDEN"),
    );
  });

  it("hides unrelated loans and their activity", async () => {
    const { lender, borrower, outsider, loanId } = await pendingLoan();
    await expect(outsider.as.query(api.loans.loanActivity, { loanId })).rejects.toThrow(expectCode("NOT_FOUND"));
    expect(await outsider.as.query(api.loans.myRequests, {})).toEqual([]);
    expect(await outsider.as.query(api.loans.incomingRequests, {})).toEqual([]);
    expect(await lender.as.query(api.loans.loanActivity, { loanId })).toEqual([]);
    expect(await borrower.as.query(api.loans.myRequests, {})).toHaveLength(1);
  });
});

describe("administrator operations", () => {
  it("are rejected for ordinary users", async () => {
    const alice = await signIn(t, "Alice");
    const bob = await signIn(t, "Bob");
    const toolId = await createTool(alice.as);
    const page = { paginationOpts: { numItems: 10, cursor: null } };
    await expect(bob.as.query(api.admin.listLoans, page)).rejects.toThrow(expectCode("FORBIDDEN"));
    await expect(bob.as.query(api.admin.listUsers, page)).rejects.toThrow(expectCode("FORBIDDEN"));
    await expect(bob.as.query(api.admin.automationOverview, {})).rejects.toThrow(expectCode("FORBIDDEN"));
    await expect(bob.as.mutation(api.admin.removeTool, { toolId })).rejects.toThrow(expectCode("FORBIDDEN"));
    await expect(
      bob.as.mutation(api.admin.setTrustedLender, { userId: bob.userId, trusted: true }),
    ).rejects.toThrow(expectCode("FORBIDDEN"));
  });

  it("work for administrators and are audited", async () => {
    const admin = await signIn(t, "Ada");
    await makeAdmin(t, admin.userId);
    const lender = await signIn(t, "Lena");
    await admin.as.mutation(api.admin.setTrustedLender, { userId: lender.userId, trusted: true });
    const users = await admin.as.query(api.admin.listUsers, { paginationOpts: { numItems: 10, cursor: null } });
    expect(users.page.find((u) => u.id === lender.userId)).toMatchObject({ isTrustedLender: true, role: "user" });
    const audit = await admin.as.query(api.admin.recentAuditEvents, {});
    expect(audit[0]).toMatchObject({ action: "user.trusted_lender_changed", actorName: "Ada" });
  });

  it("do not let an admin change their own trusted status", async () => {
    const admin = await signIn(t, "Ada");
    await makeAdmin(t, admin.userId);
    await expect(
      admin.as.mutation(api.admin.setTrustedLender, { userId: admin.userId, trusted: true }),
    ).rejects.toThrow(expectCode("FORBIDDEN"));
  });
});

describe("privilege escalation", () => {
  it("ignores role claims in the identity token: new users are always `user`", async () => {
    const eve = await signIn(t, "Eve", { role: "admin", "public_metadata.role": "admin" });
    const viewer = await eve.as.query(api.users.viewer, {});
    expect(viewer?.role).toBe("user");
    await expect(eve.as.query(api.admin.automationOverview, {})).rejects.toThrow(expectCode("FORBIDDEN"));
  });

  it("offers no public function that accepts a role", async () => {
    const eve = await signIn(t, "Eve");
    await expect(
      // @ts-expect-error ensureCurrentUser takes no arguments
      eve.as.mutation(api.users.ensureCurrentUser, { role: "admin" }),
    ).rejects.toThrow();
    // Trusted-lender status is not a role and grants nothing.
    const admin = await signIn(t, "Ada");
    await makeAdmin(t, admin.userId);
    await admin.as.mutation(api.admin.setTrustedLender, { userId: eve.userId, trusted: true });
    await expect(eve.as.query(api.admin.automationOverview, {})).rejects.toThrow(expectCode("FORBIDDEN"));
  });

  it("allows role changes only through the internal provisioning function", async () => {
    const eve = await signIn(t, "Eve");
    // Compile-time guard: the client API has no role-changing function. If
    // setUserRole ever became public, this @ts-expect-error would fail
    // `pnpm typecheck`. (Visibility itself is enforced by the Convex backend;
    // convex-test does not emulate it.)
    // @ts-expect-error setUserRole is internal, so it is not part of the client API
    void api.provisioning.setUserRole;
    const result = await t.mutation(internal.provisioning.setUserRole, {
      clerkUserId: eve.clerkUserId,
      role: "admin",
    });
    expect(result).toMatchObject({ previousRole: "user", role: "admin" });
    expect((await eve.as.query(api.users.viewer, {}))?.role).toBe("admin");
    const audit = await t.run((ctx) => ctx.db.query("auditEvents").collect());
    expect(audit).toEqual([expect.objectContaining({ action: "user.role_changed", actorType: "operator" })]);
  });
});
