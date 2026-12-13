import { describe, expect, it } from "vitest";
import fixture from "./fixtures/moonsighting-auckland-2026.json";
import { lookAt, dueAzan, azanKeyFor, AZAN_WINDOW_MS } from "@/shared/dashboard-time";
import { eidAlAdha, eidAlFitr, hijriFor, hijriText, ramadanInfo } from "@/shared/hijri";
import { clockText, countdownText, homeMinutes, isFriday, nextPrayer, prayerRows, prayerTimesFor } from "@/shared/prayer";
import { DEFAULT_SETTINGS, TIMES, type SettingValues } from "@/shared/settings";
import { homeInstant } from "@/shared/time";

/** Central Auckland: a generic location, not anyone's home. */
const AUCKLAND = { lat: fixture.location.lat, lon: fixture.location.lon, label: "Auckland" };
const S: SettingValues = { ...DEFAULT_SETTINGS, location: AUCKLAND };
const with_ = (patch: Partial<SettingValues>): SettingValues => ({ ...S, ...patch });
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const at = (day: string, hhmm: string) => homeInstant(day, hhmm).getTime();

describe("prayer times (Moonsighting Committee, Hanafi Asr)", () => {
  const days = Object.entries(fixture.days) as [string, Record<string, string>][];

  it("matches the published Moonsighting Committee times for Auckland within one minute, every day of 2026", () => {
    expect(days.length).toBe(365);
    const misses: string[] = [];
    for (const [day, ref] of days) {
      const ours = prayerTimesFor(day, AUCKLAND, S);
      for (const t of TIMES) {
        const diff = Math.abs(homeMinutes(ours[t]) - toMin(ref[t]));
        if (diff > 1) misses.push(`${day} ${t}: ours ${clockText(ours[t])}, published ${ref[t]}`);
      }
    }
    expect(misses).toEqual([]);
  });

  it.each(["2026-01-15", "2026-03-20", "2026-06-21", "2026-09-23", "2026-12-13"])(
    "matches on %s (spot check across the seasons and both daylight-saving changes)",
    (day) => {
      const ref = fixture.days[day as keyof typeof fixture.days] as Record<string, string>;
      const ours = prayerTimesFor(day, AUCKLAND, S);
      for (const t of TIMES) expect(Math.abs(homeMinutes(ours[t]) - toMin(ref[t]))).toBeLessThanOrEqual(1);
    },
  );

  it("Shafi'i Asr is earlier than Hanafi", () => {
    const h = prayerTimesFor("2026-12-13", AUCKLAND, S);
    const sh = prayerTimesFor("2026-12-13", AUCKLAND, with_({ "prayer.asr": "shafi" }));
    expect(sh.asr.getTime()).toBeLessThan(h.asr.getTime());
    expect(sh.dhuhr.getTime()).toBe(h.dhuhr.getTime());
  });

  it("another method gives different Fajr and Isha", () => {
    const mwl = prayerTimesFor("2026-12-13", AUCKLAND, with_({ "prayer.method": "MuslimWorldLeague" }));
    const mc = prayerTimesFor("2026-12-13", AUCKLAND, S);
    expect(mwl.fajr.getTime()).not.toBe(mc.fajr.getTime());
  });

  it("per-prayer offsets move only that time, by that many minutes", () => {
    const base = prayerTimesFor("2026-12-13", AUCKLAND, S);
    const moved = prayerTimesFor("2026-12-13", AUCKLAND, with_({ "prayer.offset.maghrib": 3, "prayer.offset.fajr": -5 }));
    expect(moved.maghrib.getTime() - base.maghrib.getTime()).toBe(3 * 60_000);
    expect(moved.fajr.getTime() - base.fajr.getTime()).toBe(-5 * 60_000);
    expect(moved.isha.getTime()).toBe(base.isha.getTime());
  });
});

describe("prayer rows and the next prayer", () => {
  it("lists Fajr, Sunrise, Dhuhr, Asr, Maghrib, Isha; sunrise has no azan", () => {
    const rows = prayerRows("2026-12-14", AUCKLAND, S);
    expect(rows.map((r) => r.label)).toEqual(["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"]);
    expect(rows[1].azan).toBeNull();
    expect(rows[0].azan).toBe(false); // Fajr azan is off by default
    expect(rows[2].azan).toBe(true);
  });

  it("calls Dhuhr Jumu'ah on Fridays only", () => {
    expect(isFriday("2026-12-18")).toBe(true);
    expect(prayerRows("2026-12-18", AUCKLAND, S)[2].label).toBe("Jumu'ah");
    expect(prayerRows("2026-12-17", AUCKLAND, S)[2].label).toBe("Dhuhr");
  });

  it("skips sunrise and moves to tomorrow's Fajr after Isha", () => {
    const today = prayerTimesFor("2026-12-13", AUCKLAND, S);
    const afterFajr = nextPrayer(today.fajr.getTime() + 60_000, AUCKLAND, S);
    expect(afterFajr.row.key).toBe("dhuhr");
    const late = nextPrayer(today.isha.getTime() + 60_000, AUCKLAND, S);
    expect(late).toMatchObject({ day: "2026-12-14", row: { key: "fajr" } });
    const justAfterMidnight = nextPrayer(at("2026-12-14", "00:05"), AUCKLAND, S);
    expect(justAfterMidnight).toMatchObject({ day: "2026-12-14", row: { key: "fajr" } });
  });

  it("writes countdowns and times plainly", () => {
    expect(countdownText(30_000)).toBe("in under a minute");
    expect(countdownText(12 * 60_000 + 5_000)).toBe("in 12 min");
    expect(countdownText(85 * 60_000)).toBe("in 1h 25m");
    expect(countdownText(120 * 60_000)).toBe("in 2h");
    expect(clockText(at("2026-12-13", "04:42"))).toBe("4:42 am");
    expect(clockText(at("2026-12-13", "20:41"))).toBe("8:41 pm");
  });
});

describe("Hijri dates, Ramadan and Eid", () => {
  it("gives the Umm al-Qura date, and the nudge moves it a day", () => {
    expect(hijriText(hijriFor("2027-02-08", 0))).toBe("1 Ramadan 1448");
    expect(hijriFor("2027-02-08", -1).day).toBe(30);
    expect(hijriText(hijriFor("2027-02-07", 1))).toBe("1 Ramadan 1448");
  });

  it("turns Ramadan on automatically, with the day of the fast and the expected Eid", () => {
    expect(ramadanInfo("2027-02-07", S).active).toBe(false);
    expect(ramadanInfo("2027-02-08", S)).toMatchObject({ active: true, dayNumber: 1, eid: "2027-03-09" });
    expect(ramadanInfo("2027-03-09", S).active).toBe(false);
  });

  it("follows the Ramadan setting: on shows it any time, off hides it in Ramadan", () => {
    expect(ramadanInfo("2026-12-13", with_({ "ramadan.mode": "on" })).active).toBe(true);
    expect(ramadanInfo("2027-02-10", with_({ "ramadan.mode": "off" })).active).toBe(false);
  });

  it("finds both Eids, and the Eid nudge moves them", () => {
    expect(eidAlFitr("2026-12-13", S)).toBe("2027-03-09");
    expect(eidAlAdha("2026-12-13", S)).toBe("2027-05-16");
    expect(eidAlFitr("2026-12-13", with_({ "eid.adjust": 1 }))).toBe("2027-03-10");
    expect(eidAlFitr("2026-12-13", with_({ "hijri.adjust": -1 }))).toBe("2027-03-10");
  });
});

describe("the dashboard's look", () => {
  const day = "2026-12-13";
  const t = prayerTimesFor(day, AUCKLAND, S);
  const before = (d: Date) => d.getTime() - 60_000;

  it("is day from Fajr to Maghrib, evening to the night start, night until Fajr", () => {
    expect(lookAt(before(t.fajr), t, "22:00")).toBe("night");
    expect(lookAt(t.fajr.getTime(), t, "22:00")).toBe("day");
    expect(lookAt(before(t.maghrib), t, "22:00")).toBe("day");
    expect(lookAt(t.maghrib.getTime(), t, "22:00")).toBe("evening");
    expect(lookAt(at(day, "21:59"), t, "22:00")).toBe("evening");
    expect(lookAt(at(day, "22:00"), t, "22:00")).toBe("night");
    expect(lookAt(at(day, "23:30"), t, "22:00")).toBe("night");
  });

  it("uses the night start setting, and skips the evening if night starts before Maghrib", () => {
    expect(lookAt(at(day, "21:30"), t, "21:00")).toBe("night");
    expect(lookAt(at(day, "22:30"), t, "23:00")).toBe("evening");
    expect(lookAt(t.maghrib.getTime() + 60_000, t, "20:00")).toBe("night");
  });
});

describe("when the azan plays", () => {
  const day = "2026-12-13";
  const t = prayerTimesFor(day, AUCKLAND, S);
  const none = new Set<string>();

  it("plays at the prayer time, once, within a few minutes", () => {
    expect(dueAzan(t.dhuhr.getTime() - 1_000, day, t, S, none)).toBeNull();
    expect(dueAzan(t.dhuhr.getTime(), day, t, S, none)).toBe("dhuhr");
    expect(dueAzan(t.dhuhr.getTime() + AZAN_WINDOW_MS - 1_000, day, t, S, none)).toBe("dhuhr");
    expect(dueAzan(t.dhuhr.getTime() + AZAN_WINDOW_MS, day, t, S, none)).toBeNull();
    expect(dueAzan(t.dhuhr.getTime() + 5_000, day, t, S, new Set([azanKeyFor(day, "dhuhr")]))).toBeNull();
  });

  it("respects the overall and per-prayer switches", () => {
    expect(dueAzan(t.asr.getTime(), day, t, with_({ "azan.enabled": false }), none)).toBeNull();
    expect(dueAzan(t.asr.getTime(), day, t, with_({ "azan.asr": false }), none)).toBeNull();
    expect(dueAzan(t.fajr.getTime(), day, t, S, none)).toBeNull(); // Fajr off by default
    expect(dueAzan(t.fajr.getTime(), day, t, with_({ "azan.fajr": true }), none)).toBe("fajr");
  });

  it("never plays at sunrise", () => {
    expect(dueAzan(t.sunrise.getTime() + 1_000, day, t, S, none)).toBeNull();
  });

  it("still plays in the night look", () => {
    const s = with_({ "azan.isha": true, "night.start": "20:00" });
    expect(lookAt(t.isha.getTime(), t, s["night.start"])).toBe("night");
    expect(dueAzan(t.isha.getTime(), day, t, s, none)).toBe("isha");
  });
});

describe("Test azan now and look previews", () => {
  const t0 = at("2026-12-13", "15:00");

  it("a test plays once, within a minute of being asked for", async () => {
    const { dueTest, testKeyFor, TEST_WINDOW_MS } = await import("@/shared/dashboard-time");
    const none = new Set<string>();
    expect(dueTest(t0, null, none)).toBe(false);
    expect(dueTest(t0 + 5_000, t0, none)).toBe(true);
    expect(dueTest(t0 - 20_000, t0, none)).toBe(true); // the phone's clock a little ahead
    expect(dueTest(t0 + TEST_WINDOW_MS, t0, none)).toBe(false);
    expect(dueTest(t0 + 5_000, t0, new Set([testKeyFor(t0)]))).toBe(false);
  });

  it("a preview shows its look until it ends, and never for more than about 10 minutes", async () => {
    const { previewLook, PREVIEW_MS } = await import("@/shared/dashboard-time");
    expect(previewLook(t0, null)).toBeNull();
    expect(previewLook(t0, { look: "night", until: t0 + PREVIEW_MS })).toBe("night");
    expect(previewLook(t0 + PREVIEW_MS, { look: "night", until: t0 + PREVIEW_MS })).toBeNull();
    expect(previewLook(t0, { look: "ramadan", until: t0 + 24 * 3600_000 })).toBeNull();
  });
});
