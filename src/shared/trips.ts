import { clockText } from "./prayer";

/**
 * "On my way home": the rules every device and the server share.
 *
 * A trip ends as "home" only on evidence: the adult says "I'm home", or their
 * phone joins the home Wi-Fi and calls the arrival address. When the arrival
 * time passes the car stays on the road ("should be close") and its adult is
 * asked "Home yet?". A trip nobody ends expires silently, with no welcome:
 * EXPIRE_MS after its last news, and never later than HARD_END_MS after it
 * started. Expiry needs no write: every reader works it out with `tripPhase`.
 *
 * The trip never holds a position: only times, and how far along the car was
 * drawn when the arrival time was last worked out.
 */

/** The Android shortcut opens /?action=on-my-way, which starts a trip. */
export const TRIP_ACTION = "on-my-way";
/** The "Home yet?" notification opens /?trip=check (or /?trip=late from its Running late button). */
export const TRIP_CHECK = "check";
export const TRIP_LATE = "late";

export type TripEnd = "home" | "cancel" | "replaced" | "auto";

/** A new arrival time worth saying on the kitchen screen. */
export type EtaNews = { kind: "resumed" | "changed"; at: number; arrivesAt: number | null };

export type Trip = {
  id: string;
  userId: string;
  /** Epoch ms. */
  startedAt: number;
  /** Expected arrival (epoch ms), from a traffic-aware drive time; null when there was none. */
  arrivesAt: number | null;
  /** Stopped on the way since then; null while driving. */
  stoppedAt: number | null;
  /** When the arrival time was last worked out (the start, a resume or a refresh). */
  legStartedAt: number;
  /** How far along the car was drawn at `legStartedAt`, 0 to 1. */
  legProgress: number;
  /** The latest arrival time the kitchen screen should say, if any since the start. */
  etaNews: EtaNews | null;
  endedAt: number | null;
  endedBy: Exclude<TripEnd, "auto"> | null;
};

/** A trip with no news for this long is over by itself, silently. */
export const EXPIRE_MS = 3 * 60 * 60_000;
/** However much news, a trip is over this long after it started. */
export const HARD_END_MS = 8 * 60 * 60_000;
/** Ended trips are still sent for this long, so the kitchen screen can welcome them home. */
export const WELCOME_WINDOW_MS = 5 * 60_000;
/** How long the welcome shows on the kitchen screen. */
export const WELCOME_SHOW_MS = 45_000;
/** Drive times longer than this aren't a drive home: the trip has no arrival time. */
export const MAX_DRIVE_MS = 4 * 60 * 60_000;
/** The car is never drawn further than this without evidence of arrival. */
export const MAX_PROGRESS = 0.95;
/** A quiet refresh says the new arrival time only if it moved by more than this. */
export const ANNOUNCE_SHIFT_MS = 10 * 60_000;
/** A quiet refresh (the app opened) asks for a drive time at most this often. */
export const REFRESH_EVERY_MS = 3 * 60_000;

export type TripPhase =
  | { kind: "driving"; progress: number; late: boolean }
  | { kind: "stopped"; progress: number }
  | { kind: "ended"; at: number; by: TripEnd };

/** The last time anything was heard of the trip: on the road, its arrival time counts; stopped, the stop does. */
export const lastNewsAt = (t: Pick<Trip, "startedAt" | "legStartedAt" | "stoppedAt" | "arrivesAt">) =>
  Math.max(t.startedAt, t.legStartedAt, t.stoppedAt ?? t.arrivesAt ?? 0);

export function expiresAt(t: Pick<Trip, "startedAt" | "legStartedAt" | "stoppedAt" | "arrivesAt">): number {
  return Math.min(lastNewsAt(t) + EXPIRE_MS, t.startedAt + HARD_END_MS);
}

/** Where a trip is at `now`. */
export function tripPhase(trip: Trip, now: number): TripPhase {
  if (trip.endedAt !== null) return { kind: "ended", at: trip.endedAt, by: trip.endedBy ?? "home" };
  const end = expiresAt(trip);
  if (now >= end) return { kind: "ended", at: end, by: "auto" };
  const progress = progressOf(trip, now);
  if (trip.stoppedAt !== null) return { kind: "stopped", progress };
  return { kind: "driving", progress, late: trip.arrivesAt !== null && now >= trip.arrivesAt };
}

/**
 * Share of the way home, from where the car was when the arrival time was last
 * worked out. With an arrival time, the share of that time taken; without one
 * the car creeps along. Frozen while stopped, and never past MAX_PROGRESS.
 */
export function progressOf(trip: Pick<Trip, "arrivesAt" | "stoppedAt" | "legStartedAt" | "legProgress">, now: number): number {
  const at = trip.stoppedAt ?? now;
  const base = Math.min(MAX_PROGRESS, Math.max(0, trip.legProgress));
  const elapsed = Math.max(0, at - trip.legStartedAt);
  if (trip.arrivesAt === null) {
    const top = Math.max(base, 0.85);
    return base + (top - base) * (1 - Math.exp(-elapsed / (22 * 60_000)));
  }
  const total = trip.arrivesAt - trip.legStartedAt;
  const share = total <= 0 ? 1 : Math.min(1, elapsed / total);
  return Math.min(MAX_PROGRESS, base + (1 - base) * share);
}

/** Still out: on the road or stopped on the way. */
export const isActive = (trip: Trip, now: number) => tripPhase(trip, now).kind !== "ended";

/** Just got home (said so, or their phone joined the home Wi-Fi): the kitchen screen's welcome. */
export function welcomeAt(trip: Trip, now: number): number | null {
  const phase = tripPhase(trip, now);
  if (phase.kind !== "ended" || phase.by !== "home") return null;
  return now - phase.at < WELCOME_SHOW_MS ? phase.at : null;
}

/** What the kitchen screen writes under a car: "home about 5:40", "should be close", "stopped on the way". */
export function roadText(trip: Trip, now: number): string {
  const phase = tripPhase(trip, now);
  if (phase.kind === "stopped") return "stopped on the way";
  if (phase.kind === "driving" && phase.late) return "should be close";
  return homeAboutText(trip.arrivesAt);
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

/** What it says about a new arrival time. */
export function etaAnnouncement(name: string, news: EtaNews): string {
  if (news.kind === "resumed") {
    return news.arrivesAt === null ? `${name} is back on the road.` : `${name} is back on the road, arriving about ${clockText(news.arrivesAt)}.`;
  }
  return news.arrivesAt === null ? `${name} is running late.` : `${name} is now arriving about ${clockText(news.arrivesAt)}.`;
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

/** The push to the adult on the trip, at its arrival time. */
export function homeYetNotification(arrivesAt: number): { title: string; body: string } {
  return { title: "Home yet?", body: `Your trip home said about ${clockText(arrivesAt)}.` };
}

/** The buttons on "Home yet?" (Android; the iPhone opens the trip card instead). */
export const HOME_YET_ACTIONS = [
  { action: "home", title: "I'm home" },
  { action: "late", title: "Running late" },
  { action: "stopped", title: "Stopped on the way" },
] as const;

/** Whether a new arrival time from a quiet refresh is worth saying again. */
export function worthAnnouncing(said: number | null, fresh: number | null): boolean {
  if (said === null || fresh === null) return said !== fresh;
  return Math.abs(fresh - said) > ANNOUNCE_SHIFT_MS;
}
