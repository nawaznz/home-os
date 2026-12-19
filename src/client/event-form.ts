import { format } from "date-fns";
import { eventSpan, OURS, type CalEvent, type CalendarInfo } from "@/shared/calendar";
import type { Suggestion } from "@/shared/sync/types";
import { homeDate, inHome } from "@/shared/time";
import { eventOwner } from "./calendar-view";

export type SheetTarget =
  | { kind: "new"; day: string }
  | { kind: "event"; event: CalEvent }
  | { kind: "suggestion"; suggestion: Suggestion };

export type EventForm = {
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

/** What the event sheet starts with: an event's own details, a quick-add suggestion's, or a new hour-long event. */
export function eventForm(target: SheetTarget, me: string | null, calendars: Map<string, Pick<CalendarInfo, "owner">>, now = Date.now()): EventForm {
  if (target.kind === "event") {
    const e = target.event;
    const [first, last] = eventSpan(e);
    return {
      title: e.title ?? "",
      // An event Home OS didn't make is its calendar owner's (as the agenda shows it), never Ours by default:
      // saving writes this back to Google.
      forWhom: eventOwner(e, calendars),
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
  const local = inHome(now);
  const h = Math.min(local.getHours() + 1, 22);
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
