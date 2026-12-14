import { clockText, type CalEvent } from "./calendar";
import { homeDate } from "./time";

/**
 * Leave now (Step 3): for the next calendar events with a place to drive to,
 * the drive time with traffic from home and the time to leave by. The server
 * works these out (src/server/leave.ts) through the drive-time module; the
 * kitchen screen, the morning brief and the phone's calendar show them.
 */

export type Leave = {
  /** The event, by its merged key (as the screens list it). */
  eventKey: string;
  start: number;
  /** The drive from home, with traffic where Google gives it. */
  driveSeconds: number;
  /** Leave home by this time: the start, less the drive and LEAVE_BUFFER_MS, to the minute before. */
  leaveBy: number;
  source: "google" | "standin";
};

export type LeaveResponse = {
  leave: Leave[];
  /** The kitchen screen in guest mode: nothing to show. */
  hidden?: boolean;
  /** No home location set in Settings, so no drive can be worked out. */
  noHome?: boolean;
  /** No drive times at all: no Routes key, and not the stand-in. */
  noProvider?: boolean;
};

/** Time to park and walk in. */
export const LEAVE_BUFFER_MS = 5 * 60_000;
/** Drive times are fetched only for events starting within this long (the Routes key has a small daily cap). */
export const LEAVE_LOOKAHEAD_MS = 3 * 60 * 60_000;
/** At most this many events get a drive time (each costs a Routes request). */
export const LEAVE_MAX = 3;
/** From this long before the leave-by time, it is shown as urgent. */
export const LEAVE_SOON_MS = 15 * 60_000;

/** Places that are not somewhere to drive: video calls, links, phone calls. */
const ONLINE = /(https?:\/\/|www\.|\bzoom\b|google meet|meet\.google|microsoft teams|teams meeting|teams\.microsoft|webex|skype|whereby|facetime|\bonline\b|\bvirtual\b|\bphone call\b|^phone$|^tbc$|^tba$)/i;

export function looksOnline(location: string): boolean {
  return ONLINE.test(location.trim());
}

/**
 * The events to work out drive times for: timed (not all-day), not Busy, with
 * a place that is not a video call, starting after `now` and within the
 * lookahead (3 hours), soonest first, the same place and time only once, at most LEAVE_MAX.
 * `events` should already be merged (mergeEvents), as the screens show them.
 */
export function leaveCandidates(events: CalEvent[], now: number): CalEvent[] {
  const seen = new Set<string>();
  return events
    .filter((e) => !e.allDay && !e.busy && e.location?.trim() && !looksOnline(e.location) && e.start > now && e.start <= now + LEAVE_LOOKAHEAD_MS)
    .sort((a, b) => a.start - b.start || a.key.localeCompare(b.key))
    .filter((e) => {
      const id = `${e.start}|${e.location!.trim().toLowerCase()}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .slice(0, LEAVE_MAX);
}

/** When to ask Google about the traffic for: about when they will set off, and never in the past. */
export function departGuess(start: number, now: number): number {
  return Math.max(now, start - 45 * 60_000);
}

export function leaveByFor(start: number, driveSeconds: number): number {
  const t = start - driveSeconds * 1000 - LEAVE_BUFFER_MS;
  return Math.floor(t / 60_000) * 60_000;
}

/** "25 min", "1 hr", "1 hr 10 min". */
export function driveText(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

/**
 * The line shown under the event: "Leave by 2:35 pm · 25 min drive", or
 * "Leave now · 25 min drive" once the time has come. Urgent from
 * LEAVE_SOON_MS before. Null once the event has started.
 */
export function leaveLine(l: Leave, now: number): { text: string; urgent: boolean } | null {
  if (now >= l.start) return null;
  const drive = `${driveText(l.driveSeconds)} drive`;
  if (now >= l.leaveBy) return { text: `Leave now · ${drive}`, urgent: true };
  return { text: `Leave by ${clockText(l.leaveBy)} · ${drive}`, urgent: l.leaveBy - now <= LEAVE_SOON_MS };
}

/** Which leave-by times a kitchen screen shows: the next event's, or in the morning brief each of today's. */
export function leaveToShow(leave: Leave[], brief: boolean, today: string | null): Leave[] {
  if (brief && today) return leave.filter((l) => homeDate(l.start) === today);
  return leave.slice(0, 1);
}
