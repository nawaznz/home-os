/**
 * Coming up on the kitchen screen, shared by the panel and its full-screen
 * overlay: grouped by day for 14 days counting today, timed tasks among the
 * events, only what is still to come today, and never a private task. All data
 * here is made up.
 */
import { describe, expect, it } from "vitest";
import { comingUpDays, OVERLAY_DAYS_AHEAD, PANEL_DAYS_AHEAD, rowKey, type ComingUpRow } from "@/client/coming-up";
import type { CalEvent, EventsResponse } from "@/shared/calendar";
import type { Task } from "@/shared/sync/types";
import { addDaysToDate, homeInstant } from "@/shared/time";

const TODAY = "2026-12-21";
const at = (day: string, time: string) => homeInstant(day, time).getTime();
const NOON = at(TODAY, "12:00");
let n = 0;

function event(title: string, day: string, from: string, to: string, over: Partial<CalEvent> = {}): CalEvent {
  const id = `e${++n}`;
  return {
    key: `cal|${id}`, calendarKey: "cal", eventId: id, icalUid: id, allDay: false,
    start: at(day, from), end: at(day, to), startDate: null, endDate: null,
    title, location: null, busy: false, tentative: false, forWhom: null, editable: false, recurring: false, ...over,
  };
}
const task = (title: string, dueOn: string | null, dueAt: string | null, over: Partial<Task> = {}): Task => ({
  id: `t${++n}`, title, note: null, owner: "both", dueOn, dueAt, recurrence: null, recurrenceAnchor: null,
  private: false, done: false, doneAt: null, lastCompletedAt: null, createdBy: null, createdAt: n, updatedAt: n,
  deletedAt: null, clock: {}, ...over,
});
const data = (events: CalEvent[]): EventsResponse => ({
  events,
  calendars: [{ key: "cal", name: "Family", owner: "ours", colour: "orange", family: true }],
  syncedAt: null,
});
const name = (r: ComingUpRow) => (r.kind === "task" ? r.task.title : r.item.event.title);
const shown = (events: CalEvent[], tasks: Task[], ahead = OVERLAY_DAYS_AHEAD, now = NOON) =>
  comingUpDays(data(events), tasks, TODAY, ahead, now).map((d) => [d.day, d.rows.map(name)]);

describe("Coming up", () => {
  it("covers 14 days counting today in the overlay, and fewer on the panel", () => {
    const events = Array.from({ length: 16 }, (_, i) => event(`day ${i}`, addDaysToDate(TODAY, i), "15:00", "16:00"));
    const all = shown(events, []);
    expect(all).toHaveLength(14);
    expect(all.at(-1)).toEqual(["2027-01-03", ["day 13"]]);
    expect(shown(events, [], PANEL_DAYS_AHEAD)).toEqual(all.slice(0, PANEL_DAYS_AHEAD + 1));
  });

  it("puts timed tasks among the events by time, on events' and tasks' own days", () => {
    const day = "2026-12-30";
    expect(
      shown(
        [event("lunch", day, "12:30", "13:30"), event("swim", day, "16:00", "17:00")],
        [task("call", day, "14:00"), task("early", day, "07:00"), task("late", day, "20:00"), task("alone", "2027-01-02", "09:00")],
      ),
    ).toEqual([[TODAY, []], [day, ["early", "lunch", "call", "swim", "late"]], ["2027-01-02", ["alone"]]]);
  });

  it("drops what has passed today, keeps what is under way, and skips empty days", () => {
    expect(
      shown(
        [event("over", TODAY, "09:00", "10:00"), event("under way", TODAY, "11:30", "12:30"), event("later", TODAY, "18:00", "19:00")],
        [task("missed", TODAY, "08:00"), task("tonight", TODAY, "19:30")],
      ),
    ).toEqual([[TODAY, ["under way", "later", "tonight"]]]);
  });

  it("never has a private task, nor done, deleted or untimed ones", () => {
    const day = addDaysToDate(TODAY, 10);
    expect(
      shown([], [
        task("private", day, "09:00", { private: true, owner: "a", createdBy: "a" }),
        task("done", day, "09:00", { done: true }),
        task("deleted", day, "09:00", { deletedAt: 5 }),
        task("no time", day, null),
        task("shared", day, "09:00"),
      ]),
    ).toEqual([[TODAY, []], [day, ["shared"]]]);
  });

  it("gives each row of a day its own key, a multi-day event included", () => {
    const trip = event("trip", TODAY, "00:00", "00:00", {
      allDay: true, startDate: "2026-12-26", endDate: "2026-12-29", start: at("2026-12-26", "00:00"), end: at("2026-12-29", "00:00"),
    });
    const keys = comingUpDays(data([trip]), [], TODAY, OVERLAY_DAYS_AHEAD, NOON).flatMap((d) => d.rows.map(rowKey));
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
  });
});
