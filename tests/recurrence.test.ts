import { describe, expect, it } from "vitest";
import { nextDueDate, occurrence } from "@/shared/recurrence";
import { addMonthsToDate, homeDate, homeInstant } from "@/shared/time";

describe("next due date", () => {
  it("daily: completed on the day moves to tomorrow", () => {
    expect(nextDueDate("2026-12-01", "daily", "2026-12-14", "2026-12-14")).toBe("2026-12-15");
  });

  it("daily: completed three days late moves to tomorrow, not into the past", () => {
    expect(nextDueDate("2026-12-01", "daily", "2026-12-11", "2026-12-14")).toBe("2026-12-15");
  });

  it("weekly: completed early moves one week on", () => {
    expect(nextDueDate("2026-12-07", "weekly", "2026-12-14", "2026-12-13")).toBe("2026-12-21");
  });

  it("weekly: completed late keeps the weekday", () => {
    // Due Monday the 14th, done Wednesday the 16th: next Monday.
    expect(nextDueDate("2026-12-07", "weekly", "2026-12-14", "2026-12-16")).toBe("2026-12-21");
  });

  it("monthly: the 31st stays the 31st where the month has one", () => {
    expect(nextDueDate("2027-01-31", "monthly", "2027-01-31", "2027-01-31")).toBe("2027-02-28");
    expect(nextDueDate("2027-01-31", "monthly", "2027-02-28", "2027-02-28")).toBe("2027-03-31");
  });

  it("monthly: across a leap year", () => {
    expect(occurrence("2028-01-31", "monthly", 1)).toBe("2028-02-29");
    expect(addMonthsToDate("2026-12-15", 2)).toBe("2027-02-15");
  });
});

describe("household time", () => {
  it("dates follow Auckland, not the server", () => {
    expect(homeDate(Date.parse("2026-12-13T11:30:00Z"))).toBe("2026-12-14");
  });

  it("local times convert across daylight saving", () => {
    // NZ daylight time (+13) in December, standard time (+12) in June.
    expect(homeInstant("2026-12-18", "14:00").toISOString()).toBe("2026-12-18T01:00:00.000Z");
    expect(homeInstant("2027-06-18", "14:00").toISOString()).toBe("2027-06-18T02:00:00.000Z");
  });
});
