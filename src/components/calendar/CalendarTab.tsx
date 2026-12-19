"use client";

import { useMemo, useState } from "react";
import { dayLabel, mondayOf, personColour } from "@/client/calendar-view";
import { useClock } from "@/client/use-clock";
import { useCalendar } from "@/client/use-calendar";
import { useLeave } from "@/client/use-leave";
import { useSync } from "@/client/sync/react";
import {
  byDay,
  calColourVar,
  eventTitle,
  itemTime,
  mergeEvents,
  type CalEvent,
  type CalendarInfo,
  type DayItem,
} from "@/shared/calendar";
import { leaveLine, type Leave } from "@/shared/leave";
import { addDaysToDate, homeDate } from "@/shared/time";
import { Icon } from "../Icon";
import { PendingEvents } from "../PendingEvents";
import { WeekendList } from "../WeekendList";
import ui from "../ui.module.css";
import type { FlightView } from "@/shared/flights";
import { EventSheet, type SheetTarget } from "./EventSheet";
import { FlightLine } from "./FlightSection";
import styles from "./calendar.module.css";

export type CalendarMode = "agenda" | "week" | "weekend";
const MODE_LABEL: Record<CalendarMode, string> = { agenda: "Agenda", week: "Week", weekend: "What's on" };
const AGENDA_DAYS = 56;

/**
 * The phone's Calendar tab: everyone's calendars merged, each event barred in
 * its person's colour with a dot for its calendar. Agenda lists the next eight
 * weeks' days that have something on; Week shows Monday to Sunday, empty days
 * included; What's on lists events from the newsletters. Tap an event to see it, or change it if it's on a calendar someone
 * can write to; New event adds one.
 */
export function CalendarTab({ onSettings, initialMode = "agenda" }: { onSettings: () => void; initialMode?: CalendarMode }) {
  const { viewer } = useSync();
  const now = useClock(60_000);
  const today = now ? homeDate(now) : null;
  const [mode, setMode] = useState<CalendarMode>(initialMode);
  const [weekOf, setWeekOf] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetTarget | null>(null);

  const monday = weekOf ?? (today ? mondayOf(today) : null);
  const from = mode === "week" ? monday : today;
  const to = from ? addDaysToDate(from, mode === "week" ? 6 : AGENDA_DAYS - 1) : null;
  const { data, failed, refresh } = useCalendar(from, to);

  const calendars = useMemo(() => new Map((data?.calendars ?? []).map((c) => [c.key, c])), [data]);
  const days = useMemo(() => (data && from && to ? byDay(mergeEvents(data.events, data.calendars), from, to) : []), [data, from, to]);
  const connected = (data?.calendars.length ?? 0) > 0;
  // Leave now: the next event with a place to drive to.
  const [next] = useLeave(connected);

  if (!today || !from || !to) return null;

  return (
    <>
      <PendingEvents onAdd={(s) => setSheet({ kind: "suggestion", suggestion: s })} />
      <div className={styles.bar}>
        <div className={ui.chips} role="group" aria-label="Show">
          {(["agenda", "week", "weekend"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} className={mode === m ? ui.chipOn : ui.chip} onClick={() => setMode(m)}>
              {MODE_LABEL[m]}
            </button>
          ))}
        </div>
        <button type="button" className={ui.button} aria-label="New event" onClick={() => setSheet({ kind: "new", day: mode === "week" && monday && monday > today ? monday : today })}>
          <Icon name="add" size={18} />
          New
        </button>
      </div>

      {mode === "week" && monday && (
        <div className={styles.bar}>
          <button type="button" className={ui.iconButton} aria-label="Previous week" onClick={() => setWeekOf(addDaysToDate(monday, -7))}>
            <Icon name="chevron_left" />
          </button>
          <span className={styles.weekLabel}>
            {weekRange(monday)}
            {monday !== mondayOf(today) && (
              <>
                {" · "}
                <button type="button" className={ui.link} onClick={() => setWeekOf(null)}>
                  This week
                </button>
              </>
            )}
          </span>
          <button type="button" className={ui.iconButton} aria-label="Next week" onClick={() => setWeekOf(addDaysToDate(monday, 7))}>
            <Icon name="chevron_right" />
          </button>
        </div>
      )}

      {mode === "weekend" && <WeekendList />}

      {mode !== "weekend" && data && !connected && (
        <div className={ui.empty}>
          <Icon name="calendar_month" className={ui.emptyIcon} />
          <p className={ui.emptyTitle}>No calendars yet</p>
          <p className={ui.emptyText}>Connect a Google account in Settings, or add a calendar by its private link.</p>
          <button type="button" className={ui.button} onClick={onSettings}>
            Go to Settings
          </button>
        </div>
      )}
      {!data && failed && <p className={ui.hint}>Couldn&apos;t load the calendar. It will try again shortly.</p>}

      {mode !== "weekend" &&
        connected &&
        days
          .filter((d) => mode === "week" || d.items.length > 0)
          .map((d) => (
            <section key={d.day} className={styles.day} aria-label={dayLabel(d.day, today)}>
              <h2 className={d.day === today ? styles.dayHeadToday : styles.dayHead}>{dayLabel(d.day, today)}</h2>
              {d.items.length === 0 ? (
                <p className={styles.nothing}>Nothing on</p>
              ) : (
                <div className={ui.card}>
                  {d.items.map((item) => (
                    <EventLine
                      key={item.event.key}
                      item={item}
                      colour={personColour(viewer, item.event, calendars)}
                      calendar={calendars.get(item.event.calendarKey)}
                      onOpen={() => setSheet({ kind: "event", event: item.event })}
                      leave={next && next.eventKey === item.event.key && (item.part === "single" || item.part === "first") ? next : undefined}
                      flights={item.part === "single" || item.part === "first" ? data?.flights : undefined}
                      now={now ?? 0}
                    />
                  ))}
                </div>
              )}
            </section>
          ))}
      {connected && mode === "agenda" && days.every((d) => d.items.length === 0) && (
        <p className={styles.nothing}>Nothing in the next eight weeks.</p>
      )}

      {sheet && (
        <EventSheet
          // The event as last loaded, so a flight number changed here shows at once.
          target={sheet.kind === "event" ? { ...sheet, event: data?.events.find((e) => e.key === sheet.event.key) ?? sheet.event } : sheet}
          calendars={calendars}
          flights={data?.flights ?? []}
          onFlightChanged={refresh}
          onClose={() => setSheet(null)}
          onSaved={() => {
            setSheet(null);
            refresh();
          }}
        />
      )}
    </>
  );
}

function weekRange(monday: string): string {
  const f = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-NZ", { ...o, timeZone: "UTC" });
  return `${f(monday, { day: "numeric", month: "short" })} to ${f(addDaysToDate(monday, 6), { day: "numeric", month: "short" })}`;
}

export function EventLine({
  item,
  colour,
  calendar,
  onOpen,
  leave,
  flights,
  now = 0,
}: {
  item: DayItem;
  colour: string;
  calendar: CalendarInfo | undefined;
  onOpen: () => void;
  leave?: Leave;
  /** The calendar's flights: the event's status shows under it (first day only). */
  flights?: FlightView[];
  now?: number;
}) {
  const e: CalEvent = item.event;
  const go = leave ? leaveLine(leave, now) : null;
  return (
    <button type="button" className={e.tentative ? `${styles.event} ${styles.tentative}` : styles.event} onClick={onOpen}>
      <span className={styles.personBar} style={{ background: colour, color: colour }} aria-hidden />
      <span className={styles.eventBody}>
        <span className={e.busy ? styles.busyTitle : styles.eventTitle}>{eventTitle(e)}</span>
        <span className={styles.eventMeta}>
          {calendar && <span className={styles.dot} style={{ background: calColourVar(calendar.colour) }} aria-hidden />}
          <span>{itemTime(item)}</span>
          {e.location && <span>· {e.location}</span>}
          {e.tentative && <span className={styles.maybe}>Maybe</span>}
        </span>
        {go && (
          <span className={go.urgent ? `${styles.leave} ${styles.leaveSoon}` : styles.leave}>
            <Icon name="directions_car" size={18} />
            {go.text}
          </span>
        )}
        {flights && <FlightLine event={e} flights={flights} now={now} />}
      </span>
    </button>
  );
}
