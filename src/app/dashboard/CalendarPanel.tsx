"use client";

import { useMemo } from "react";
import { dayLabel, personColour } from "@/client/calendar-view";
import { FitList } from "@/components/FitList";
import { Icon } from "@/components/Icon";
import { byDay, eventTitle, itemTime, mergeEvents, upcomingOn, type DayItem, type EventsResponse } from "@/shared/calendar";
import type { Viewer } from "@/shared/sync/types";
import { addDaysToDate } from "@/shared/time";
import styles from "./dashboard.module.css";
import cal from "./calendar.module.css";

/** Days after today the kitchen screen shows. */
export const DASH_DAYS_AHEAD = 3;

type Row = { kind: "head"; day: string } | { kind: "event"; item: DayItem; day: string } | { kind: "none"; day: string };

/**
 * Today and the next few days on the kitchen screen, everyone's calendars
 * merged and each event barred in its person's colour. Today shows what's
 * still to come. Rows that don't fit become "and N more". In the morning
 * brief it is first and titled Today.
 */
export function CalendarPanel({
  data,
  day,
  now,
  viewer,
  brief,
}: {
  data: EventsResponse;
  day: string;
  now: number;
  viewer: Viewer | null;
  brief: boolean;
}) {
  const calendars = useMemo(() => new Map(data.calendars.map((c) => [c.key, c])), [data]);
  const rows = useMemo(() => {
    const days = byDay(mergeEvents(data.events, data.calendars), day, addDaysToDate(day, DASH_DAYS_AHEAD));
    const out: Row[] = [];
    const today = upcomingOn(days, day, now);
    if (today.length === 0) out.push({ kind: "none", day });
    for (const item of today) out.push({ kind: "event", item, day });
    for (const d of days.slice(1)) {
      if (d.items.length === 0) continue;
      out.push({ kind: "head", day: d.day });
      for (const item of d.items) out.push({ kind: "event", item, day: d.day });
    }
    return out;
  }, [data, day, now]);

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
        keyOf={(r) => (r.kind === "event" ? `${r.day}|${r.item.event.key}` : `${r.kind}|${r.day}`)}
        className={cal.list}
        moreClassName={styles.more}
        isHeading={(r) => r.kind === "head"}
        render={(r) =>
          r.kind === "head" ? (
            <span className={cal.head}>{dayLabel(r.day, day)}</span>
          ) : r.kind === "none" ? (
            <span className={cal.none}>Nothing more today</span>
          ) : (
            <span className={r.item.event.tentative ? `${cal.row} ${cal.tentative}` : cal.row}>
              <span className={cal.bar} style={{ background: personColour(viewer, r.item.event, calendars), color: personColour(viewer, r.item.event, calendars) }} aria-hidden />
              <span className={cal.body}>
                <span className={r.item.event.busy ? cal.busy : cal.name}>{eventTitle(r.item.event)}</span>
                <span className={cal.time}>
                  {itemTime(r.item)}
                  {r.item.event.tentative ? " · maybe" : ""}
                </span>
              </span>
            </span>
          )
        }
      />
    </section>
  );
}
