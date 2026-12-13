/**
 * New Zealand public holidays that fall on a date, for labelling bin weeks on
 * the phone. Only a hint: the household decides whether a collection moves, as
 * the council's holiday arrangements change year to year. Matariki follows a
 * published table rather than a rule, so it is not listed here.
 */
import { addDaysToDate } from "./time";
import { weekdayOf } from "./bins";

/** Easter Sunday (Gregorian), "YYYY-MM-DD". */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The nth Monday (1-based) of a month. */
function nthMonday(year: number, month: number, n: number): string {
  const first = `${year}-${String(month).padStart(2, "0")}-01`;
  return addDaysToDate(first, ((1 - weekdayOf(first) + 7) % 7) + 7 * (n - 1));
}

/** Auckland Anniversary: the Monday nearest 29 January. */
function aucklandAnniversary(year: number): string {
  const jan29 = `${year}-01-29`;
  const w = weekdayOf(jan29);
  // Tuesday to Thursday go back to Monday; Friday to Sunday go forward.
  return addDaysToDate(jan29, w === 0 ? 1 : w <= 4 ? 1 - w : 8 - w);
}

/** The public holiday on a date, if any (Auckland region). */
export function nzHoliday(day: string): string | null {
  const year = Number(day.slice(0, 4));
  const md = day.slice(5);
  const fixed: Record<string, string> = {
    "01-01": "New Year's Day",
    "01-02": "Day after New Year's",
    "02-06": "Waitangi Day",
    "04-25": "Anzac Day",
    "12-25": "Christmas Day",
    "12-26": "Boxing Day",
  };
  if (fixed[md]) return fixed[md];
  const easter = easterSunday(year);
  if (day === addDaysToDate(easter, -2)) return "Good Friday";
  if (day === addDaysToDate(easter, 1)) return "Easter Monday";
  if (day === aucklandAnniversary(year)) return "Auckland Anniversary";
  if (day === nthMonday(year, 6, 1)) return "King's Birthday";
  if (day === nthMonday(year, 10, 4)) return "Labour Day";
  return null;
}
