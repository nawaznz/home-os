import type { DayTimes } from "./prayer";
import { homeMinutes } from "./prayer";
import type { Prayer, SettingValues } from "./settings";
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
 */
export function dueAzan(
  now: number,
  day: string,
  today: DayTimes,
  s: SettingValues,
  played: ReadonlySet<string>,
): Prayer | null {
  if (!s["azan.enabled"]) return null;
  for (const p of PRAYERS) {
    if (!s[`azan.${p}`]) continue;
    const at = today[p].getTime();
    if (now >= at && now < at + AZAN_WINDOW_MS && !played.has(azanKeyFor(day, p))) return p;
  }
  return null;
}
