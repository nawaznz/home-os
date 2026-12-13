import type { DayTimes } from "./prayer";
import { homeMinutes } from "./prayer";
import type { Prayer, PreviewLook, SettingValues } from "./settings";
import { PRAYERS } from "./settings";

/**
 * Time-based rules for the kitchen screen: which look it shows, and when the
 * azan plays. Pure functions of the time, so they are easy to test.
 */

export type Look = "day" | "evening" | "night";

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

/**
 * Day from Fajr to Maghrib, evening from Maghrib to the night start (default
 * 10 pm), night from then until Fajr. If the night start falls before Maghrib
 * (a late summer sunset), the evening is skipped.
 */
/** The morning brief runs from 6 to 9 am, household time, while the day look is showing. */
export const BRIEF_FROM = 6 * 60;
export const BRIEF_UNTIL = 9 * 60;
export const inBriefHours = (now: number) => {
  const t = homeMinutes(now);
  return t >= BRIEF_FROM && t < BRIEF_UNTIL;
};

export function lookAt(now: number, today: DayTimes, nightStart: string): Look {
  const t = homeMinutes(now);
  const fajr = homeMinutes(today.fajr);
  const maghrib = homeMinutes(today.maghrib);
  const night = toMinutes(nightStart);
  if (t < fajr) return "night";
  if (night > fajr && t >= night) return "night";
  if (t >= maghrib) return "evening";
  return "day";
}

/** How long after the prayer time the azan may still start (a sleeping tab, a slow check). */
export const AZAN_WINDOW_MS = 3 * 60_000;

/** One prayer on one day: "2026-12-13:maghrib". Recorded once played so it never repeats. */
export const azanKeyFor = (day: string, prayer: Prayer) => `${day}:${prayer}`;

/**
 * The prayer whose azan should start now, if any. Checked every few seconds
 * against the wall clock (not one long timer, which a sleeping tab or a clock
 * change would throw off). Plays at most once per prayer per day, only within
 * a few minutes of its time, and only if azan is on overall and for that prayer.
 * Sunrise never plays. The look (day, evening, night) makes no difference.
 * In guest mode it plays too, unless "Mute azan in guest mode" is on.
 */
export function dueAzan(
  now: number,
  day: string,
  today: DayTimes,
  s: SettingValues,
  played: ReadonlySet<string>,
  guestOn = false,
): Prayer | null {
  if (!s["azan.enabled"]) return null;
  if (guestOn && s["guest.muteAzan"]) return null;
  for (const p of PRAYERS) {
    if (!s[`azan.${p}`]) continue;
    const at = today[p].getTime();
    if (now >= at && now < at + AZAN_WINDOW_MS && !played.has(azanKeyFor(day, p))) return p;
  }
  return null;
}

/** How long a "Test azan now" request stays playable (allows for a minute of clock difference between devices). */
export const TEST_WINDOW_MS = 60_000;
export const testKeyFor = (testAt: number) => `test:${testAt}`;

/** True if a test the adult asked for should start now: recent, and not played yet. */
export function dueTest(now: number, testAt: number | null, played: ReadonlySet<string>): boolean {
  if (testAt === null) return false;
  return now >= testAt - TEST_WINDOW_MS && now < testAt + TEST_WINDOW_MS && !played.has(testKeyFor(testAt));
}

/** Previews last at most this long, so a forgotten one ends by itself. */
export const PREVIEW_MS = 10 * 60_000;

/** The look being previewed, if a preview is running now. */
export function previewLook(
  now: number,
  preview: { look: PreviewLook; until: number } | null,
): PreviewLook | null {
  if (!preview || now >= preview.until || preview.until - now > PREVIEW_MS + TEST_WINDOW_MS) return null;
  return preview.look;
}
