import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";

/** Everything is shown in the household's time zone, whatever the device or server is set to. */
export const HOME_TZ = "Pacific/Auckland";

export function inHome(ms: number | Date): TZDate {
  return new TZDate(typeof ms === "number" ? ms : ms.getTime(), HOME_TZ);
}

/** The household's local date (YYYY-MM-DD) at a moment. */
export function homeDate(ms: number | Date): string {
  return format(inHome(ms), "yyyy-MM-dd");
}

/** A UTC instant for a local date and optional HH:MM in the household's zone. */
export function homeInstant(day: string, time: string | null): Date {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = (time ?? "00:00").split(":").map(Number);
  return new Date(new TZDate(y, m - 1, d, hh, mm, 0, HOME_TZ).getTime());
}

/** Adds days to a YYYY-MM-DD date without touching time zones. */
export function addDaysToDate(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/** Adds months to a YYYY-MM-DD date, clamping to the month's last day (31 Jan + 1 month = 28 or 29 Feb). */
export function addMonthsToDate(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const firstOfTarget = new Date(Date.UTC(y, m - 1 + months, 1));
  const ty = firstOfTarget.getUTCFullYear();
  const tm = firstOfTarget.getUTCMonth();
  const lastDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return new Date(Date.UTC(ty, tm, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

export function isRealDate(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
