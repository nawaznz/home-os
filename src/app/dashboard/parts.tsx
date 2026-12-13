import type { RamadanInfo } from "@/shared/hijri";
import { hijriFor, hijriText } from "@/shared/hijri";
import { familyNamesOf } from "@/client/people";
import { clockText, isFriday } from "@/shared/prayer";
import type { SettingValues } from "@/shared/settings";
import type { Viewer } from "@/shared/sync/types";
import styles from "./dashboard.module.css";

/** Pieces shared by the kitchen screen's normal and guest looks. */

/** "Assalamu Alaikum", or the Jumu'ah, Ramadan or Eid greeting on those days. */
export function salutation(day: string, ramadan: RamadanInfo | null) {
  if (ramadan?.eid === day) return "Eid Mubarak";
  if (ramadan?.active) return "Ramadan Mubarak";
  if (isFriday(day)) return "Jumu'ah Mubarak";
  return "Assalamu Alaikum";
}

export const familyNames = familyNamesOf;

export function greeting(day: string, viewer: Viewer | null, ramadan: RamadanInfo | null) {
  const names = familyNames(viewer);
  return `${salutation(day, ramadan)}${names ? `, ${names}` : ""}`;
}

export function shortDate(day: string, opts: Intl.DateTimeFormatOptions) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-NZ", { ...opts, timeZone: "UTC" });
}

export function dateLine(day: string, s: SettingValues) {
  const g = shortDate(day, { weekday: "short", day: "numeric", month: "short" });
  return `${g} · ${hijriText(hijriFor(day, s["hijri.adjust"]))}`;
}

export function BigClock({ now, className }: { now: number; className: string }) {
  const [time, half] = clockText(now).split(" ");
  return (
    <p className={className}>
      <span>{time}</span>
      <span className={styles.ampm}>{half}</span>
    </p>
  );
}
