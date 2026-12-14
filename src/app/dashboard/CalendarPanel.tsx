"use client";

import { useMemo } from "react";
import { dayLabel, personBadge } from "@/client/calendar-view";
import { comingUpTasks, timeOfDayText } from "@/client/lists";
import { OURS_COLOUR, personById } from "@/client/people";
import { FitList } from "@/components/FitList";
import { Icon } from "@/components/Icon";
import { WordClamp } from "@/components/WordClamp";
import { byDay, eventTitle, itemTime, mergeEvents, upcomingOn, type DayItem, type EventsResponse } from "@/shared/calendar";
import { leaveLine, type Leave } from "@/shared/leave";
import type { Task, Viewer } from "@/shared/sync/types";
import { addDaysToDate, homeInstant } from "@/shared/time";
import styles from "./dashboard.module.css";
import cal from "./calendar.module.css";

/** Days after today the kitchen screen asks for. It shows as many as fit. */
export const DASH_DAYS_AHEAD = 7;

type Row =
  | { kind: "head"; day: string }
  | { kind: "event"; item: DayItem; day: string }
  | { kind: "task"; task: Task; day: string }
  | { kind: "none"; day: string };

/** When a row happens within its day, for putting timed tasks among events. */
function eventAt(item: DayItem, day: string): number {
  if (item.event.allDay || item.part === "middle") return -Infinity;
  if (item.part === "last") return homeInstant(day, null).getTime();
  return item.event.start;
}

/**
 * Today and the days ahead on the kitchen screen: everyone's calendars merged,
 * plus shared tasks that have a time, each with who it is for. Today shows what
 * is still to come. Days follow as far as the space allows, then "and N more".
 * In the morning brief it is titled Today.
 */
export function CalendarPanel({
  data,
  tasks,
  day,
  now,
  viewer,
  brief,
  leave = [],
}: {
  data: EventsResponse;
  tasks: Task[];
  day: string;
  now: number;
  viewer: Viewer | null;
  brief: boolean;
  /** Leave-by times for the events that have them (src/shared/leave.ts). */
  leave?: Leave[];
}) {
  const leaveByEvent = new Map(leave.map((l) => [l.eventKey, l]));
  const calendars = useMemo(() => new Map(data.calendars.map((c) => [c.key, c])), [data]);
  const last = addDaysToDate(day, DASH_DAYS_AHEAD);
  const timed = comingUpTasks(tasks, day, last, now);
  const timedKey = timed.map((t) => `${t.id}:${t.dueOn}:${t.dueAt}:${t.title}:${t.owner}`).join("|");
  const rows = useMemo(() => {
    const days = byDay(mergeEvents(data.events, data.calendars), day, last);
    const out: Row[] = [];
    for (const d of days) {
      const events = d.day === day ? upcomingOn(days, day, now) : d.items;
      const dayTasks = timed
        .filter((t) => t.dueOn === d.day)
        .sort((a, b) => a.dueAt!.localeCompare(b.dueAt!) || a.createdAt - b.createdAt);
      // Events in their order, with each task placed before the first event that starts after it.
      const merged: Row[] = [];
      let ti = 0;
      for (const item of events) {
        while (ti < dayTasks.length && homeInstant(d.day, dayTasks[ti].dueAt!).getTime() < eventAt(item, d.day)) {
          merged.push({ kind: "task", task: dayTasks[ti++], day: d.day });
        }
        merged.push({ kind: "event", item, day: d.day });
      }
      while (ti < dayTasks.length) merged.push({ kind: "task", task: dayTasks[ti++], day: d.day });

      if (d.day === day) {
        if (merged.length === 0) out.push({ kind: "none", day });
        out.push(...merged);
      } else if (merged.length > 0) {
        out.push({ kind: "head", day: d.day }, ...merged);
      }
    }
    return out;
    // timedKey stands for the tasks, so the list re-measures only when they change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, day, last, now, timedKey]);

  return (
    <section className={`${styles.panel} ${cal.panel}`} aria-labelledby="dash-calendar">
      <h2 id="dash-calendar" className={styles.panelTitle}>
        <span className={cal.title}>
          <Icon name="calendar_month" size={28} className={cal.icon} />
          {brief ? "Today" : "Coming up"}
        </span>
      </h2>
      <FitList
        items={rows}
        keyOf={(r) =>
          r.kind === "event" ? `${r.day}|${r.item.event.key}` : r.kind === "task" ? `task|${r.task.id}` : `${r.kind}|${r.day}`
        }
        className={cal.list}
        moreClassName={styles.more}
        isHeading={(r) => r.kind === "head"}
        moreText={(n) => `and ${n} more this week`}
        render={(r) => {
          if (r.kind === "head") return <span className={cal.head}>{dayLabel(r.day, day)}</span>;
          if (r.kind === "none") return <span className={cal.none}>Nothing more today</span>;
          if (r.kind === "task") {
            const owner = r.task.owner === "both" ? null : personById(viewer, r.task.owner);
            return (
              <span className={cal.taskRow}>
                <span className={cal.taskMark} aria-hidden />
                <span className={cal.body}>
                  <WordClamp className={cal.name} text={r.task.title} lines={3} />
                  <span className={cal.taskTime}>Task · due {timeOfDayText(r.task.dueAt!)}</span>
                </span>
                <span className={styles.badge} style={{ background: owner?.colour ?? OURS_COLOUR }} title={owner?.name ?? "Ours"}>
                  {owner?.badge ?? "Us"}
                </span>
              </span>
            );
          }
          const who = personBadge(viewer, r.item.event, calendars);
          return (
            <span className={r.item.event.tentative ? `${cal.row} ${cal.tentative}` : cal.row}>
              <span className={cal.bar} style={{ background: who.colour, color: who.colour }} aria-hidden />
              <span className={cal.body}>
                <WordClamp className={r.item.event.busy ? cal.busy : cal.name} text={eventTitle(r.item.event)} lines={3} />
                <span className={cal.time}>
                  {itemTime(r.item)}
                  {r.item.event.tentative ? " · maybe" : ""}
                </span>
                <LeaveLine leave={r.item.part === "single" || r.item.part === "first" ? leaveByEvent.get(r.item.event.key) : undefined} now={now} />
              </span>
              <span className={styles.badge} style={{ background: who.colour }} title={who.name}>
                {who.badge}
              </span>
            </span>
          );
        }}
      />
    </section>
  );
}

/** "Leave by 2:35 pm · 25 min drive" under an event, urgent (in the warning colour) from 15 minutes before. */
function LeaveLine({ leave, now }: { leave: Leave | undefined; now: number }) {
  const line = leave ? leaveLine(leave, now) : null;
  if (!line) return null;
  return (
    <span className={line.urgent ? `${cal.leave} ${cal.leaveSoon}` : cal.leave}>
      <Icon name="directions_car" size={22} />
      {line.text}
    </span>
  );
}
