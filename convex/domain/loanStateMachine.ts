import type { IsoDate } from "./dates";

/**
 * Persisted loan statuses. "Overdue" is deliberately not stored: it is
 * derived from an approved loan whose end date has passed, so it can never
 * drift out of sync with the clock.
 */
export const LOAN_STATUSES = [
  "pending",
  "approved",
  "declined",
  "cancelled",
  "returned",
] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

/** The only legal transitions. Everything else is rejected by the backend. */
export const LOAN_TRANSITIONS: Readonly<Record<LoanStatus, readonly LoanStatus[]>> = {
  pending: ["approved", "declined", "cancelled"],
  approved: ["returned"],
  declined: [],
  cancelled: [],
  returned: [],
};

export type LoanParticipantRole = "lender" | "borrower";
export type LoanAction = "approve" | "decline" | "cancel" | "markReturned";

/** Who may perform each action, and on which status. */
export const LOAN_ACTIONS: Readonly<
  Record<
    LoanAction,
    { from: LoanStatus; to: LoanStatus; actor: LoanParticipantRole; verb: string; invalidMessage: string }
  >
> = {
  approve: {
    from: "pending",
    to: "approved",
    actor: "lender",
    verb: "approve",
    invalidMessage: "Only pending requests can be approved.",
  },
  decline: {
    from: "pending",
    to: "declined",
    actor: "lender",
    verb: "decline",
    invalidMessage: "Only pending requests can be declined.",
  },
  cancel: {
    from: "pending",
    to: "cancelled",
    actor: "borrower",
    verb: "cancel",
    invalidMessage: "Only pending requests can be cancelled.",
  },
  markReturned: {
    from: "approved",
    to: "returned",
    actor: "lender",
    verb: "mark as returned",
    invalidMessage: "Only approved loans can be marked as returned.",
  },
};

export function canTransition(from: LoanStatus, to: LoanStatus): boolean {
  return LOAN_TRANSITIONS[from].includes(to);
}

export function isTerminal(status: LoanStatus): boolean {
  return LOAN_TRANSITIONS[status].length === 0;
}

/** Why a loan was closed without either participant explicitly acting. */
export const LOAN_CLOSED_REASONS = ["listing_removed", "dates_unavailable"] as const;
export type LoanClosedReason = (typeof LOAN_CLOSED_REASONS)[number];

export type LoanDisplayState = LoanStatus | "overdue";

export function isOverdue(loan: { status: LoanStatus; endDate: IsoDate }, today: IsoDate): boolean {
  return loan.status === "approved" && loan.endDate < today;
}

export function displayState(
  loan: { status: LoanStatus; endDate: IsoDate },
  today: IsoDate,
): LoanDisplayState {
  return isOverdue(loan, today) ? "overdue" : loan.status;
}
