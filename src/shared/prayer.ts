import { CalculationMethod, Coordinates, Madhab, PrayerTimes, Shafaq } from "adhan";
import type { Location, PrayerTime, SettingValues } from "./settings";
import { PRAYERS, TIMES, offsetKey } from "./settings";
import { addDaysToDate, homeDate, homeInstant } from "./time";

/**
 * Prayer times, worked out on the device from the household's location and
 * settings. No network.
 *
 * Moonsighting Committee follows the times it publishes, which differ from the
 * `adhan` library's version of the method in two ways (checked against every
 * day of 2026 for Auckland, see tests/prayer.test.ts):
 * - Fajr is always the Committee's seasonal time (minutes before sunrise, by
 *   latitude and days since the winter solstice). `adhan` uses it only when it
 *   is later than the 18° time.
 * - Dhuhr and Maghrib are not moved. `adhan` adds 5 and 3 minutes.
 * The household's own per-prayer offsets are added after that, to match a
 * masjid's timetable.
 */

export type DayTimes = Record<PrayerTime, Date>;

function parameters(s: SettingValues) {
  const p = CalculationMethod[s["prayer.method"]]();
  p.madhab = s["prayer.asr"] === "hanafi" ? Madhab.Hanafi : Madhab.Shafi;
  if (s["prayer.method"] === "MoonsightingCommittee") {
    p.shafaq = Shafaq.General;
    p.methodAdjustments = { fajr: 0, sunrise: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 };
  }
  return p;
}

const MINUTE = 60_000;
const roundToMinute = (ms: number) => Math.round(ms / MINUTE) * MINUTE;

/** The Moonsighting Committee's seasonal Fajr, in minutes before sunrise. */
export function seasonalFajrMinutes(latitude: number, day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const daysInYear = leap ? 366 : 365;
  const dayOfYear = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86_400_000) + 1;
  // Days since the local winter solstice: 21 December in the north, 21 June in the south.
  let dyy = latitude >= 0 ? dayOfYear + 10 : dayOfYear - (leap ? 173 : 172);
  if (dyy < 0) dyy += daysInYear;
  if (dyy >= daysInYear) dyy -= daysInYear;
  const L = Math.abs(latitude);
  const a = 75 + (28.65 / 55) * L;
  const b = 75 + (19.44 / 55) * L;
  const c = 75 + (32.74 / 55) * L;
  const e = 75 + (48.1 / 55) * L;
  if (dyy < 91) return a + ((b - a) / 91) * dyy;
  if (dyy < 137) return b + ((c - b) / 46) * (dyy - 91);
  if (dyy < 183) return c + ((e - c) / 46) * (dyy - 137);
  if (dyy < 229) return e + ((c - e) / 46) * (dyy - 183);
  if (dyy < 275) return c + ((b - c) / 46) * (dyy - 229);
  return b + ((a - b) / 91) * (dyy - 275);
}

/** The six times for a household date (YYYY-MM-DD), offsets included. */
export function prayerTimesFor(day: string, location: Location, s: SettingValues): DayTimes {
  const [y, m, d] = day.split("-").map(Number);
  // adhan reads the date's local year, month and day, whatever the runtime's zone.
  const t = new PrayerTimes(new Coordinates(location.lat, location.lon), new Date(y, m - 1, d, 12), parameters(s));
  const base: Record<PrayerTime, number> = {
    fajr: t.fajr.getTime(),
    sunrise: t.sunrise.getTime(),
    dhuhr: t.dhuhr.getTime(),
    asr: t.asr.getTime(),
    maghrib: t.maghrib.getTime(),
    isha: t.isha.getTime(),
  };
  if (s["prayer.method"] === "MoonsightingCommittee" && Math.abs(location.lat) < 55) {
    base.fajr = roundToMinute(base.sunrise - Math.round(seasonalFajrMinutes(location.lat, day) * 60) * 1000);
  }
  return Object.fromEntries(TIMES.map((k) => [k, new Date(base[k] + s[offsetKey(k)] * MINUTE)])) as DayTimes;
}

export type PrayerRow = {
  key: PrayerTime;
  /** "Jumu'ah" for Dhuhr on Fridays. */
  label: string;
  at: Date;
  /** Whether the azan plays for it on the kitchen screen. Null for sunrise, which never has one. */
  azan: boolean | null;
};

const LABEL: Record<PrayerTime, string> = {
  fajr: "Fajr",
  sunrise: "Sunrise",
  dhuhr: "Dhuhr",
  asr: "Asr",
  maghrib: "Maghrib",
  isha: "Isha",
};

export function isFriday(day: string): boolean {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 5;
}

export function prayerRows(day: string, location: Location, s: SettingValues): PrayerRow[] {
  const times = prayerTimesFor(day, location, s);
  return TIMES.map((key) => ({
    key,
    label: key === "dhuhr" && isFriday(day) ? "Jumu'ah" : LABEL[key],
    at: times[key],
    azan: key === "sunrise" ? null : s["azan.enabled"] && s[`azan.${key}`],
  }));
}

export type NextPrayer = { row: PrayerRow; day: string };

/** The next of the five prayers (not sunrise) after `now`, looking into tomorrow after Isha. */
export function nextPrayer(now: number, location: Location, s: SettingValues): NextPrayer {
  const today = homeDate(now);
  for (const day of [today, addDaysToDate(today, 1)]) {
    const row = prayerRows(day, location, s).find((r) => r.key !== "sunrise" && r.at.getTime() > now);
    if (row) return { row, day };
  }
  // Unreachable in practice: tomorrow always has a Fajr.
  const day = addDaysToDate(today, 1);
  return { row: prayerRows(day, location, s)[0], day };
}

/** "in 1h 25m", "in 12 min", "in under a minute". */
export function countdownText(ms: number): string {
  if (ms < MINUTE) return "in under a minute";
  const total = Math.floor(ms / MINUTE);
  const h = Math.floor(total / 60);
  const min = total % 60;
  if (h === 0) return `in ${min} min`;
  return min === 0 ? `in ${h}h` : `in ${h}h ${min}m`;
}

/** "4:42 am", in the household's zone. */
export function clockText(at: Date | number): string {
  return new Date(at)
    .toLocaleTimeString("en-NZ", { timeZone: "Pacific/Auckland", hour: "numeric", minute: "2-digit", hour12: true })
    .replace(/\s?([ap])\.?m\.?/i, (_, p: string) => ` ${p.toLowerCase()}m`);
}

/** The household's clock as minutes after midnight. */
export function homeMinutes(at: Date | number): number {
  const s = new Date(at).toLocaleTimeString("en-GB", {
    timeZone: "Pacific/Auckland",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const [h, m] = s.split(":").map(Number);
  return h * 60 + m;
}

/** A local HH:MM on a household date, as an instant. */
export const atLocal = (day: string, hhmm: string) => homeInstant(day, hhmm);

export { PRAYERS };

/**
 * Sunrise and sunset at the home location on a household date, with no method
 * adjustments or household offsets (true sun times, for day and night icons).
 */
export function sunTimes(day: string, location: Location): { sunrise: Date; sunset: Date } {
  const [y, m, d] = day.split("-").map(Number);
  const t = new PrayerTimes(new Coordinates(location.lat, location.lon), new Date(y, m - 1, d), CalculationMethod.Other());
  return { sunrise: t.sunrise, sunset: t.maghrib };
}

/** True between sunrise and sunset at the home location. */
export function isDaylight(now: number, location: Location): boolean {
  const { sunrise, sunset } = sunTimes(homeDate(now), location);
  return now >= sunrise.getTime() && now < sunset.getTime();
}
