import type { LoanClosedReason, LoanParticipantRole } from "./loanStateMachine";

/** Business events published to n8n through the outbox. */
export const LOAN_EVENT_TYPES = [
  "loan.requested",
  "loan.approved",
  "loan.declined",
  "loan.cancelled",
  "loan.returned",
] as const;
export type LoanEventType = (typeof LOAN_EVENT_TYPES)[number];

/** Who is notified for each event. */
export const EVENT_RECIPIENT: Readonly<Record<LoanEventType, LoanParticipantRole>> = {
  "loan.requested": "lender",
  "loan.approved": "borrower",
  "loan.declined": "borrower",
  "loan.cancelled": "lender",
  "loan.returned": "borrower",
};

export const ACTIVITY_KINDS = [
  "notification_sent",
  "notification_failed",
  "reminder_sent",
  "reminder_failed",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
export type ActivitySubject = LoanEventType | "overdue_reminder";

const NOTIFICATION_NAMES: Readonly<Record<LoanEventType, string>> = {
  "loan.requested": "Borrow request notification",
  "loan.approved": "Approval notification",
  "loan.declined": "Decline notification",
  "loan.cancelled": "Cancellation notification",
  "loan.returned": "Return confirmation",
};

/**
 * Human-readable label for an activity entry. Labels are derived from enum
 * values only, so no integration payload or error text can reach the UI.
 */
export function describeActivity(kind: ActivityKind, subject: ActivitySubject): string {
  if (subject === "overdue_reminder") {
    return kind === "reminder_failed" ? "Overdue reminder could not be delivered" : "Overdue reminder sent";
  }
  const name = NOTIFICATION_NAMES[subject];
  const recipient = EVENT_RECIPIENT[subject];
  return kind === "notification_failed"
    ? `${name} to the ${recipient} failed to deliver`
    : `${name} sent to the ${recipient}`;
}

export function closedReasonLabel(reason: LoanClosedReason): string {
  return reason === "listing_removed"
    ? "The listing was removed"
    : "Those dates were booked by another request";
}

/** Reminder policy for Workflow B. */
export const REMINDER_POLICY = {
  /** At most one successful reminder per overdue loan per UTC day. */
  maxAttemptsPerLoanPerDay: 3,
  /** A claimed reminder with no reported outcome becomes claimable again. */
  claimLeaseMs: 15 * 60_000,
  maxBatchSize: 50,
} as const;

export function reminderKey(loanId: string, reminderDate: string): string {
  return `overdue:${loanId}:${reminderDate}`;
}
