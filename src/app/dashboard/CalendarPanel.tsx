"use client";

import { useMemo, useState, type MouseEvent } from "react";
import { dayLabel, personBadge } from "@/client/calendar-view";
import { comingUpDays, OVERLAY_DAYS_AHEAD, PANEL_DAYS_AHEAD, rowKey, type ComingUpRow } from "@/client/coming-up";
import { timeOfDayText } from "@/client/lists";
import { OURS_COLOUR, personById } from "@/client/people";
import { FitList } from "@/components/FitList";
import { Icon } from "@/components/Icon";
import { WordClamp } from "@/components/WordClamp";
import { eventTitle, itemTime, type CalendarInfo, type EventsResponse } from "@/shared/calendar";
import { leaveLine, type Leave } from "@/shared/leave";
import type { Task, Viewer } from "@/shared/sync/types";
import styles from "./dashboard.module.css";
import cal from "./calendar.module.css";

type PanelRow = ComingUpRow | { kind: "head"; day: string } | { kind: "none"; day: string };

type Props = {
  data: EventsResponse;
  /** Every task this screen holds, by id, as the sync keeps them. */
  tasks: Record<string, Task>;
  day: string;
  now: number;
  viewer: Viewer | null;
  /** Leave-by times for the events that have them (src/shared/leave.ts). */
  leave?: Leave[];
};

/** The days to show, worked out again only when something in them changes (today's drop off as they pass). */
function useDays({ data, tasks, day, now }: Props, daysAhead: number) {
  const minute = Math.floor(now / 60_000);
  // `now` moves every second; to the minute is enough, since events and tasks are timed to the minute.
  return useMemo(() => comingUpDays(data, Object.values(tasks), day, daysAhead, minute * 60_000), [data, tasks, day, daysAhead, minute]);
}

/**
 * Today and the days ahead on the kitchen screen: everyone's calendars merged,
 * plus shared tasks that have a time, each with who it is for. Today shows what
 * is still to come. Days follow as far as the space allows; how many more there
 * are this week is in the heading ("Coming up +14 this week"), so no row is
 * spent on it. Every title is one line here, with an ellipsis; the overlay has
 * them in full. In the morning brief it is titled Today. A tap anywhere opens the overlay.
 */
export function CalendarPanel({ brief, onOpen, ...props }: Props & { brief: boolean; onOpen: () => void }) {
  const { day, now, viewer, data, leave = [] } = props;
  const days = useDays(props, PANEL_DAYS_AHEAD);
  const calendars = useMemo(() => new Map(data.calendars.map((c) => [c.key, c])), [data]);
  const rows = useMemo(
    () =>
      days.flatMap((d): PanelRow[] => {
        if (d.day !== day) return [{ kind: "head", day: d.day }, ...d.rows];
        return d.rows.length > 0 ? d.rows : [{ kind: "none", day }];
      }),
    [days, day],
  );
  const [hidden, setHidden] = useState(0);
  const openUnlessButton = (e: MouseEvent) => {
    if (!(e.target as Element).closest("button")) onOpen();
  };

  return (
    <section className={styles.panel} aria-labelledby="dash-calendar" onClick={openUnlessButton}>
      <h2 id="dash-calendar" className={styles.panelTitle}>
        <button type="button" className={styles.panelOpen} onClick={onOpen}>
          <Icon name="calendar_month" size={28} className={styles.iconCalendar} />
          <span className={styles.titleText}>{brief ? "Today" : "Coming up"}</span>
          {hidden > 0 && <span className={styles.moreHead}>+{hidden} this week</span>}
          <Icon name="open_in_full" size={20} className={styles.openIcon} label="Show the next 14 days" />
        </button>
      </h2>
      <FitList
        items={rows}
        keyOf={(r) => (r.kind === "head" || r.kind === "none" ? `${r.kind}|${r.day}` : rowKey(r))}
        className={cal.list}
        isHeading={(r) => r.kind === "head"}
        onHidden={setHidden}
        render={(r) => {
          if (r.kind === "head") return <span className={cal.head}>{dayLabel(r.day, day)}</span>;
          if (r.kind === "none") return <span className={cal.none}>Nothing more today</span>;
          return <Row row={r} viewer={viewer} calendars={calendars} leave={leave} now={now} oneLine />;
        }}
      />
    </section>
  );
}

/** The overlay's contents: the next 14 days under day headings, in full. To read only, as on the panel. */
export function ComingUpList(props: Props) {
  const { day, now, viewer, data, leave = [] } = props;
  const days = useDays(props, OVERLAY_DAYS_AHEAD);
  const calendars = useMemo(() => new Map(data.calendars.map((c) => [c.key, c])), [data]);
  return (
    <>
      {days.map((d) => (
        <section key={d.day} aria-label={dayLabel(d.day, day)}>
          <h3 className={cal.sheetDay}>{dayLabel(d.day, day)}</h3>
          {d.rows.length === 0 ? (
            <p className={cal.none}>Nothing more today</p>
          ) : (
            <ul className={styles.sheetList}>
              {d.rows.map((r) => (
                <li key={rowKey(r)}>
                  <Row row={r} viewer={viewer} calendars={calendars} leave={leave} now={now} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
      {days.length === 1 && <p className={cal.none}>Nothing else in the next 14 days</p>}
    </>
  );
}

/** One event or timed task: on the panel the title is one line (`oneLine`), in the overlay it is whole. */
function Row({
  row: r,
  viewer,
  calendars,
  leave,
  now,
  oneLine = false,
}: {
  row: ComingUpRow;
  viewer: Viewer | null;
  calendars: Map<string, CalendarInfo>;
  leave: Leave[];
  now: number;
  oneLine?: boolean;
}) {
  const title = (className: string, text: string) =>
    oneLine ? <WordClamp className={className} text={text} lines={1} /> : <span className={className}>{text}</span>;
  if (r.kind === "task") {
    const owner = r.task.owner === "both" ? null : personById(viewer, r.task.owner);
    return (
      <span className={cal.taskRow}>
        <span className={cal.taskMark} aria-hidden />
        <span className={cal.body}>
          {title(cal.name, r.task.title)}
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
        {title(r.item.event.busy ? cal.busy : cal.name, eventTitle(r.item.event))}
        <span className={cal.time}>
          {itemTime(r.item)}
          {r.item.event.tentative ? " · maybe" : ""}
        </span>
        <LeaveLine leave={r.item.part === "single" || r.item.part === "first" ? leave.find((l) => l.eventKey === r.item.event.key) : undefined} now={now} />
      </span>
      <span className={styles.badge} style={{ background: who.colour }} title={who.name}>
        {who.badge}
      </span>
    </span>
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
