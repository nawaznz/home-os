import { inQuietHours } from "./planes";
import { homeMinutes } from "./prayer";
import { addDaysToDate, addMonthsToDate, homeDate, homeInstant } from "./time";

/**
 * Renewals: things that expire, such as a car's registration or WOF. A small
 * household list, shared by both adults (no private ones), added by hand on a
 * phone. The kitchen screen shows the ones due within a week or overdue; the
 * owner (or both adults) gets a reminder a week before, the day before, on the
 * day and once more three days after, unless it has been marked renewed.
 */

export type Renewal = {
  id: string;
  name: string;
  /** Local (Pacific/Auckland) date, YYYY-MM-DD. */
  dueOn: string;
  /** How many months "Renewed" proposes adding; null for one that doesn't repeat. */
  repeatMonths: number | null;
  /** A user id, or "both". */
  owner: string;
  note: string | null;
};

/** The kitchen screen shows renewals due within this many days, or overdue. */
export const KITCHEN_DAYS = 7;
/** At most this many lines on the kitchen screen, most urgent first. */
export const KITCHEN_MAX = 2;
/** At most this many renewals per household: it is a short list (cars' rego and WOF). */
export const MAX_RENEWALS = 20;
export const MAX_REPEAT_MONTHS = 120;
export const DEFAULT_REPEAT_MONTHS = 12;
/** The reminders go out at this local time, or when quiet hours end if later. */
export const NOTICE_AT = "09:00";

/** Whole days from `today` to `day` (negative when it has passed). Both YYYY-MM-DD. */
export function daysUntil(day: string, today: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** Soonest first (overdue at the top), then by name. */
export function byUrgency(a: Renewal, b: Renewal): number {
  return a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : a.name.localeCompare(b.name);
}

/** What the kitchen screen shows: due within a week or overdue, most urgent first, at most two. */
export function kitchenRenewals(list: Renewal[], today: string): Renewal[] {
  return list.filter((r) => daysUntil(r.dueOn, today) <= KITCHEN_DAYS).sort(byUrgency).slice(0, KITCHEN_MAX);
}

/** "today", "tomorrow", "in 5 days", "1 day overdue", "3 days overdue". */
export function countdownText(dueOn: string, today: string): string {
  const n = daysUntil(dueOn, today);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n > 1) return `in ${n} days`;
  return `${-n} ${n === -1 ? "day" : "days"} overdue`;
}

export const isOverdue = (dueOn: string, today: string) => daysUntil(dueOn, today) < 0;

/** "Sat 14 Mar", with the year when it isn't this year's. */
export function shortDate(day: string, today: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  const text = d.toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");
  return day.slice(0, 4) === today.slice(0, 4) ? text : `${text} ${day.slice(0, 4)}`;
}

/** "Every year", "Every 6 months", "Once". */
export function repeatText(months: number | null): string {
  if (months === null) return "Once";
  if (months === 12) return "Every year";
  if (months % 12 === 0) return `Every ${months / 12} years`;
  return months === 1 ? "Every month" : `Every ${months} months`;
}

/** What "Renewed" proposes: the old due date plus the repeat (a year when it has none set). Editable before confirming. */
export function proposedNext(r: Pick<Renewal, "dueOn" | "repeatMonths">): string {
  return addMonthsToDate(r.dueOn, r.repeatMonths ?? DEFAULT_REPEAT_MONTHS);
}

/** The reminders, by days from the due date: a week before, the day before, on the day, and once three days after. */
export const STAGES = [
  { stage: "week", offset: -7 },
  { stage: "day", offset: -1 },
  { stage: "due", offset: 0 },
  { stage: "overdue", offset: 3 },
] as const;
export type Stage = (typeof STAGES)[number]["stage"];

/** The reminder whose day is `today`, if any. */
export function stageOn(dueOn: string, today: string): Stage | null {
  const n = -daysUntil(dueOn, today);
  return STAGES.find((s) => s.offset === n)?.stage ?? null;
}

/**
 * When a reminder for `day` may go: 9 am, or when quiet hours end if 9 am is
 * in them, and then any time until the end of that day (so a server restart
 * catches up). Null when the whole day after 9 am is quiet.
 */
export function noticeWindow(day: string, quietStart: string, quietEnd: string): { from: number; until: number } | null {
  const until = homeInstant(addDaysToDate(day, 1), null).getTime();
  let from = homeInstant(day, NOTICE_AT).getTime();
  const minute = 60_000;
  while (from < until && inQuietHours(homeMinutes(from), quietStart, quietEnd)) from += minute * 15;
  return from < until ? { from, until } : null;
}

/** Whether a reminder is due now, with which stage. */
export function dueStage(r: Pick<Renewal, "dueOn">, now: number, quietStart: string, quietEnd: string): Stage | null {
  const today = homeDate(now);
  const stage = stageOn(r.dueOn, today);
  if (!stage) return null;
  const w = noticeWindow(today, quietStart, quietEnd);
  if (!w || now < w.from || now >= w.until) return null;
  // Quiet hours that start later in the evening hold it back too.
  if (inQuietHours(homeMinutes(now), quietStart, quietEnd)) return null;
  return stage;
}

/** The notification's words. */
export function noticeText(r: Pick<Renewal, "name" | "dueOn">, stage: Stage, today: string): { title: string; body: string } {
  const date = shortDate(r.dueOn, today);
  const body =
    stage === "week"
      ? `${r.name} is due in 7 days (${date}).`
      : stage === "day"
        ? `${r.name} is due tomorrow (${date}).`
        : stage === "due"
          ? `${r.name} is due today.`
          : `${r.name} was due 3 days ago (${date}). If it's done, mark it renewed.`;
  return { title: "Renewal", body };
}

/** Where a tap on a reminder goes: the Renewals list in Tasks. */
export const RENEWALS_URL = "/?tab=renewals";
