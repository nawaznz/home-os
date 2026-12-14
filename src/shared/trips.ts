import { clockText } from "./prayer";

/**
 * "On my way home": the rules every device and the server share.
 *
 * A trip holds only when it started and when it should arrive. It is over when
 * its adult says they're home or cancels it, or by itself: AUTO_END_MS after
 * the arrival time, or NO_ETA_END_MS after the start when there was no drive
 * time. Nothing has to be written for that: every reader works it out with
 * `tripPhase`.
 */

/** The Android shortcut opens /?action=on-my-way, which starts a trip. */
export const TRIP_ACTION = "on-my-way";

export type TripEnd = "home" | "cancel" | "replaced" | "auto";

export type Trip = {
  id: string;
  userId: string;
  /** Epoch ms. */
  startedAt: number;
  /** Expected arrival (epoch ms), from a traffic-aware drive time; null when there was none. */
  arrivesAt: number | null;
  endedAt: number | null;
  endedBy: Exclude<TripEnd, "auto"> | null;
};

/** A trip with an arrival time counts as over this long after it (they're home, or they forgot to say). */
export const AUTO_END_MS = 10 * 60_000;
/** With no arrival time, a trip counts as over this long after it started. */
export const NO_ETA_END_MS = 2 * 60 * 60_000;
/** Ended trips are still sent for this long, so the kitchen screen can welcome them home. */
export const WELCOME_WINDOW_MS = 5 * 60_000;
/** How long the welcome shows on the kitchen screen. */
export const WELCOME_SHOW_MS = 45_000;
/** Drive times longer than this aren't a drive home: the trip starts without an arrival time. */
export const MAX_DRIVE_MS = 4 * 60 * 60_000;

export type TripPhase =
  | { kind: "driving"; progress: number }
  | { kind: "ended"; at: number; by: TripEnd };

/** Where a trip is at `now`. Progress runs 0 to 1 (1 once the arrival time has passed). */
export function tripPhase(trip: Trip, now: number): TripPhase {
  if (trip.endedAt !== null) return { kind: "ended", at: trip.endedAt, by: trip.endedBy ?? "home" };
  const autoAt = autoEndAt(trip);
  if (now >= autoAt) return { kind: "ended", at: autoAt, by: "auto" };
  return { kind: "driving", progress: progressOf(trip, now) };
}

export function autoEndAt(trip: Pick<Trip, "startedAt" | "arrivesAt">): number {
  return trip.arrivesAt !== null ? trip.arrivesAt + AUTO_END_MS : trip.startedAt + NO_ETA_END_MS;
}

/**
 * Share of the way home. With an arrival time, the share of the time taken.
 * Without one the car creeps along and never quite arrives: 85% at most,
 * half of that after about 15 minutes.
 */
export function progressOf(trip: Pick<Trip, "startedAt" | "arrivesAt">, now: number): number {
  const elapsed = Math.max(0, now - trip.startedAt);
  if (trip.arrivesAt === null) return 0.85 * (1 - Math.exp(-elapsed / (22 * 60_000)));
  const total = trip.arrivesAt - trip.startedAt;
  if (total <= 0) return 1;
  return Math.min(1, elapsed / total);
}

/** Still on the way at `now`. */
export const isDriving = (trip: Trip, now: number) => tripPhase(trip, now).kind === "driving";

/** Just got home (said so, or the arrival time passed): the kitchen screen's welcome. Not a cancel. */
export function welcomeAt(trip: Trip, now: number): number | null {
  const phase = tripPhase(trip, now);
  if (phase.kind !== "ended") return null;
  if (phase.by !== "home" && !(phase.by === "auto" && trip.arrivesAt !== null)) return null;
  return now - phase.at < WELCOME_SHOW_MS ? phase.at : null;
}

/** "home about 5:40" (lower case, for the label under a car). */
export function homeAboutText(arrivesAt: number | null): string {
  return arrivesAt === null ? "on the way home" : `home about ${shortClock(arrivesAt)}`;
}

/** "5:40" with no am or pm: the kitchen screen shows the time of day already. */
export function shortClock(at: number): string {
  return clockText(at).replace(/\s?[ap]m$/i, "");
}

/** What the kitchen screen says when a trip starts. */
export function startAnnouncement(name: string, arrivesAt: number | null): string {
  return arrivesAt === null
    ? `${name} is on the way home.`
    : `${name} is on the way home, arriving about ${clockText(arrivesAt)}.`;
}

/** What it says on arrival, when that is turned on. */
export const arrivalAnnouncement = (name: string) => `${name} is home.`;

/** The push to the other adult. */
export function startNotification(name: string, arrivesAt: number | null): { title: string; body: string } {
  return {
    title: `${name} is on the way home`,
    body: arrivesAt === null ? "No arrival time this time." : `Home about ${clockText(arrivesAt)}.`,
  };
}
