import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { createTool, day, makeAdmin, NOW, setupConvex, signIn, TODAY, type AsUser, type TestConvex } from "./setup";

let t: TestConvex;
let lender: Awaited<ReturnType<typeof signIn>>;
let borrower: Awaited<ReturnType<typeof signIn>>;
let toolId: Id<"tools">;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  t = setupConvex();
  lender = await signIn(t, "Lena");
  borrower = await signIn(t, "Bo");
  toolId = await createTool(lender.as);
});
afterEach(() => {
  vi.useRealTimers();
});

const expectCode = (code: string) => expect.objectContaining({ data: expect.objectContaining({ code }) });
const request = (as: AsUser, startOffset: number, endOffset: number, tool = toolId) =>
  as.mutation(api.loans.requestLoan, { toolId: tool, startDate: day(startOffset), endDate: day(endOffset) });
const loanStatus = async (loanId: Id<"loans">) => (await t.run((ctx) => ctx.db.get("loans", loanId)))?.status;

describe("borrow requests", () => {
  it("creates a pending loan that references tool, lender and borrower", async () => {
    const loanId = await request(borrower.as, 1, 3);
    const loan = await t.run((ctx) => ctx.db.get("loans", loanId));
    expect(loan).toMatchObject({
      toolId,
      lenderId: lender.userId,
      borrowerId: borrower.userId,
      startDate: day(1),
      endDate: day(3),
      status: "pending",
    });
  });

  it("rejects borrowing your own tool", async () => {
    await expect(request(lender.as, 1, 2)).rejects.toThrow(expectCode("FORBIDDEN"));
  });

  it("rejects invalid date ranges", async () => {
    await expect(request(borrower.as, 3, 1)).rejects.toThrow(expectCode("INVALID_INPUT"));
    await expect(request(borrower.as, -1, 2)).rejects.toThrow(expectCode("INVALID_INPUT"));
    await expect(request(borrower.as, 1, 40)).rejects.toThrow(expectCode("INVALID_INPUT"));
    await expect(
      borrower.as.mutation(api.loans.requestLoan, { toolId, startDate: "2026-02-30", endDate: "2026-03-20" }),
    ).rejects.toThrow(expectCode("INVALID_INPUT"));
  });

  it("allows a request starting today (UTC)", async () => {
    const loanId = await request(borrower.as, 0, 0);
    expect((await t.run((ctx) => ctx.db.get("loans", loanId)))?.startDate).toBe(TODAY);
  });

  it("allows several borrowers to hold overlapping pending requests", async () => {
    const other = await signIn(t, "Cy");
    await request(borrower.as, 1, 5);
    await request(other.as, 3, 7);
    expect(await lender.as.query(api.loans.incomingRequests, {})).toHaveLength(2);
  });

  it("rejects a duplicate overlapping request from the same borrower", async () => {
    await request(borrower.as, 1, 5);
    await expect(request(borrower.as, 4, 6)).rejects.toThrow(expectCode("CONFLICT"));
  });

  it("rejects requests for dates that are already booked", async () => {
    const first = await request(borrower.as, 1, 3);
    await lender.as.mutation(api.loans.approveLoan, { loanId: first });
    const other = await signIn(t, "Cy");
    await expect(request(other.as, 3, 4)).rejects.toThrow(expectCode("CONFLICT"));
    await request(other.as, 4, 5); // the next day is free
  });

  it("limits how many pending requests one borrower can hold", async () => {
    for (let i = 0; i < 10; i++) {
      const tool = await createTool(lender.as, `Tool ${i}`);
      await request(borrower.as, 1, 2, tool);
    }
    const extra = await createTool(lender.as, "One too many");
    await expect(request(borrower.as, 1, 2, extra)).rejects.toThrow(expectCode("LIMIT_EXCEEDED"));
  });

  it("rejects requests for removed listings", async () => {
    await lender.as.mutation(api.tools.deleteTool, { toolId });
    await expect(request(borrower.as, 1, 2)).rejects.toThrow(expectCode("NOT_FOUND"));
  });
});

describe("state transitions", () => {
  it("follows pending -> approved -> returned", async () => {
    const loanId = await request(borrower.as, 1, 3);
    await lender.as.mutation(api.loans.approveLoan, { loanId });
    expect(await loanStatus(loanId)).toBe("approved");
    await lender.as.mutation(api.loans.markLoanReturned, { loanId });
    expect(await loanStatus(loanId)).toBe("returned");
  });

  it("rejects every transition not in the state machine", async () => {
    const pending = await request(borrower.as, 1, 1);
    await expect(lender.as.mutation(api.loans.markLoanReturned, { loanId: pending })).rejects.toThrow(
      expectCode("CONFLICT"),
    );

    await lender.as.mutation(api.loans.approveLoan, { loanId: pending });
    await expect(lender.as.mutation(api.loans.approveLoan, { loanId: pending })).rejects.toThrow(
      expectCode("CONFLICT"),
    );
    await expect(lender.as.mutation(api.loans.declineLoan, { loanId: pending })).rejects.toThrow(
      expectCode("CONFLICT"),
    );
    await expect(borrower.as.mutation(api.loans.cancelLoan, { loanId: pending })).rejects.toThrow(
      expectCode("CONFLICT"),
    );

    await lender.as.mutation(api.loans.markLoanReturned, { loanId: pending });
    for (const fn of [api.loans.approveLoan, api.loans.declineLoan, api.loans.markLoanReturned]) {
      await expect(lender.as.mutation(fn, { loanId: pending })).rejects.toThrow(expectCode("CONFLICT"));
    }

    const cancelled = await request(borrower.as, 5, 6);
    await borrower.as.mutation(api.loans.cancelLoan, { loanId: cancelled });
    await expect(lender.as.mutation(api.loans.approveLoan, { loanId: cancelled })).rejects.toThrow(
      expectCode("CONFLICT"),
    );

    const declined = await request(borrower.as, 8, 9);
    await lender.as.mutation(api.loans.declineLoan, { loanId: declined });
    await expect(borrower.as.mutation(api.loans.cancelLoan, { loanId: declined })).rejects.toThrow(
      expectCode("CONFLICT"),
    );
  });

  it("refuses to approve a request whose start date has passed", async () => {
    const loanId = await request(borrower.as, 1, 3);
    vi.setSystemTime(new Date(NOW.getTime() + 2 * 24 * 60 * 60 * 1000));
    await expect(lender.as.mutation(api.loans.approveLoan, { loanId })).rejects.toThrow(expectCode("CONFLICT"));
    await lender.as.mutation(api.loans.declineLoan, { loanId }); // still closable
  });
});

describe("approved loans never overlap", () => {
  it("rejects approving a request that overlaps an approved loan", async () => {
    const other = await signIn(t, "Cy");
    const first = await request(borrower.as, 1, 5);
    const second = await request(other.as, 5, 8); // shares day 5
    // Approve the second first, so the first one stays pending and must fail.
    await lender.as.mutation(api.loans.approveLoan, { loanId: second });
    expect(await loanStatus(first)).toBe("declined"); // auto-closed, see below
    await expect(lender.as.mutation(api.loans.approveLoan, { loanId: first })).rejects.toThrow(
      expectCode("CONFLICT"),
    );
  });

  it("auto-declines overlapping pending requests when one is approved, and only those", async () => {
    const cy = await signIn(t, "Cy");
    const di = await signIn(t, "Di");
    const winner = await request(borrower.as, 1, 3);
    const overlapping = await request(cy.as, 3, 4);
    const disjoint = await request(di.as, 4, 6);
    await lender.as.mutation(api.loans.approveLoan, { loanId: winner });
    const overlappingLoan = await t.run((ctx) => ctx.db.get("loans", overlapping));
    expect(overlappingLoan).toMatchObject({ status: "declined", closedReason: "dates_unavailable" });
    expect(await loanStatus(disjoint)).toBe("pending");
  });

  it("keeps the invariant under concurrent approval attempts", async () => {
    const cy = await signIn(t, "Cy");
    const a = await request(borrower.as, 1, 4);
    const b = await request(cy.as, 2, 6);
    const results = await Promise.allSettled([
      lender.as.mutation(api.loans.approveLoan, { loanId: a }),
      lender.as.mutation(api.loans.approveLoan, { loanId: b }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const approved = await t.run((ctx) =>
      ctx.db
        .query("loans")
        .withIndex("by_tool_status_end", (q) => q.eq("toolId", toolId).eq("status", "approved"))
        .collect(),
    );
    expect(approved).toHaveLength(1);
  });

  it("frees the dates once the loan is returned", async () => {
    const loanId = await request(borrower.as, 1, 3);
    await lender.as.mutation(api.loans.approveLoan, { loanId });
    await lender.as.mutation(api.loans.markLoanReturned, { loanId });
    const cy = await signIn(t, "Cy");
    const next = await request(cy.as, 2, 3);
    await lender.as.mutation(api.loans.approveLoan, { loanId: next });
    expect(await loanStatus(next)).toBe("approved");
  });
});

describe("listing removal and loan integrity", () => {
  it("hard-deletes a listing that never had a loan", async () => {
    expect(await lender.as.mutation(api.tools.deleteTool, { toolId })).toBe("deleted");
    expect(await t.run((ctx) => ctx.db.get("tools", toolId))).toBeNull();
  });

  it("blocks deletion while an approved loan is unreturned, including for admins", async () => {
    const loanId = await request(borrower.as, 1, 3);
    await lender.as.mutation(api.loans.approveLoan, { loanId });
    await expect(lender.as.mutation(api.tools.deleteTool, { toolId })).rejects.toThrow(expectCode("CONFLICT"));
    const admin = await signIn(t, "Ada");
    await makeAdmin(t, admin.userId);
    await expect(admin.as.mutation(api.admin.removeTool, { toolId })).rejects.toThrow(expectCode("CONFLICT"));
    expect((await t.run((ctx) => ctx.db.get("tools", toolId)))?.status).toBe("active");
  });

  it("archives a listing with history and keeps that history readable", async () => {
    const returned = await request(borrower.as, 1, 2);
    await lender.as.mutation(api.loans.approveLoan, { loanId: returned });
    await lender.as.mutation(api.loans.markLoanReturned, { loanId: returned });
    const cy = await signIn(t, "Cy");
    const pending = await request(cy.as, 5, 6);

    expect(await lender.as.mutation(api.tools.deleteTool, { toolId })).toBe("archived");

    const tool = await t.run((ctx) => ctx.db.get("tools", toolId));
    expect(tool).toMatchObject({ status: "removed", removalReason: "owner_deleted" });
    const pendingLoan = await t.run((ctx) => ctx.db.get("loans", pending));
    expect(pendingLoan).toMatchObject({ status: "declined", closedReason: "listing_removed" });

    const history = await borrower.as.query(api.loans.myRequests, {});
    expect(history[0]).toMatchObject({
      status: "returned",
      tool: { name: "Cordless drill", isRemoved: true },
    });
    expect(await lender.as.query(api.tools.myListings, {})).toEqual([]);
  });

  it("lets an admin remove a listing under the same rules, with an audit entry", async () => {
    const admin = await signIn(t, "Ada");
    await makeAdmin(t, admin.userId);
    await request(borrower.as, 1, 2);
    expect(await admin.as.mutation(api.admin.removeTool, { toolId })).toBe("archived");
    const tool = await t.run((ctx) => ctx.db.get("tools", toolId));
    expect(tool).toMatchObject({ status: "removed", removalReason: "admin_removed", removedBy: admin.userId });
    const audit = await admin.as.query(api.admin.recentAuditEvents, {});
    expect(audit[0]).toMatchObject({ action: "tool.removed_by_admin", detail: "archived" });
  });
});

describe("explore", () => {
  it("summarizes availability and the viewer's own state without exposing owner ids", async () => {
    const loanId = await request(borrower.as, 0, 2);
    await lender.as.mutation(api.loans.approveLoan, { loanId });
    const page = await borrower.as.query(api.tools.explore, {
      paginationOpts: { numItems: 10, cursor: null },
      today: TODAY,
    });
    expect(page.page[0]).toMatchObject({
      name: "Cordless drill",
      owner: { displayName: "Lena", isTrustedLender: false },
      isOwnTool: false,
      onLoanToday: true,
      bookedRanges: [{ startDate: day(0), endDate: day(2) }],
    });
    expect(page.page[0]).not.toHaveProperty("ownerId");
    expect(page.page[0].owner).not.toHaveProperty("id");
  });

  it("filters by category", async () => {
    await lender.as.mutation(api.tools.createTool, {
      name: "Camping stove",
      category: "camping",
      condition: "fair",
      description: "Two-burner gas stove, gas not included.",
    });
    const camping = await borrower.as.query(api.tools.explore, {
      paginationOpts: { numItems: 10, cursor: null },
      category: "camping",
      today: TODAY,
    });
    expect(camping.page.map((tool) => tool.name)).toEqual(["Camping stove"]);
  });
});
