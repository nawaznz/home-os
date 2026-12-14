import { and, eq, gt, isNull } from "drizzle-orm";
import { MAX_DRIVE_MS, NO_ETA_END_MS, tripPhase, WELCOME_WINDOW_MS, type Trip } from "@/shared/trips";
import type { Db } from "../db/client";
import { trip } from "../db/schema";
import { driveTime, type DriveOptions, type LatLon } from "../drive";
import { claimRoutesCall } from "../drive/usage";
import { householdSettings } from "../settings";
import { bumpHousehold } from "../sync/bump";

/**
 * Trips home. The phone's position comes in once, goes to the drive-time
 * module and is then dropped: no column, log line or error message holds it.
 */

export type Traveller = { userId: string; householdId: string };

export type StartResult = {
  trip: Trip;
  /** Why there is no arrival time, if there isn't one. */
  noEta: null | "no_position" | "no_home" | "no_drive_time" | "too_far";
};

function tripFromRow(r: typeof trip.$inferSelect): Trip {
  return {
    id: r.id,
    userId: r.userId,
    startedAt: r.startedAt.getTime(),
    arrivesAt: r.arrivesAt?.getTime() ?? null,
    endedAt: r.endedAt?.getTime() ?? null,
    endedBy: (r.endedBy as Trip["endedBy"]) ?? null,
  };
}

export async function startTrip(
  db: Db,
  who: Traveller,
  from: LatLon | null,
  now = Date.now(),
  drive: DriveOptions = {},
): Promise<StartResult> {
  let arrivesAt: Date | null = null;
  let noEta: StartResult["noEta"] = null;
  if (!from) noEta = "no_position";
  else {
    const home = (await householdSettings(db, who.householdId)).location;
    if (!home) noEta = "no_home";
    else {
      // "On my way home" draws on the whole daily Routes budget; leave now stops short of it.
      const time = await driveTime(from, { lat: home.lat, lon: home.lon }, { claim: () => claimRoutesCall(db, "trip", now, drive.env), ...drive });
      if (!time) noEta = "no_drive_time";
      else if (time.seconds * 1000 > MAX_DRIVE_MS) noEta = "too_far";
      else arrivesAt = new Date(now + time.seconds * 1000);
    }
  }
  // `from` is not used past this point.
  const row = await db.transaction(async (tx) => {
    await tx
      .update(trip)
      .set({ endedAt: new Date(now), endedBy: "replaced" })
      .where(and(eq(trip.userId, who.userId), isNull(trip.endedAt)));
    const [made] = await tx
      .insert(trip)
      .values({ householdId: who.householdId, userId: who.userId, startedAt: new Date(now), arrivesAt })
      .returning();
    await bumpHousehold(tx, who.householdId);
    return made;
  });
  return { trip: tripFromRow(row), noEta };
}

/** "I'm home" or "Cancel" for the adult's own open trip. Null when they have none still on the way. */
export async function endTrip(db: Db, who: Traveller, how: "home" | "cancel", now = Date.now()): Promise<Trip | null> {
  return db.transaction(async (tx) => {
    const [open] = await tx
      .select()
      .from(trip)
      .where(and(eq(trip.userId, who.userId), eq(trip.householdId, who.householdId), isNull(trip.endedAt)));
    if (!open || tripPhase(tripFromRow(open), now).kind !== "driving") return null;
    const [ended] = await tx
      .update(trip)
      .set({ endedAt: new Date(now), endedBy: how })
      .where(eq(trip.id, open.id))
      .returning();
    await bumpHousehold(tx, who.householdId);
    return tripFromRow(ended);
  });
}

/**
 * The trips devices are told about: every one still on the way, and those
 * that ended at home (or by themselves after the arrival time) in the last
 * few minutes, for the kitchen screen's welcome. Cancelled ones just go.
 */
export async function currentTrips(db: Pick<Db, "select">, householdId: string, now = Date.now()): Promise<Trip[]> {
  const since = new Date(now - (MAX_DRIVE_MS + NO_ETA_END_MS + WELCOME_WINDOW_MS));
  const rows = await db
    .select()
    .from(trip)
    .where(and(eq(trip.householdId, householdId), gt(trip.startedAt, since)))
    .orderBy(trip.startedAt);
  return rows.map(tripFromRow).filter((t) => {
    const phase = tripPhase(t, now);
    if (phase.kind === "driving") return true;
    if (phase.by === "cancel" || phase.by === "replaced") return false;
    if (phase.by === "auto" && t.arrivesAt === null) return false;
    return now - phase.at < WELCOME_WINDOW_MS;
  });
}
