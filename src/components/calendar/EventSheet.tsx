"use client";

import { useState } from "react";
import { format } from "date-fns";
import { personName } from "@/client/calendar-view";
import { OURS_COLOUR, people } from "@/client/people";
import { useSync } from "@/client/sync/react";
import { useClock } from "@/client/use-clock";
import { clockText, eventSpan, eventTitle, OURS, rangeText, type CalEvent, type CalendarInfo } from "@/shared/calendar";
import type { FlightView } from "@/shared/flights";
import type { Suggestion } from "@/shared/sync/types";
import { homeDate, inHome } from "@/shared/time";
import { Icon } from "../Icon";
import { Switch } from "../PrayerPanel";
import { Sheet } from "../Sheet";
import ui from "../ui.module.css";
import lists from "../lists.module.css";
import styles from "./calendar.module.css";
import { FlightSection } from "./FlightSection";

export type SheetTarget =
  | { kind: "new"; day: string }
  | { kind: "event"; event: CalEvent }
  | { kind: "suggestion"; suggestion: Suggestion };

type Form = {
  title: string;
  forWhom: string;
  allDay: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  location: string;
};

const hhmm = (ms: number) => format(inHome(ms), "HH:mm");

function initial(target: SheetTarget, me: string | null): Form {
  if (target.kind === "event") {
    const e = target.event;
    const [first, last] = eventSpan(e);
    return {
      title: e.title ?? "",
      forWhom: e.forWhom ?? OURS,
      allDay: e.allDay,
      startDate: first,
      endDate: e.allDay ? last : homeDate(e.end),
      startTime: e.allDay ? "09:00" : hhmm(e.start),
      endTime: e.allDay ? "10:00" : hhmm(e.end),
      location: e.location ?? "",
    };
  }
  if (target.kind === "suggestion") {
    const p = target.suggestion.payload;
    const start = Date.parse(p.startsAt);
    const end = Date.parse(p.endsAt);
    return {
      title: p.title,
      forWhom: target.suggestion.createdBy ?? me ?? OURS,
      allDay: p.allDay,
      startDate: homeDate(start),
      endDate: p.allDay ? homeDate(start) : homeDate(end),
      startTime: p.allDay ? "09:00" : hhmm(start),
      endTime: p.allDay ? "10:00" : hhmm(end),
      location: p.location ?? "",
    };
  }
  // The next whole hour, for an hour.
  const now = inHome(Date.now());
  const h = Math.min(now.getHours() + 1, 22);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    title: "",
    forWhom: me ?? OURS,
    allDay: false,
    startDate: target.day,
    endDate: target.day,
    startTime: `${pad(h)}:00`,
    endTime: `${pad(h + 1)}:00`,
    location: "",
  };
}

const ERRORS: Record<string, string> = {
  no_calendar: "There's no calendar for that yet. In Settings, choose a calendar for new events, or mark the family calendar.",
  not_writable: "Nobody's Google account can change that calendar. In Settings, choose a calendar you can edit.",
  reconnect: "Google stopped accepting the connection to that calendar. Reconnect it in Settings.",
  google: "Google didn't take that change. Try again in a moment.",
  not_found: "That event has gone. It may have been deleted in Google.",
};

/**
 * One event: details for anyone, and a form when it can be changed (or for a
 * new event or a quick-add suggestion). Changing a repeating event changes that
 * occurrence only. Busy events and ICS calendars are read-only.
 */
export function EventSheet({
  target,
  calendars,
  flights = [],
  onFlightChanged,
  onClose,
  onSaved,
}: {
  target: SheetTarget;
  calendars: Map<string, CalendarInfo>;
  /** The calendar's flights, for the event's Flight part. */
  flights?: FlightView[];
  onFlightChanged?: () => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { viewer } = useSync();
  const me = viewer?.kind === "user" ? viewer.userId : null;
  const [form, setForm] = useState<Form>(() => initial(target, me));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const editable = target.kind !== "event" || target.event.editable;
  const now = useClock(60_000) ?? 0;

  const flight =
    target.kind === "event" ? <FlightSection event={target.event} flights={flights} now={now} onChanged={() => onFlightChanged?.()} /> : null;
  if (target.kind === "event" && !editable) return <EventDetails event={target.event} calendars={calendars} onClose={onClose} flight={flight} />;

  const valid =
    form.title.trim() !== "" &&
    form.endDate >= form.startDate &&
    (form.allDay || form.endDate > form.startDate || form.endTime >= form.startTime);

  async function send(method: "POST" | "PATCH" | "DELETE") {
    setBusy(true);
    setError(null);
    const event = {
      title: form.title.trim(),
      allDay: form.allDay,
      startDate: form.startDate,
      endDate: form.endDate,
      startTime: form.allDay ? null : form.startTime,
      endTime: form.allDay ? null : form.endTime,
      location: form.location.trim() || null,
      forWhom: form.forWhom,
    };
    const body =
      method === "DELETE"
        ? { key: target.kind === "event" ? target.event.key : "" }
        : method === "PATCH"
          ? { key: target.kind === "event" ? target.event.key : "", event }
          : { event, ...(target.kind === "suggestion" ? { suggestionId: target.suggestion.id } : {}) };
    try {
      const res = await fetch("/api/calendar/events", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && json.ok) onSaved();
      else setError(ERRORS[json.error ?? ""] ?? "Couldn't save that. Check the details and try again.");
    } catch {
      setError("No connection. Try again when you're back online.");
    } finally {
      setBusy(false);
    }
  }

  const choices = [
    ...people(viewer).map((p) => ({ value: p.id, label: p.isMe ? `${p.name} (me)` : p.name, colour: p.colour })),
    { value: OURS, label: "Ours", colour: OURS_COLOUR },
  ];
  const isEdit = target.kind === "event";
  const recurring = isEdit && target.event.recurring;

  return (
    <Sheet title={isEdit ? "Edit event" : target.kind === "suggestion" ? "Add to the calendar" : "New event"} onClose={onClose}>
      <form
        className={lists.form}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !busy) void send(isEdit ? "PATCH" : "POST");
        }}
      >
        {error && (
          <div className={ui.bannerError} role="alert">
            <Icon name="error" className={ui.bannerIcon} />
            <p>{error}</p>
          </div>
        )}
        <label className={ui.field}>
          What
          <input name="title" className={form.title.trim() ? ui.input : ui.inputInvalid} value={form.title} onChange={(e) => set({ title: e.target.value })} autoCapitalize="sentences" />
        </label>
        <div className={ui.field}>
          Who it&apos;s for
          <div className={ui.chips} role="radiogroup" aria-label="Who it's for">
            {choices.map((c) => (
              <button key={c.value} type="button" role="radio" aria-checked={form.forWhom === c.value} className={form.forWhom === c.value ? ui.chipOn : ui.chip} onClick={() => set({ forWhom: c.value })}>
                <span className={lists.swatch} style={{ background: c.colour }} aria-hidden />
                {c.label}
              </button>
            ))}
          </div>
          {!isEdit && (
            <span className={ui.hint}>{form.forWhom === OURS ? "Goes in the family calendar." : `Goes in ${personName(viewer, form.forWhom)}'s calendar for new events.`}</span>
          )}
        </div>
        <div className={styles.switchLine}>
          All day
          <Switch label="All day" on={form.allDay} onChange={(v) => set({ allDay: v })} />
        </div>
        <div className={styles.row2}>
          <label className={ui.field}>
            {form.allDay ? "From" : "Starts"}
            <input type="date" className={ui.input} value={form.startDate} onChange={(e) => set({ startDate: e.target.value, endDate: e.target.value > form.endDate ? e.target.value : form.endDate })} />
          </label>
          {!form.allDay && (
            <label className={ui.field}>
              At
              <input type="time" className={ui.input} value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} />
            </label>
          )}
        </div>
        <div className={styles.row2}>
          <label className={ui.field}>
            {form.allDay ? "To" : "Ends"}
            <input type="date" className={ui.input} min={form.startDate} value={form.endDate} onChange={(e) => set({ endDate: e.target.value })} />
          </label>
          {!form.allDay && (
            <label className={ui.field}>
              At
              <input type="time" className={ui.input} value={form.endTime} onChange={(e) => set({ endTime: e.target.value })} />
            </label>
          )}
        </div>
        <label className={ui.field}>
          Where (optional)
          <input name="location" className={ui.input} value={form.location} onChange={(e) => set({ location: e.target.value })} />
        </label>
        {recurring && <p className={ui.hint}>This repeats. Changes here apply to this one only; change the whole series in Google Calendar.</p>}
        <div className={ui.sheetActions}>
          {isEdit ? (
            <button type="button" className={ui.danger} disabled={busy} onClick={() => void send("DELETE")}>
              <Icon name="delete" size={18} />
              {recurring ? "Delete this one" : "Delete"}
            </button>
          ) : (
            <span />
          )}
          <button type="submit" className={ui.button} disabled={!valid || busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
      {flight}
    </Sheet>
  );
}

function EventDetails({ event: e, calendars, onClose, flight }: { event: CalEvent; calendars: Map<string, CalendarInfo>; onClose: () => void; flight: React.ReactNode }) {
  const { viewer } = useSync();
  const cal = calendars.get(e.calendarKey);
  const [first, last] = eventSpan(e);
  const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-NZ", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const when = e.allDay
    ? first === last
      ? `${day(first)}, all day`
      : `${day(first)} to ${day(last)}`
    : first === last
      ? `${day(first)}, ${rangeText(e.start, e.end)}`
      : `${day(first)} ${clockText(e.start)} to ${day(last)} ${clockText(e.end)}`;
  return (
    <Sheet title={eventTitle(e)} onClose={onClose}>
      <div className={styles.detail}>
        <span>{when}</span>
        {e.location && <span>{e.location}</span>}
        {cal && (
          <span className={ui.hint}>
            {cal.name} · {personName(viewer, e.forWhom ?? cal.owner)}
            {e.tentative ? " · Maybe" : ""}
          </span>
        )}
        <p className={ui.hint}>
          {e.busy ? "Shown as Busy: only the time is shared." : "This calendar can't be changed from Home OS. Change it in its own app."}
        </p>
        {flight}
      </div>
    </Sheet>
  );
}
