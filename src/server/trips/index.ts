import { and, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import {
  HARD_END_MS,
  homeYetNotification,
  HOME_YET_ACTIONS,
  MAX_DRIVE_MS,
  progressOf,
  REFRESH_EVERY_MS,
  tripPhase,
  WELCOME_WINDOW_MS,
  worthAnnouncing,
  type EtaNews,
  type Trip,
} from "@/shared/trips";
import type { Db } from "../db/client";
import { trip } from "../db/schema";
import { driveTime, type DriveOptions, type LatLon } from "../drive";
import { claimRoutesCall } from "../drive/usage";
import { pushTo, type PushOptions } from "../push";
import { householdSettings } from "../settings";
import { bumpHousehold } from "../sync/bump";

/**
 * Trips home. The phone's position comes in, goes to the drive-time module and
 * is then dropped: no column, log line or error message holds it. Every drive
 * time is claimed from the "trip" share of the daily Routes budget first.
 */

export type Traveller = { userId: string; householdId: string };

export type NoEta = null | "no_position" | "no_home" | "no_drive_time" | "too_far";

export type StartResult = {
  trip: Trip;
  /** Why there is no arrival time, if there isn't one. */
  noEta: NoEta;
};

type Row = typeof trip.$inferSelect;

export function tripFromRow(r: Row): Trip {
  const news: EtaNews | null =
    (r.etaNews === "resumed" || r.etaNews === "changed") && r.etaNewsAt
      ? { kind: r.etaNews, at: r.etaNewsAt.getTime(), arrivesAt: r.etaNewsArrives?.getTime() ?? null }
      : null;
  return {
    id: r.id,
    userId: r.userId,
    startedAt: r.startedAt.getTime(),
    arrivesAt: r.arrivesAt?.getTime() ?? null,
    stoppedAt: r.stoppedAt?.getTime() ?? null,
    legStartedAt: (r.legStartedAt ?? r.startedAt).getTime(),
    legProgress: r.legProgress,
    etaNews: news,
    endedAt: r.endedAt?.getTime() ?? null,
    endedBy: (r.endedBy as Trip["endedBy"]) ?? null,
  };
}

/** A drive time home from `from`, as an arrival time; or why there is none. `from` is dropped here. */
async function arrivalFrom(
  db: Db,
  householdId: string,
  from: LatLon | null,
  now: number,
  drive: DriveOptions,
): Promise<{ arrivesAt: number | null; noEta: NoEta }> {
  if (!from) return { arrivesAt: null, noEta: "no_position" };
  const home = (await householdSettings(db, householdId)).location;
  if (!home) return { arrivesAt: null, noEta: "no_home" };
  // "On my way home" draws on the whole daily Routes budget; leave now stops short of it.
  const time = await driveTime(from, { lat: home.lat, lon: home.lon }, { claim: () => claimRoutesCall(db, "trip", now, drive.env), ...drive });
  if (!time) return { arrivesAt: null, noEta: "no_drive_time" };
  if (time.seconds * 1000 > MAX_DRIVE_MS) return { arrivesAt: null, noEta: "too_far" };
  return { arrivesAt: now + time.seconds * 1000, noEta: null };
}

export async function startTrip(
  db: Db,
  who: Traveller,
  from: LatLon | null,
  now = Date.now(),
  drive: DriveOptions = {},
): Promise<StartResult> {
  const { arrivesAt, noEta } = await arrivalFrom(db, who.householdId, from, now, drive);
  const at = new Date(now);
  const eta = arrivesAt === null ? null : new Date(arrivesAt);
  const row = await db.transaction(async (tx) => {
    await tx
      .update(trip)
      .set({ endedAt: at, endedBy: "replaced" })
      .where(and(eq(trip.userId, who.userId), isNull(trip.endedAt)));
    const [made] = await tx
      .insert(trip)
      .values({ householdId: who.householdId, userId: who.userId, startedAt: at, arrivesAt: eta, legStartedAt: at, legProgress: 0, announcedEta: eta })
      .returning();
    await bumpHousehold(tx, who.householdId);
    return made;
  });
  return { trip: tripFromRow(row), noEta };
}

/** The adult's own trip still out (on the road or stopped). */
async function openTrip(db: Pick<Db, "select">, who: Traveller, now: number): Promise<Row | null> {
  const [open] = await db
    .select()
    .from(trip)
    .where(and(eq(trip.userId, who.userId), eq(trip.householdId, who.householdId), isNull(trip.endedAt)));
  return open && tripPhase(tripFromRow(open), now).kind !== "ended" ? open : null;
}

/**
 * "I'm home" or "Cancel" for the adult's own trip. Null when they have none
 * still out. "home" is evidence of arrival: the kitchen screen welcomes them.
 * The home Wi-Fi (src/server/trips/arrive.ts) ends it the same way.
 */
export async function endTrip(db: Db, who: Traveller, how: "home" | "cancel", now = Date.now()): Promise<Trip | null> {
  const open = await openTrip(db, who, now);
  if (!open) return null;
  const [ended] = await db
    .update(trip)
    .set({ endedAt: new Date(now), endedBy: how })
    .where(and(eq(trip.id, open.id), isNull(trip.endedAt)))
    .returning();
  if (!ended) return null;
  await bumpHousehold(db, who.householdId);
  return tripFromRow(ended);
}

/** "Stopping somewhere": the car parks where it is. Null when there is no trip still out. */
export async function stopTrip(db: Db, who: Traveller, now = Date.now()): Promise<Trip | null> {
  const open = await openTrip(db, who, now);
  if (!open) return null;
  if (open.stoppedAt) return tripFromRow(open);
  const [row] = await db
    .update(trip)
    .set({ stoppedAt: new Date(now) })
    .where(and(eq(trip.id, open.id), isNull(trip.endedAt)))
    .returning();
  if (!row) return null;
  await bumpHousehold(db, who.householdId);
  return tripFromRow(row);
}

/**
 * A new arrival time from a fresh position:
 * - "resume" (Back on the road): the car moves on, and the new time is said once;
 * - "late" (Running late, from "Home yet?"): moves on from a stop too;
 * - "refresh" (the app opened): quiet, at most every few minutes, never while stopped.
 * Late and refresh say the new time only if it moved by more than ten minutes.
 * Without a new drive time a refresh changes nothing; resume and late carry
 * on with no arrival time (the car creeps, and "Home yet?" isn't sent).
 */
export type Recalc = "resume" | "late" | "refresh";

export type RecalcResult = { trip: Trip; noEta: NoEta; changed: boolean };

export async function recalcTrip(
  db: Db,
  who: Traveller,
  from: LatLon | null,
  how: Recalc,
  now = Date.now(),
  drive: DriveOptions = {},
): Promise<RecalcResult | null> {
  const open = await openTrip(db, who, now);
  if (!open) return null;
  const current = tripFromRow(open);
  if (how === "refresh" && (current.stoppedAt !== null || now - current.legStartedAt < REFRESH_EVERY_MS)) {
    return { trip: current, noEta: null, changed: false };
  }
  const { arrivesAt, noEta } = await arrivalFrom(db, who.householdId, from, now, drive);
  // `from` is not used past this point.
  if (how === "refresh" && arrivesAt === null) return { trip: current, noEta, changed: false };

  const said = open.announcedEta?.getTime() ?? null;
  const announce = how === "resume" || worthAnnouncing(said, arrivesAt);
  const at = new Date(now);
  const eta = arrivesAt === null ? null : new Date(arrivesAt);
  const [row] = await db
    .update(trip)
    .set({
      arrivesAt: eta,
      stoppedAt: null,
      legStartedAt: at,
      legProgress: progressOf(current, now),
      ...(announce ? { announcedEta: eta, etaNews: how === "resume" ? "resumed" : "changed", etaNewsAt: at, etaNewsArrives: eta } : {}),
    })
    .where(and(eq(trip.id, open.id), isNull(trip.endedAt)))
    .returning();
  if (!row) return null;
  await bumpHousehold(db, who.householdId);
  return { trip: tripFromRow(row), noEta, changed: true };
}

/** "Home yet?" goes out up to this long after the arrival time (any later, after the server was down, it is stale). */
const ASK_WITHIN_MS = 30 * 60_000;

/**
 * Run each minute (timer.ts): at a trip's arrival time, asks its own adult
 * "Home yet?", once per arrival time. Never while stopped or after expiry.
 * The row is claimed before sending, so it never goes twice.
 */
export async function askHomeYet(db: Db, now = Date.now(), push: PushOptions = {}): Promise<number> {
  const notAsked = or(isNull(trip.askedFor), sql`${trip.askedFor} <> ${trip.arrivesAt}`);
  const due = await db
    .select()
    .from(trip)
    .where(and(isNull(trip.endedAt), isNull(trip.stoppedAt), lte(trip.arrivesAt, new Date(now)), gt(trip.arrivesAt, new Date(now - ASK_WITHIN_MS)), notAsked));
  let asked = 0;
  for (const row of due) {
    const t = tripFromRow(row);
    if (tripPhase(t, now).kind !== "driving" || t.arrivesAt === null) continue;
    const [claimed] = await db
      .update(trip)
      .set({ askedFor: row.arrivesAt })
      .where(and(eq(trip.id, row.id), isNull(trip.endedAt), notAsked))
      .returning({ id: trip.id });
    if (!claimed) continue;
    const message = { ...homeYetNotification(t.arrivesAt), url: "/?trip=check", tag: `home-yet-${t.id}`, actions: [...HOME_YET_ACTIONS] };
    asked += (await pushTo(db, [t.userId], message, 30 * 60, push)).sent;
  }
  if (asked > 0) console.log(`home yet: ${asked} sent`);
  return asked;
}

/**
 * The trips devices are told about: every one still out, and those that ended
 * at home in the last few minutes, for the kitchen screen's welcome. Cancelled,
 * replaced and expired ones just go.
 */
export async function currentTrips(db: Pick<Db, "select">, householdId: string, now = Date.now()): Promise<Trip[]> {
  const since = new Date(now - (HARD_END_MS + WELCOME_WINDOW_MS));
  const rows = await db
    .select()
    .from(trip)
    .where(and(eq(trip.householdId, householdId), gt(trip.startedAt, since)))
    .orderBy(trip.startedAt);
  return rows.map(tripFromRow).filter((t) => {
    const phase = tripPhase(t, now);
    if (phase.kind !== "ended") return true;
    return phase.by === "home" && now - phase.at < WELCOME_WINDOW_MS;
  });
}
