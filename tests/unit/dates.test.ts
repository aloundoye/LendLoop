import { describe, expect, it } from "vitest";
import {
  addDays,
  checkRequestedRange,
  daysBetween,
  dueAtMs,
  isIsoDate,
  loanLengthDays,
  MAX_ADVANCE_DAYS,
  MAX_LOAN_DAYS,
  rangesOverlap,
  utcDay,
} from "../../convex/domain/dates";

describe("ISO calendar dates", () => {
  it("accepts real dates and rejects malformed or impossible ones", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("2026-1-01")).toBe(false);
    expect(isIsoDate("2026-01-01T00:00:00Z")).toBe(false);
    expect(isIsoDate("")).toBe(false);
  });

  it("derives the UTC day regardless of the host time zone", () => {
    expect(utcDay(Date.parse("2026-03-10T23:59:59.999Z"))).toBe("2026-03-10");
    expect(utcDay(Date.parse("2026-03-11T00:00:00.000Z"))).toBe("2026-03-11");
  });

  it("does day arithmetic across month and year boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-03-01", "2026-03-10")).toBe(9);
    expect(loanLengthDays({ startDate: "2026-03-01", endDate: "2026-03-01" })).toBe(1);
  });

  it("makes a loan due at 00:00 UTC on the day after its end date", () => {
    expect(new Date(dueAtMs("2026-03-10")).toISOString()).toBe("2026-03-11T00:00:00.000Z");
  });
});

describe("range overlap (inclusive boundaries)", () => {
  const a = { startDate: "2026-03-10", endDate: "2026-03-12" };
  it.each([
    [{ startDate: "2026-03-12", endDate: "2026-03-14" }, true], // shares the boundary day
    [{ startDate: "2026-03-08", endDate: "2026-03-10" }, true],
    [{ startDate: "2026-03-11", endDate: "2026-03-11" }, true], // contained
    [{ startDate: "2026-03-01", endDate: "2026-03-31" }, true], // contains
    [{ startDate: "2026-03-13", endDate: "2026-03-14" }, false], // next day
    [{ startDate: "2026-03-01", endDate: "2026-03-09" }, false],
  ])("%o overlaps: %s", (b, expected) => {
    expect(rangesOverlap(a, b)).toBe(expected);
    expect(rangesOverlap(b, a)).toBe(expected);
  });
});

describe("requested range rules", () => {
  const today = "2026-03-10";
  it("accepts a same-day loan starting today", () => {
    expect(checkRequestedRange({ startDate: today, endDate: today }, today)).toEqual({ ok: true });
  });
  it("rejects an end date before the start date", () => {
    const result = checkRequestedRange({ startDate: "2026-03-12", endDate: "2026-03-11" }, today);
    expect(result).toMatchObject({ ok: false, reason: "end_before_start" });
  });
  it("rejects requests that start in the past", () => {
    const result = checkRequestedRange({ startDate: "2026-03-09", endDate: "2026-03-12" }, today);
    expect(result).toMatchObject({ ok: false, reason: "starts_in_past" });
  });
  it("enforces the maximum loan length", () => {
    const ok = checkRequestedRange({ startDate: today, endDate: addDays(today, MAX_LOAN_DAYS - 1) }, today);
    const tooLong = checkRequestedRange({ startDate: today, endDate: addDays(today, MAX_LOAN_DAYS) }, today);
    expect(ok.ok).toBe(true);
    expect(tooLong).toMatchObject({ ok: false, reason: "too_long" });
  });
  it("enforces the booking horizon", () => {
    const start = addDays(today, MAX_ADVANCE_DAYS + 1);
    expect(checkRequestedRange({ startDate: start, endDate: start }, today)).toMatchObject({
      ok: false,
      reason: "too_far_ahead",
    });
  });
  it("rejects invalid calendar dates", () => {
    expect(checkRequestedRange({ startDate: "2026-02-30", endDate: "2026-03-01" }, today)).toMatchObject({
      ok: false,
      reason: "invalid_date",
    });
  });
});
