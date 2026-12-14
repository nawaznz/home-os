import { OURS, type CalEvent, type CalendarInfo } from "@/shared/calendar";
import type { Viewer } from "@/shared/sync/types";
import { addDaysToDate } from "@/shared/time";
import { OURS_COLOUR, people } from "./people";

/** The colour of the person an event belongs to: who it's for if Home OS made it, else its calendar's owner. */
export function personColour(viewer: Viewer | null, e: CalEvent, calendars: Map<string, CalendarInfo>): string {
  const who = e.forWhom ?? calendars.get(e.calendarKey)?.owner ?? OURS;
  if (who === OURS) return OURS_COLOUR;
  return people(viewer).find((p) => p.id === who)?.colour ?? OURS_COLOUR;
}

export function personName(viewer: Viewer | null, who: string): string {
  if (who === OURS) return "Ours";
  return people(viewer).find((p) => p.id === who)?.name ?? "Ours";
}

/** "Today", "Tomorrow", "Wed 16 Dec". */
export function dayLabel(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDaysToDate(today, 1)) return "Tomorrow";
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

/** Monday of the week a date is in. */
export function mondayOf(day: string): string {
  const w = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addDaysToDate(day, -((w + 6) % 7));
}
