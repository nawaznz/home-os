import { mergeEvents, type EventsResponse } from "@/shared/calendar";
import { departGuess, LEAVE_LOOKAHEAD_MS, leaveByFor, leaveCandidates, type Leave, type LeaveResponse } from "@/shared/leave";
import type { Viewer } from "@/shared/sync/types";
import type { Db } from "./db/client";
import { driveProvider, driveTime, type DriveOptions, type LatLon } from "./drive";
import { claimRoutesCall } from "./drive/usage";
import { eventsFor } from "./calendar/store";
import { mayReceivePersonal } from "./guest";
import { householdSettings } from "./settings";

/**
 * Leave now (Step 3): drive times from home to the next few events that have a
 * place, through the drive-time module, and when to leave by. Personal: the
 * kitchen screen gets nothing in guest mode, and it sees only the calendars
 * shown on it (eventsFor decides). Event places go to Google and nowhere else;
 * they are never logged.
 *
 * Kind to the Routes key's small daily cap: only events starting within 3
 * hours get a drive time; each answer is kept 30 minutes, or 10 minutes once
 * the event is under an hour away, per household, place and event start; and
 * every Google call must claim a slot from the leave-now share of the day's
 * budget (src/server/drive/usage.ts), which leaves a reserve for "On my way
 * home". Answers that fail or are refused are kept as long, so they are not
 * retried at every request.
 */

const CACHE_FAR_MS = 30 * 60_000;
const CACHE_NEAR_MS = 10 * 60_000;
/** Under this long before the start, answers are kept CACHE_NEAR_MS. */
const NEAR_MS = 60 * 60_000;
const CACHE_MAX = 500;
const cache = new Map<string, { at: number; ttl: number; seconds: number | null; source: Leave["source"] | null }>();

export function clearLeaveCache() {
  cache.clear();
}

type Loader = (db: Db, viewer: Viewer, from: Date, to: Date) => Promise<Pick<EventsResponse, "events" | "calendars">>;

export async function leaveFor(
  db: Db,
  viewer: Viewer,
  now: number,
  opts: DriveOptions & { load?: Loader } = {},
): Promise<LeaveResponse> {
  if (!(await mayReceivePersonal(db, viewer, now))) return { leave: [], hidden: true };
  if (driveProvider(opts.env ?? process.env) === "none") return { leave: [], noProvider: true };
  const home = (await householdSettings(db, viewer.householdId)).location;
  if (!home) return { leave: [], noHome: true };

  const { events, calendars } = await (opts.load ?? eventsFor)(db, viewer, new Date(now), new Date(now + LEAVE_LOOKAHEAD_MS));
  const leave: Leave[] = [];
  for (const e of leaveCandidates(mergeEvents(events, calendars), now)) {
    const departAt = departGuess(e.start, now);
    const drive = await cachedDrive(db, viewer.householdId, home, e.location!.trim(), e.start, departAt, now, opts);
    if (!drive) continue;
    leave.push({ eventKey: e.key, start: e.start, driveSeconds: drive.seconds, leaveBy: leaveByFor(e.start, drive.seconds), source: drive.source });
  }
  return { leave };
}

export function leaveCacheMs(start: number, now: number): number {
  return start - now > NEAR_MS ? CACHE_FAR_MS : CACHE_NEAR_MS;
}

async function cachedDrive(db: Db, householdId: string, home: LatLon, address: string, start: number, departAt: number, now: number, opts: DriveOptions) {
  const key = `${householdId}|${home.lat},${home.lon}|${address.toLowerCase()}|${start}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < hit.ttl) return hit.seconds === null || !hit.source ? null : { seconds: hit.seconds, source: hit.source };
  const drive = await driveTime(home, { address }, { claim: () => claimRoutesCall(db, "leave", now, opts.env), ...opts, departAt: new Date(departAt) });
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: now, ttl: leaveCacheMs(start, now), seconds: drive?.seconds ?? null, source: drive?.source ?? null });
  return drive;
}
