import { ConvexError } from "convex/values";
import { daysBetween, loanLengthDays, utcDay, type IsoDate } from "@/convex/domain/dates";

/** Today's UTC calendar day: the reference day for every loan date rule. */
export function todayUtc(): IsoDate {
  return utcDay(Date.now());
}

const dayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const dayYearFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** Formats a loan date as written (UTC), never shifting it into local time. */
export function formatDay(date: IsoDate, withYear = false): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return (withYear ? dayYearFormat : dayFormat).format(parsed);
}

export function formatRange(range: { startDate: IsoDate; endDate: IsoDate }): string {
  const days = loanLengthDays(range);
  const sameYear = range.startDate.slice(0, 4) === range.endDate.slice(0, 4);
  const dates =
    range.startDate === range.endDate
      ? formatDay(range.startDate)
      : `${formatDay(range.startDate, !sameYear)} – ${formatDay(range.endDate, !sameYear)}`;
  return `${dates} · ${days} ${days === 1 ? "day" : "days"}`;
}

export function daysOverdue(endDate: IsoDate, today: IsoDate): number {
  return daysBetween(endDate, today);
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** "2 days ago", "yesterday", "just now". */
export function timeAgo(epochMs: number, now = Date.now()): string {
  const diff = epochMs - now;
  for (const [unit, size] of UNITS) {
    if (Math.abs(diff) >= size) return relative.format(Math.round(diff / size), unit);
  }
  return "just now";
}

const timestampFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
export function formatTimestamp(epochMs: number): string {
  return timestampFormat.format(new Date(epochMs));
}

/** User-facing message for a failed Convex call. Never shows internals. */
export function errorMessage(error: unknown): string {
  if (error instanceof ConvexError) {
    const data = error.data as { message?: unknown } | undefined;
    if (data && typeof data.message === "string") return data.message;
  }
  return "Something went wrong. Please try again.";
}
