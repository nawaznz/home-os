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
  pruneLater,
  usualCollectionDays,
  weekdayOf,
  type BinSchedule,
} from "@/shared/bins";
import { easterSunday, nzHoliday } from "@/shared/nz-holidays";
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
    expect(nextCollection("2026-12-16", TUE)).toEqual({ day: "2026-12-22", kinds: ["rubbish", "food", "garden"], moved: false });
    expect(nextCollection("2026-12-15", TUE)?.day).toBe("2026-12-15");
    expect(nextCollection("2026-12-15", null)).toBeNull();
  });

  it("reminds from 4 pm the evening before, and until 9 am on the day", () => {
    expect(binNotice("2026-12-14", m(15, 59), TUE)).toBeNull();
    expect(binNotice("2026-12-14", m(16), TUE)).toEqual({ when: "tonight", day: "2026-12-15", kinds: ["rubbish", "recycling", "food"], moved: false });
    expect(binNotice("2026-12-14", m(23, 30), TUE)?.when).toBe("tonight");
    expect(binNotice("2026-12-15", m(6, 30), TUE)).toEqual({ when: "today", day: "2026-12-15", kinds: ["rubbish", "recycling", "food"], moved: false });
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

describe("public holiday weeks", () => {
  // Friday collections: rubbish and food weekly, recycling fortnightly from Fri 18 Dec 2026.
  const FRI: BinSchedule = {
    weekday: 5,
    bins: {
      rubbish: { every: 1, from: "2026-12-18" },
      food: { every: 1, from: "2026-12-18" },
      recycling: { every: 2, from: "2026-12-18" },
    },
  };
  // Christmas Day and New Year's Day 2027 are both Fridays.
  const LATER = ["2026-12-25", "2027-01-01"];

  it("moves a week's bins to the next day and keeps the fortnightly rhythm", () => {
    expect(binsOn("2026-12-25", FRI, LATER)).toEqual([]);
    expect(binsOn("2026-12-26", FRI, LATER)).toEqual(["rubbish", "food"]);
    expect(binsOn("2027-01-01", FRI, LATER)).toEqual([]);
    expect(binsOn("2027-01-02", FRI, LATER)).toEqual(["rubbish", "recycling", "food"]);
    // Other weeks are untouched.
    expect(binsOn("2026-12-18", FRI, LATER)).toEqual(["rubbish", "recycling", "food"]);
    expect(binsOn("2027-01-08", FRI, LATER)).toEqual(["rubbish", "food"]);
    expect(binsOn("2027-01-09", FRI, LATER)).toEqual([]);
  });

  it("reports the moved day as the next collection", () => {
    expect(nextCollection("2026-12-19", FRI, LATER)).toEqual({ day: "2026-12-26", kinds: ["rubbish", "food"], moved: true });
    expect(nextCollection("2026-12-14", FRI, LATER)).toEqual({
      day: "2026-12-18",
      kinds: ["rubbish", "recycling", "food"],
      moved: false,
    });
  });

  it("says not on the usual night, and reminds on the evening before the moved day", () => {
    // Thursday 24 Dec at 5 pm: not tonight; the card says a day later.
    expect(binNotice("2026-12-24", m(17), FRI, LATER)).toEqual({
      when: "later",
      day: "2026-12-26",
      kinds: ["rubbish", "food"],
      moved: true,
    });
    // Christmas Day at 5 pm: out tonight for Saturday.
    expect(binNotice("2026-12-25", m(17), FRI, LATER)).toMatchObject({ when: "tonight", day: "2026-12-26", moved: true });
    // Saturday 7 am: collected today.
    expect(binNotice("2026-12-26", m(7), FRI, LATER)).toMatchObject({ when: "today", day: "2026-12-26", moved: true });
    // From the Sunday before, the week's change shows.
    expect(binNotice("2026-12-20", m(12), FRI, LATER)).toMatchObject({ when: "later", day: "2026-12-26" });
    // The Saturday before is still last week: nothing yet.
    expect(binNotice("2026-12-19", m(12), FRI, LATER)).toBeNull();
    // Without the move, Thursday evening is the usual reminder.
    expect(binNotice("2026-12-24", m(17), FRI)).toEqual({ when: "tonight", day: "2026-12-25", kinds: ["rubbish", "food"], moved: false });
  });

  it("lists upcoming usual collection days and drops past moves", () => {
    expect(usualCollectionDays("2026-12-14", FRI, 4)).toEqual(["2026-12-18", "2026-12-25", "2027-01-01", "2027-01-08"]);
    expect(usualCollectionDays("2026-12-14", null)).toEqual([]);
    expect(pruneLater(["2027-01-01", "2026-12-01", "2026-12-25", "2026-12-25"], "2026-12-14")).toEqual(["2026-12-25", "2027-01-01"]);
  });

  it("labels New Zealand public holidays", () => {
    expect(nzHoliday("2026-12-25")).toBe("Christmas Day");
    expect(nzHoliday("2027-01-01")).toBe("New Year's Day");
    expect(easterSunday(2027)).toBe("2027-03-28");
    expect(nzHoliday("2027-03-26")).toBe("Good Friday");
    expect(nzHoliday("2027-02-01")).toBe("Auckland Anniversary");
    expect(nzHoliday("2027-06-07")).toBe("King's Birthday");
    expect(nzHoliday("2027-10-25")).toBe("Labour Day");
    expect(nzHoliday("2026-12-18")).toBeNull();
  });

  it("validates the moved dates setting", () => {
    expect(DEFAULT_SETTINGS["bins.later"]).toEqual([]);
    expect(settingsPatchSchema.safeParse({ "bins.later": LATER }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ "bins.later": ["25 Dec"] }).success).toBe(false);
  });
});
