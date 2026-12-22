/**
 * Loan date semantics (see docs/architecture.md, "Dates and time zones").
 *
 * - Loan dates are calendar days written as ISO `YYYY-MM-DD` strings and are
 *   interpreted in UTC. A loan for 2026-03-01..2026-03-03 covers three whole
 *   UTC days; both boundaries are inclusive.
 * - A loan is due at the end of its end date: it becomes overdue at 00:00 UTC
 *   on the following day.
 * - Two ranges overlap when they share at least one day. Handing a tool over
 *   on the day another loan ends therefore counts as an overlap. That's the
 *   conservative choice: a tool cannot be with two borrowers on the same day.
 * - Timestamps (createdAt, decidedAt, ...) are epoch milliseconds (UTC).
 *
 * ISO dates compare correctly as strings, which is what the Convex indexes
 * rely on for range queries over `endDate`.
 */

export type IsoDate = string;

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Longest loan a borrower can request, in days (inclusive range). */
export const MAX_LOAN_DAYS = 30;
/** How far ahead a request may start, in days from today (UTC). */
export const MAX_ADVANCE_DAYS = 180;

export function isIsoDate(value: string): value is IsoDate {
  if (!ISO_DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  // Rejects impossible dates such as 2026-02-30, which Date silently rolls over.
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

/** The current UTC calendar day for an epoch-millisecond timestamp. */
export function utcDay(epochMs: number): IsoDate {
  return new Date(epochMs).toISOString().slice(0, 10);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return utcDay(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) /
      DAY_MS,
  );
}

/** Number of days a loan covers, counting both boundary days. */
export function loanLengthDays(range: DateRange): number {
  return daysBetween(range.startDate, range.endDate) + 1;
}

export type DateRange = { startDate: IsoDate; endDate: IsoDate };

/** Inclusive overlap: ranges that share at least one calendar day. */
export function rangesOverlap(a: DateRange, b: DateRange): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

/** Epoch ms at which a loan ending on `endDate` becomes overdue. */
export function dueAtMs(endDate: IsoDate): number {
  return Date.parse(`${addDays(endDate, 1)}T00:00:00.000Z`);
}

export type RangeCheck =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "invalid_date"
        | "end_before_start"
        | "starts_in_past"
        | "too_long"
        | "too_far_ahead";
      message: string;
    };

/** Validates a requested borrowing range against the business rules. */
export function checkRequestedRange(range: DateRange, today: IsoDate): RangeCheck {
  if (!isIsoDate(range.startDate) || !isIsoDate(range.endDate)) {
    return { ok: false, reason: "invalid_date", message: "Dates must be valid calendar dates." };
  }
  if (range.startDate > range.endDate) {
    return {
      ok: false,
      reason: "end_before_start",
      message: "The start date must be on or before the end date.",
    };
  }
  if (range.startDate < today) {
    return { ok: false, reason: "starts_in_past", message: "Requests can't start in the past." };
  }
  if (loanLengthDays(range) > MAX_LOAN_DAYS) {
    return {
      ok: false,
      reason: "too_long",
      message: `Loans can be at most ${MAX_LOAN_DAYS} days long.`,
    };
  }
  if (daysBetween(today, range.startDate) > MAX_ADVANCE_DAYS) {
    return {
      ok: false,
      reason: "too_far_ahead",
      message: `Requests can start at most ${MAX_ADVANCE_DAYS} days from today.`,
    };
  }
  return { ok: true };
}
