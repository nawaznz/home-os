/**
 * The household's merged calendar, as the server sends it and the screens show
 * it. Every calendar either adult connects is shared with the household with
 * full details, unless its privacy is "Busy" or Google marks an event private.
 * Times are epoch milliseconds; all-day events use local dates instead. All of
 * it is shown in Pacific/Auckland, wherever the event was made.
 */
import type { FlightView } from "./flights";
import { addDaysToDate, homeDate, inHome } from "./time";

/** Who a calendar belongs to on screen: an adult's user id, or "ours". */
export type CalendarOwner = string;
export const OURS = "ours";

/** Colours a calendar can have (a dot beside its events); the bar is the owner's colour. */
export const CAL_COLOURS = ["blue", "green", "orange", "red", "purple", "teal", "pink", "grey"] as const;
export type CalColour = (typeof CAL_COLOURS)[number];
export const calColourVar = (c: string) => `var(--colour-cal-${(CAL_COLOURS as readonly string[]).includes(c) ? c : "grey"})`;

const PALETTE_HEX: Record<CalColour, string> = {
  blue: "#3f6fe0",
  green: "#2f8f5b",
  orange: "#e07b1f",
  red: "#d23a4b",
  purple: "#8a4fd0",
  teal: "#16908f",
  pink: "#d0508f",
  grey: "#7a7f84",
};

/** The palette colour nearest a Google calendar colour (#rrggbb), for a sensible first choice. */
export function nearestCalColour(hex: string | null | undefined): CalColour {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return "blue";
  const [r, g, b] = rgb(hex);
  let best: CalColour = "blue";
  let bestD = Infinity;
  for (const c of CAL_COLOURS) {
    const [R, G, B] = rgb(PALETTE_HEX[c]);
    const d = (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2;
    if (d < bestD) [best, bestD] = [c, d];
  }
  return best;
}

export type Privacy = "full" | "busy";

/** A calendar as the screens know it. */
export type CalendarInfo = {
  key: string;
  name: string;
  owner: CalendarOwner;
  colour: CalColour;
  family: boolean;
};

export type CalEvent = {
  /** `${calendarKey}|${eventId}`: one event on one calendar, however many accounts can reach it. */
  key: string;
  calendarKey: string;
  eventId: string;
  /** Google's iCalUID: the same invitation on two calendars shares it. */
  icalUid: string | null;
  allDay: boolean;
  /** Timed events: start and end instants. All-day: midnight of startDate and endDate in Auckland. */
  start: number;
  end: number;
  /** All-day events only: local dates, end exclusive (a one-day event on the 5th ends on the 6th). */
  startDate: string | null;
  endDate: string | null;
  /** Null when the event shows as Busy (a Busy calendar, or private in Google). */
  title: string | null;
  location: string | null;
  busy: boolean;
  /** The adult said "maybe", or the event itself is tentative. */
  tentative: boolean;
  /** Who the event is for, when Home OS made it: a user id or "ours". */
  forWhom: string | null;
  /** Someone in the household can change it from Home OS (a Google calendar they can write to, not Busy). */
  editable: boolean;
  /** One occurrence of a repeating event. */
  recurring: boolean;
  /** Flight numbers for a timed event: typed on a phone (`manual`), else found in its title or notes. An empty list typed means "Not a flight". */
  flight?: { idents: string[]; manual: boolean };
};

export type EventsResponse = {
  events: CalEvent[];
  calendars: CalendarInfo[];
  /** The kitchen screen in guest mode: nothing to show. */
  hidden?: boolean;
  /** When the server last brought the calendars up to date. */
  syncedAt: number | null;
  /** Live status of the flights on these events (src/shared/flights.ts). */
  flights?: FlightView[];
};

/** The Auckland dates an event covers, first and last (inclusive). */
export function eventSpan(e: Pick<CalEvent, "allDay" | "start" | "end" | "startDate" | "endDate">): [string, string] {
  if (e.allDay && e.startDate && e.endDate) {
    const last = addDaysToDate(e.endDate, -1);
    return [e.startDate, last < e.startDate ? e.startDate : last];
  }
  const first = homeDate(e.start);
  // An event ending exactly at midnight doesn't reach the next day.
  const last = homeDate(Math.max(e.start, e.end - 1));
  return [first, last];
}

/**
 * Merges events from every calendar, showing each once: the same calendar and
 * event through two accounts is one key already; the same invitation on two
 * calendars (same iCalUID and start) keeps the family calendar's copy, then a
 * copy with details over a Busy one.
 */
export function mergeEvents(events: CalEvent[], calendars: CalendarInfo[]): CalEvent[] {
  const family = new Set(calendars.filter((c) => c.family).map((c) => c.key));
  const rank = (e: CalEvent) => (family.has(e.calendarKey) ? 0 : 2) + (e.busy ? 1 : 0);
  const byKey = new Map<string, CalEvent>();
  for (const e of events) if (!byKey.has(e.key)) byKey.set(e.key, e);
  const best = new Map<string, CalEvent>();
  const out: CalEvent[] = [];
  for (const e of [...byKey.values()].sort((a, b) => rank(a) - rank(b))) {
    if (!e.icalUid) {
      out.push(e);
      continue;
    }
    const id = `${e.icalUid}|${e.allDay ? e.startDate : e.start}`;
    if (best.has(id)) continue;
    best.set(id, e);
    out.push(e);
  }
  return out.sort(compareEvents);
}

/** All-day first, then by start, then longer first, then title. */
export function compareEvents(a: CalEvent, b: CalEvent): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  return a.start - b.start || b.end - a.end || (a.title ?? "").localeCompare(b.title ?? "");
}

export type DayPart = "single" | "first" | "middle" | "last";
export type DayItem = { event: CalEvent; part: DayPart; dayIndex: number; dayCount: number };
export type AgendaDay = { day: string; items: DayItem[] };

/** Events laid out by Auckland day from `from` to `to` (inclusive); a multi-day event appears on each of its days. */
export function byDay(events: CalEvent[], from: string, to: string): AgendaDay[] {
  const days = new Map<string, DayItem[]>();
  for (let d = from; d <= to; d = addDaysToDate(d, 1)) days.set(d, []);
  for (const e of events) {
    const [first, last] = eventSpan(e);
    const count = daysBetween(first, last) + 1;
    for (let d = first < from ? from : first, guard = 0; d <= last && d <= to && guard < 400; d = addDaysToDate(d, 1), guard++) {
      const index = daysBetween(first, d);
      const part: DayPart = count === 1 ? "single" : index === 0 ? "first" : index === count - 1 ? "last" : "middle";
      days.get(d)?.push({ event: e, part, dayIndex: index, dayCount: count });
    }
  }
  return [...days.entries()].map(([day, items]) => ({ day, items: items.sort((a, b) => itemOrder(a) - itemOrder(b) || compareEvents(a.event, b.event)) }));
}

/** Within a day: all-day and through-the-day parts first, then the rest by start. */
const itemOrder = (i: DayItem) => (i.event.allDay || i.part === "middle" ? 0 : 1);

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** "9:00 am", "12:30 pm", in Auckland. */
export function clockText(ms: number): string {
  const d = inHome(ms);
  const h = d.getHours();
  const m = d.getMinutes();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

/** "9:00 to 10:30 am", "11:00 am to 12:30 pm". */
export function rangeText(start: number, end: number): string {
  const a = clockText(start);
  const b = clockText(end);
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)} to ${b}` : `${a} to ${b}`;
}

/** What to say for an event's time on one of its days. */
export function itemTime(item: DayItem): string {
  const { event: e, part, dayIndex, dayCount } = item;
  if (e.allDay) return dayCount > 1 ? `All day, day ${dayIndex + 1} of ${dayCount}` : "All day";
  if (part === "single") return e.end > e.start ? rangeText(e.start, e.end) : clockText(e.start);
  if (part === "first") return `From ${clockText(e.start)}`;
  if (part === "last") return `Until ${clockText(e.end)}`;
  return `All day, day ${dayIndex + 1} of ${dayCount}`;
}

/** The title to show: Busy events have none. */
export const eventTitle = (e: CalEvent) => (e.busy || !e.title ? "Busy" : e.title);

/** Events still to come or happening at `now` on `day` (Auckland), for the kitchen screen. */
export function upcomingOn(days: AgendaDay[], day: string, now: number): DayItem[] {
  return (days.find((d) => d.day === day)?.items ?? []).filter((i) => i.event.allDay || i.part === "middle" || i.part === "first" || i.event.end > now);
}
