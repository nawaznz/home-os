/**
 * Turns Google and ICS events into calendar_event rows, applying the
 * household's rules:
 *
 * - Events the account's adult declined are left out; cancelled ones too.
 * - Tentative ("maybe", or a tentative event) is kept and marked, for a lighter style.
 * - Busy (the calendar's privacy is Busy, the event is private or confidential
 *   in Google or ICS, or the account can only see free and busy): the title,
 *   place and notes are dropped here and never stored.
 * - Flight numbers ("NZ409") are looked for in a timed event's title and
 *   notes. Only the numbers are kept; the notes themselves never are.
 * - All-day events keep their local dates (end exclusive). Timed events become
 *   instants, whatever zone they were made in, and are shown in Pacific/Auckland.
 */
import { TZDate } from "@date-fns/tz";
import ICAL from "ical.js";
import { detectFlights } from "@/shared/flights";
import { addDaysToDate, HOME_TZ, homeInstant } from "@/shared/time";
import type { GoogleEvent } from "./google";

export type EventRow = {
  eventId: string;
  icalUid: string | null;
  allDay: boolean;
  startsAt: Date;
  endsAt: Date;
  startDate: string | null;
  endDate: string | null;
  title: string | null;
  location: string | null;
  busy: boolean;
  tentative: boolean;
  forWhom: string | null;
  recurring: boolean;
  /** Flight numbers found in a timed, non-Busy event's title or notes; null when none. */
  flightIdents: string[] | null;
};

/** The flight numbers to keep for an event, or null. Busy and all-day events never have any. */
function flightsIn(busy: boolean, allDay: boolean, title: string | undefined | null, notes: string | undefined | null): string[] | null {
  if (busy || allDay) return null;
  const found = detectFlights(title, notes?.slice(0, 20_000));
  return found.length ? found : null;
}

const clip = (s: string | undefined | null, n: number) => {
  const t = s?.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, n) : null;
};

export type GoogleContext = { privacy: "full" | "busy"; role: string };

/** One Google event as a row, or null when it should not show (cancelled, declined, or not a real event). */
export function fromGoogle(e: GoogleEvent, ctx: GoogleContext): EventRow | null {
  if (e.status === "cancelled") return null;
  // Working-location markers are not events anyone attends.
  if (e.eventType === "workingLocation") return null;
  const me = e.attendees?.find((a) => a.self);
  if (me?.responseStatus === "declined") return null;
  if (!e.start || !e.end) return null;

  let allDay: boolean, startsAt: Date, endsAt: Date, startDate: string | null = null, endDate: string | null = null;
  if (e.start.date) {
    allDay = true;
    startDate = e.start.date;
    endDate = e.end.date && e.end.date > e.start.date ? e.end.date : addDaysToDate(e.start.date, 1);
    startsAt = homeInstant(startDate, null);
    endsAt = homeInstant(endDate, null);
  } else if (e.start.dateTime) {
    allDay = false;
    // RFC 3339 with an offset: the instant is exact, whichever zone the event was made in.
    startsAt = new Date(e.start.dateTime);
    endsAt = new Date(e.end.dateTime ?? e.start.dateTime);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) return null;
    if (endsAt < startsAt) endsAt = startsAt;
  } else return null;

  const busy =
    ctx.privacy === "busy" || ctx.role === "freeBusyReader" || e.visibility === "private" || e.visibility === "confidential";
  return {
    eventId: e.id,
    icalUid: e.iCalUID ?? null,
    allDay,
    startsAt,
    endsAt,
    startDate,
    endDate,
    title: busy ? null : clip(e.summary, 300) ?? "(No title)",
    location: busy ? null : clip(e.location, 300),
    busy,
    tentative: e.status === "tentative" || me?.responseStatus === "tentative",
    forWhom: e.extendedProperties?.private?.homeosFor ?? null,
    recurring: !!e.recurringEventId,
    flightIdents: flightsIn(busy, allDay, e.summary, e.description),
  };
}

/** Whether a zone name is one the platform knows (IANA). */
function knownZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * An ICS time as an instant. UTC and zones the file defines are exact. A TZID
 * the file doesn't define is read as an IANA name if it is one; floating times
 * (no zone at all) are read as Auckland time.
 */
function instantOf(t: ICAL.Time, tzid: string | null): number {
  const zone = t.zone;
  if (zone && zone !== ICAL.Timezone.localTimezone && zone.tzid !== "floating") return t.toUnixTime() * 1000;
  const name = tzid && knownZone(tzid) ? tzid : HOME_TZ;
  return new TZDate(t.year, t.month - 1, t.day, t.hour, t.minute, t.second, name).getTime();
}

const dateOf = (t: ICAL.Time) => `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;

/** Repeats walked per event at most (a daily event from years back is walked up to the window). */
const MAX_OCCURRENCES = 20_000;

/**
 * Events in an ICS file overlapping [from, to), repeats expanded and changed
 * occurrences applied. `privacy` is the calendar's privacy level.
 */
export function fromIcs(text: string, from: Date, to: Date, privacy: "full" | "busy"): EventRow[] {
  const root = new ICAL.Component(ICAL.parse(text));
  for (const vtz of root.getAllSubcomponents("vtimezone")) {
    const tz = new ICAL.Timezone(vtz);
    if (tz.tzid && !ICAL.TimezoneService.has(tz.tzid)) ICAL.TimezoneService.register(tz);
  }
  const vevents = root.getAllSubcomponents("vevent");
  const masters = new Map<string, ICAL.Event>();
  const exceptions: ICAL.Event[] = [];
  for (const v of vevents) {
    const ev = new ICAL.Event(v);
    if (ev.isRecurrenceException()) exceptions.push(ev);
    else masters.set(ev.uid, ev);
  }
  for (const exc of exceptions) {
    const master = masters.get(exc.uid);
    if (master) master.relateException(exc);
    else masters.set(`${exc.uid}|${exc.recurrenceId}`, exc);
  }

  const rows: EventRow[] = [];
  const fromMs = from.getTime();
  const toMs = to.getTime();
  const push = (item: ICAL.Event, start: ICAL.Time, end: ICAL.Time, occurrenceId: string | null, recurring: boolean, tzid: string | null) => {
    const status = String(item.component.getFirstPropertyValue("status") ?? "").toUpperCase();
    if (status === "CANCELLED") return;
    const cls = String(item.component.getFirstPropertyValue("class") ?? "").toUpperCase();
    const busy = privacy === "busy" || cls === "PRIVATE" || cls === "CONFIDENTIAL";
    const allDay = start.isDate;
    let startsAt: number, endsAt: number, startDate: string | null = null, endDate: string | null = null;
    if (allDay) {
      startDate = dateOf(start);
      endDate = end && end.isDate && dateOf(end) > startDate ? dateOf(end) : addDaysToDate(startDate, 1);
      startsAt = homeInstant(startDate, null).getTime();
      endsAt = homeInstant(endDate, null).getTime();
    } else {
      startsAt = instantOf(start, tzid);
      endsAt = end ? instantOf(end, tzid) : startsAt;
      if (endsAt < startsAt) endsAt = startsAt;
    }
    if (endsAt <= fromMs && startsAt < fromMs) return;
    if (startsAt >= toMs) return;
    const uid = item.uid || "no-uid";
    rows.push({
      eventId: occurrenceId ? `${uid}|${occurrenceId}` : uid,
      icalUid: item.uid || null,
      allDay,
      startsAt: new Date(startsAt),
      endsAt: new Date(endsAt),
      startDate,
      endDate,
      title: busy ? null : clip(item.summary, 300) ?? "(No title)",
      location: busy ? null : clip(item.location, 300),
      busy,
      tentative: status === "TENTATIVE",
      forWhom: null,
      recurring,
      flightIdents: flightsIn(busy, allDay, item.summary, item.description),
    });
  };

  for (const ev of masters.values()) {
    const tzid = (ev.component.getFirstProperty("dtstart")?.getParameter("tzid") as string | undefined) ?? null;
    if (!ev.startDate) continue;
    if (!ev.isRecurring()) {
      push(ev, ev.startDate, ev.endDate, null, false, tzid);
      continue;
    }
    const it = ev.iterator();
    for (let n = 0, next = it.next(); next && n < MAX_OCCURRENCES; n++, next = it.next()) {
      const details = ev.getOccurrenceDetails(next);
      const startMs = details.startDate.isDate ? homeInstant(dateOf(details.startDate), null).getTime() : instantOf(details.startDate, tzid);
      if (startMs >= toMs) break;
      push(details.item, details.startDate, details.endDate, details.recurrenceId.toString(), true, tzid);
    }
  }
  return rows;
}
