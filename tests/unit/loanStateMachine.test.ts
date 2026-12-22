import { describe, expect, it } from "vitest";
import {
  canTransition,
  displayState,
  isTerminal,
  LOAN_ACTIONS,
  LOAN_STATUSES,
  type LoanStatus,
} from "../../convex/domain/loanStateMachine";

const ALLOWED: ReadonlyArray<[LoanStatus, LoanStatus]> = [
  ["pending", "approved"],
  ["pending", "declined"],
  ["pending", "cancelled"],
  ["approved", "returned"],
];

describe("loan state machine", () => {
  it("allows exactly the four documented transitions", () => {
    for (const from of LOAN_STATUSES) {
      for (const to of LOAN_STATUSES) {
        const expected = ALLOWED.some(([f, t]) => f === from && t === to);
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(expected);
      }
    }
  });

  it("treats declined, cancelled and returned as terminal", () => {
    expect(LOAN_STATUSES.filter(isTerminal)).toEqual(["declined", "cancelled", "returned"]);
  });

  it("assigns lender-only and borrower-only actions", () => {
    expect(LOAN_ACTIONS.approve.actor).toBe("lender");
    expect(LOAN_ACTIONS.decline.actor).toBe("lender");
    expect(LOAN_ACTIONS.markReturned.actor).toBe("lender");
    expect(LOAN_ACTIONS.cancel.actor).toBe("borrower");
    for (const rule of Object.values(LOAN_ACTIONS)) {
      expect(canTransition(rule.from, rule.to)).toBe(true);
    }
  });

  it("derives overdue only for approved loans past their end date", () => {
    const today = "2026-03-10";
    expect(displayState({ status: "approved", endDate: "2026-03-09" }, today)).toBe("overdue");
    expect(displayState({ status: "approved", endDate: "2026-03-10" }, today)).toBe("approved");
    expect(displayState({ status: "returned", endDate: "2026-03-01" }, today)).toBe("returned");
    expect(displayState({ status: "pending", endDate: "2026-03-01" }, today)).toBe("pending");
  });
});
