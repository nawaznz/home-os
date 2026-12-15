import { byDay, mergeEvents, upcomingOn, type DayItem, type EventsResponse } from "@/shared/calendar";
import type { Task } from "@/shared/sync/types";
import { addDaysToDate, homeInstant } from "@/shared/time";
import { comingUpTasks } from "./lists";

/**
 * Coming up on the kitchen screen, day by day: everyone's calendars merged,
 * with shared tasks that have a time placed among them. The panel and the
 * full-screen overlay both read this, so they always agree.
 */

/** Days after today on the panel. It shows as many as fit. */
export const PANEL_DAYS_AHEAD = 7;
/** Days after today in the overlay, and what the kitchen screen fetches: 14 days counting today. */
export const OVERLAY_DAYS_AHEAD = 13;

export type ComingUpRow = { kind: "event"; item: DayItem; day: string } | { kind: "task"; task: Task; day: string };
export type ComingUpDay = { day: string; rows: ComingUpRow[] };

export const rowKey = (r: ComingUpRow) => (r.kind === "event" ? `${r.day}|${r.item.event.key}` : `task|${r.task.id}`);

/** When a row happens within its day, for putting timed tasks among events. */
function eventAt(item: DayItem, day: string): number {
  if (item.event.allDay || item.part === "middle") return -Infinity;
  if (item.part === "last") return homeInstant(day, null).getTime();
  return item.event.start;
}

/**
 * Today, then each of the next `daysAhead` days with something on. Today has
 * only what is still to come, and is always there, even with nothing left.
 * Private tasks never appear (comingUpTasks).
 */
export function comingUpDays(data: EventsResponse, tasks: Task[], day: string, daysAhead: number, now: number): ComingUpDay[] {
  const last = addDaysToDate(day, daysAhead);
  const days = byDay(mergeEvents(data.events, data.calendars), day, last);
  const timed = comingUpTasks(tasks, day, last, now);
  const out: ComingUpDay[] = [];
  for (const d of days) {
    const events = d.day === day ? upcomingOn(days, day, now) : d.items;
    const dayTasks = timed
      .filter((t) => t.dueOn === d.day)
      .sort((a, b) => a.dueAt!.localeCompare(b.dueAt!) || a.createdAt - b.createdAt);
    // Events in their order, with each task placed before the first event that starts after it.
    const rows: ComingUpRow[] = [];
    let ti = 0;
    for (const item of events) {
      while (ti < dayTasks.length && homeInstant(d.day, dayTasks[ti].dueAt!).getTime() < eventAt(item, d.day)) {
        rows.push({ kind: "task", task: dayTasks[ti++], day: d.day });
      }
      rows.push({ kind: "event", item, day: d.day });
    }
    while (ti < dayTasks.length) rows.push({ kind: "task", task: dayTasks[ti++], day: d.day });
    if (d.day === day || rows.length > 0) out.push({ day: d.day, rows });
  }
  return out;
}
