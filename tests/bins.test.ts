/**
 * Bin day from the household's schedule, the evening-before reminder, and the
 * morning brief's hours, all in Pacific/Auckland.
 */
import { describe, expect, it } from "vitest";
import {
  binNotice,
  binsOn,
  binsText,
  daysBetween,
  nextCollection,
  nextTwoOn,
  weekdayOf,
  type BinSchedule,
} from "@/shared/bins";
import { inBriefHours, previewLook, PREVIEW_MS } from "@/shared/dashboard-time";
import { DEFAULT_SETTINGS, settingsPatchSchema } from "@/shared/settings";

// Tuesday collections: rubbish and food scraps weekly, recycling fortnightly from Tue 15 Dec 2026,
// garden fortnightly on the other week.
const TUE: BinSchedule = {
  weekday: 2,
  bins: {
    rubbish: { every: 1, from: "2026-12-15" },
    food: { every: 1, from: "2026-12-15" },
    recycling: { every: 2, from: "2026-12-15" },
    garden: { every: 2, from: "2026-12-22" },
  },
};
const m = (h: number, min = 0) => h * 60 + min;

describe("bin day", () => {
  it("knows the weekday of a date", () => {
    expect(weekdayOf("2026-12-14")).toBe(1);
    expect(weekdayOf("2026-12-15")).toBe(2);
    expect(daysBetween("2026-12-15", "2027-01-12")).toBe(28);
  });

  it("alternates fortnightly bins and keeps weekly ones every week", () => {
    expect(binsOn("2026-12-15", TUE)).toEqual(["rubbish", "recycling", "food"]);
    expect(binsOn("2026-12-22", TUE)).toEqual(["rubbish", "food", "garden"]);
    expect(binsOn("2026-12-29", TUE)).toEqual(["rubbish", "recycling", "food"]);
    // Across the new year, and counting back before the start date.
    expect(binsOn("2027-01-05", TUE)).toEqual(["rubbish", "food", "garden"]);
    expect(binsOn("2026-12-01", TUE)).toEqual(["rubbish", "recycling", "food"]);
  });

  it("has nothing on other days, or with no schedule", () => {
    expect(binsOn("2026-12-16", TUE)).toEqual([]);
    expect(binsOn("2026-12-15", null)).toEqual([]);
    expect(binsOn("2026-12-15", { weekday: 2, bins: {} })).toEqual([]);
  });

  it("finds the next collection", () => {
    expect(nextCollection("2026-12-16", TUE)).toEqual({ day: "2026-12-22", kinds: ["rubbish", "food", "garden"] });
    expect(nextCollection("2026-12-15", TUE)?.day).toBe("2026-12-15");
    expect(nextCollection("2026-12-15", null)).toBeNull();
  });

  it("reminds from 4 pm the evening before, and until 9 am on the day", () => {
    expect(binNotice("2026-12-14", m(15, 59), TUE)).toBeNull();
    expect(binNotice("2026-12-14", m(16), TUE)).toEqual({ when: "tonight", day: "2026-12-15", kinds: ["rubbish", "recycling", "food"] });
    expect(binNotice("2026-12-14", m(23, 30), TUE)?.when).toBe("tonight");
    expect(binNotice("2026-12-15", m(6, 30), TUE)).toEqual({ when: "today", day: "2026-12-15", kinds: ["rubbish", "recycling", "food"] });
    expect(binNotice("2026-12-15", m(9), TUE)).toBeNull();
    expect(binNotice("2026-12-16", m(17), TUE)).toBeNull();
    expect(binNotice("2026-12-14", m(17), null)).toBeNull();
  });

  it("says which bins in words", () => {
    expect(binsText(["rubbish"])).toBe("Rubbish");
    expect(binsText(["rubbish", "recycling"])).toBe("Rubbish and recycling");
    expect(binsText(["rubbish", "recycling", "food"])).toBe("Rubbish, recycling and food scraps");
  });

  it("offers the next two collection days for choosing a fortnightly bin's week", () => {
    expect(nextTwoOn("2026-12-14", 2)).toEqual(["2026-12-15", "2026-12-22"]);
    expect(nextTwoOn("2026-12-15", 2)).toEqual(["2026-12-15", "2026-12-22"]);
    expect(nextTwoOn("2026-12-16", 2)).toEqual(["2026-12-22", "2026-12-29"]);
  });

  it("validates the schedule setting, which is off by default", () => {
    expect(DEFAULT_SETTINGS["bins.schedule"]).toBeNull();
    expect(settingsPatchSchema.safeParse({ "bins.schedule": TUE }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ "bins.schedule": null }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ "bins.schedule": { weekday: 7, bins: {} } }).success).toBe(false);
    expect(
      settingsPatchSchema.safeParse({ "bins.schedule": { weekday: 2, bins: { rubbish: { every: 3, from: "2026-12-15" } } } }).success,
    ).toBe(false);
    expect(
      settingsPatchSchema.safeParse({ "bins.schedule": { weekday: 2, bins: { compost: { every: 1, from: "2026-12-15" } } } }).success,
    ).toBe(false);
  });
});

describe("morning brief", () => {
  const at = (iso: string) => Date.parse(iso);
  it("runs from 6 to 9 am in Auckland, summer and winter", () => {
    expect(inBriefHours(at("2026-12-14T05:59+13:00"))).toBe(false);
    expect(inBriefHours(at("2026-12-14T06:00+13:00"))).toBe(true);
    expect(inBriefHours(at("2026-12-14T08:59+13:00"))).toBe(true);
    expect(inBriefHours(at("2026-12-14T09:00+13:00"))).toBe(false);
    expect(inBriefHours(at("2027-06-14T07:30+12:00"))).toBe(true);
    expect(inBriefHours(at("2027-06-14T09:30+12:00"))).toBe(false);
  });

  it("is on by default and can be previewed from Settings", () => {
    expect(DEFAULT_SETTINGS["brief.enabled"]).toBe(true);
    const now = at("2026-12-14T13:00+13:00");
    expect(previewLook(now, { look: "morning", until: now + PREVIEW_MS })).toBe("morning");
    expect(settingsPatchSchema.safeParse({ "dashboard.preview": { look: "morning", until: now + PREVIEW_MS } }).success).toBe(true);
  });
});
