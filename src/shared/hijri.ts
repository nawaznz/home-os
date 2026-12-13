import type { SettingValues } from "./settings";
import { addDaysToDate } from "./time";

/**
 * The Hijri date from the device's own Islamic calendar (Umm al-Qura), moved by
 * the household's moon-sighting nudge (−1, 0 or +1 day). The date changes at
 * midnight, like the Gregorian one on the same screen.
 */

export const HIJRI_MONTHS = [
  "Muharram",
  "Safar",
  "Rabi' al-Awwal",
  "Rabi' al-Thani",
  "Jumada al-Ula",
  "Jumada al-Akhirah",
  "Rajab",
  "Sha'ban",
  "Ramadan",
  "Shawwal",
  "Dhu al-Qa'dah",
  "Dhu al-Hijjah",
] as const;

export type HijriDate = { day: number; month: number; year: number };

const formatter = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", {
  timeZone: "UTC",
  day: "numeric",
  month: "numeric",
  year: "numeric",
});

/** Umm al-Qura date for a Gregorian YYYY-MM-DD, before any nudge. */
function umalqura(day: string): HijriDate {
  const [y, m, d] = day.split("-").map(Number);
  const parts = formatter.formatToParts(new Date(Date.UTC(y, m - 1, d, 12)));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value.replace(/\D/g, ""));
  return { day: get("day"), month: get("month"), year: get("year") || get("relatedYear") };
}

/** The household's Hijri date for a Gregorian date, nudge included. */
export function hijriFor(day: string, adjust: number): HijriDate {
  return umalqura(addDaysToDate(day, adjust));
}

/** "2 Rajab 1448". */
export function hijriText(h: HijriDate): string {
  return `${h.day} ${HIJRI_MONTHS[h.month - 1]} ${h.year}`;
}

/** The first Gregorian date on or after `from` whose Hijri date is `month`/`day`, within about 400 days. */
export function nextHijri(from: string, adjust: number, month: number, day: number): string | null {
  for (let i = 0; i < 400; i++) {
    const g = addDaysToDate(from, i);
    const h = hijriFor(g, adjust);
    if (h.month === month && h.day === day) return g;
  }
  return null;
}

export type RamadanInfo = {
  /** Show the Ramadan look: auto in Ramadan, or switched on by hand. */
  active: boolean;
  /** Day of the fast (1 to 30); null when switched on by hand outside Ramadan. */
  dayNumber: number | null;
  /** 29 or 30, by the nudged calendar. */
  daysInMonth: number | null;
  /** Expected Eid al-Fitr date (YYYY-MM-DD), Eid nudge included. */
  eid: string | null;
};

export function ramadanInfo(day: string, s: SettingValues): RamadanInfo {
  const adjust = s["hijri.adjust"];
  const h = hijriFor(day, adjust);
  const inRamadan = h.month === 9;
  const active = s["ramadan.mode"] === "on" || (s["ramadan.mode"] === "auto" && inRamadan);
  if (!inRamadan) {
    return { active, dayNumber: null, daysInMonth: null, eid: active ? eidAlFitr(day, s) : null };
  }
  let daysInMonth = h.day;
  for (let i = 1; i <= 31 - h.day; i++) {
    if (hijriFor(addDaysToDate(day, i), adjust).month !== 9) break;
    daysInMonth = h.day + i;
  }
  return { active, dayNumber: h.day, daysInMonth, eid: eidAlFitr(day, s) };
}

/** Expected Eid al-Fitr (1 Shawwal) on or after `day`, with both nudges. */
export function eidAlFitr(day: string, s: SettingValues): string | null {
  const g = nextHijri(day, s["hijri.adjust"], 10, 1);
  return g ? addDaysToDate(g, s["eid.adjust"]) : null;
}

/** Expected Eid al-Adha (10 Dhu al-Hijjah) on or after `day`, with both nudges. */
export function eidAlAdha(day: string, s: SettingValues): string | null {
  const g = nextHijri(day, s["hijri.adjust"], 12, 10);
  return g ? addDaysToDate(g, s["eid.adjust"]) : null;
}
