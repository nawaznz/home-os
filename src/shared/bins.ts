/**
 * Bin day from the household's own schedule (set on a phone). Auckland Council
 * no longer offers a public collection-day lookup (December 2026: the old
 * property search answers "Authorisation error" and the old detail page is
 * gone), so the schedule is entered once: the collection weekday, and for each
 * bin whether it goes weekly or fortnightly, and one date it goes out.
 * Pure functions of the household's local date.
 */
import { addDaysToDate } from "./time";

export const BIN_KINDS = ["rubbish", "recycling", "food", "garden"] as const;
export type BinKind = (typeof BIN_KINDS)[number];

export const BIN_LABEL: Record<BinKind, string> = {
  rubbish: "Rubbish",
  recycling: "Recycling",
  food: "Food scraps",
  garden: "Garden",
};

/** One bin's rhythm: every week or every second week, counted from a date it went (or goes) out. */
export type BinRhythm = { every: 1 | 2; from: string };

export type BinSchedule = {
  /** 0 Sunday to 6 Saturday, in household time. */
  weekday: number;
  bins: Partial<Record<BinKind, BinRhythm>>;
};

/** Days between two "YYYY-MM-DD" dates (b minus a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86_400_000);
}

/** 0 Sunday to 6 Saturday for a "YYYY-MM-DD" date. */
export const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

/** Which bins go out on a usual collection date, ignoring public holiday moves. */
function usualBins(day: string, schedule: BinSchedule): BinKind[] {
  if (weekdayOf(day) !== schedule.weekday) return [];
  return BIN_KINDS.filter((k) => {
    const r = schedule.bins[k];
    if (!r) return false;
    const gap = daysBetween(r.from, day);
    return ((gap % (7 * r.every)) + 7 * r.every) % (7 * r.every) === 0;
  });
}

/**
 * Which bins go out on a date, in the order of BIN_KINDS. `later` lists usual
 * collection dates moved a day later for a public holiday: nothing goes on
 * that date, and its bins go the day after.
 */
export function binsOn(day: string, schedule: BinSchedule | null, later: readonly string[] = []): BinKind[] {
  if (!schedule) return [];
  const dayBefore = addDaysToDate(day, -1);
  if (later.includes(dayBefore)) return usualBins(dayBefore, schedule);
  if (later.includes(day)) return [];
  return usualBins(day, schedule);
}

/** The next collection on or after `today`, within a fortnight; `moved` when a public holiday pushed it a day later. */
export function nextCollection(
  today: string,
  schedule: BinSchedule | null,
  later: readonly string[] = [],
): { day: string; kinds: BinKind[]; moved: boolean } | null {
  for (let i = 0; i < 15; i++) {
    const day = addDaysToDate(today, i);
    const kinds = binsOn(day, schedule, later);
    if (kinds.length > 0) return { day, kinds, moved: later.includes(addDaysToDate(day, -1)) };
  }
  return null;
}

/** The next `count` usual collection days on or after `today` (for choosing a public holiday week). */
export function usualCollectionDays(today: string, schedule: BinSchedule | null, count = 4): string[] {
  if (!schedule) return [];
  const out: string[] = [];
  for (let i = 0; out.length < count && i < 7 * count * 2 + 7; i++) {
    const day = addDaysToDate(today, i);
    if (usualBins(day, schedule).length > 0) out.push(day);
  }
  return out;
}

/** From this time the evening before, the dashboard reminds everyone to put the bins out. */
export const BINS_EVENING_FROM = 16 * 60;
/** Until this time on the day, it still says the bins go today (trucks come early). */
export const BINS_MORNING_UNTIL = 9 * 60;

export type BinNotice = {
  /** tonight: put them out now; today: collected this morning; later: a public holiday moved this week's collection. */
  when: "tonight" | "today" | "later";
  /** The day they are collected. */
  day: string;
  kinds: BinKind[];
  /** True when a public holiday moved the collection a day later. */
  moved: boolean;
};

/** How many days ahead of a moved collection the dashboard starts saying so (the whole week before it). */
export const BINS_LATER_NOTICE_DAYS = 6;

/**
 * What the dashboard should say about bins now: "tonight" from 4 pm the day
 * before a collection, "today" until 9 am on the day, and in a week when a
 * public holiday moved the collection, "later" until then. Otherwise nothing.
 */
export function binNotice(
  today: string,
  minutesNow: number,
  schedule: BinSchedule | null,
  later: readonly string[] = [],
): BinNotice | null {
  const isMoved = (day: string) => later.includes(addDaysToDate(day, -1));
  if (minutesNow >= BINS_EVENING_FROM) {
    const tomorrow = addDaysToDate(today, 1);
    const kinds = binsOn(tomorrow, schedule, later);
    if (kinds.length > 0) return { when: "tonight", day: tomorrow, kinds, moved: isMoved(tomorrow) };
  }
  if (minutesNow < BINS_MORNING_UNTIL) {
    const kinds = binsOn(today, schedule, later);
    if (kinds.length > 0) return { when: "today", day: today, kinds, moved: isMoved(today) };
  }
  // A moved collection coming up this week: say so, so nobody puts the bins out on the usual night.
  const next = nextCollection(addDaysToDate(today, 1), schedule, later);
  if (next?.moved && daysBetween(today, next.day) <= BINS_LATER_NOTICE_DAYS) {
    return { when: "later", day: next.day, kinds: next.kinds, moved: true };
  }
  return null;
}

/** Keeps only moved dates that have not passed (a day of grace for the collection itself), sorted. */
export function pruneLater(later: readonly string[], today: string): string[] {
  return [...new Set(later)].filter((d) => daysBetween(today, d) >= -1).sort();
}

/** "Rubbish", "Rubbish and recycling", "Rubbish, recycling and food scraps". */
export function binsText(kinds: BinKind[]): string {
  const words = kinds.map((k, i) => (i === 0 ? BIN_LABEL[k] : BIN_LABEL[k].toLowerCase()));
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** The next two dates a bin could go out on the chosen weekday, for choosing a fortnightly bin's week. */
export function nextTwoOn(today: string, weekday: number): [string, string] {
  const ahead = (weekday - weekdayOf(today) + 7) % 7;
  const first = addDaysToDate(today, ahead);
  return [first, addDaysToDate(first, 7)];
}
