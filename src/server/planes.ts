import { and, count, eq } from "drizzle-orm";
import {
  inQuietHours,
  nearbyPlanes,
  type Airport,
  type Plane,
  type PlanesResponse,
  type RawAircraft,
} from "@/shared/planes";
import type { SettingValues } from "@/shared/settings";
import { homeMinutes } from "@/shared/prayer";
import { homeDate } from "@/shared/time";
import type { Viewer } from "@/shared/sync/types";
import type { Db } from "./db/client";
import { planeSighting } from "./db/schema";
import { mayReceivePersonal } from "./guest";

/**
 * Planes overhead, polled on the server so every screen shares one request.
 *
 * - Positions: adsb.lol (free, no key), falling back to adsb.fi (free, no key,
 *   personal use, one request a second). Only the home coordinates and a radius
 *   are sent. A reading is reused for 20 seconds; after both fail, nothing is
 *   asked for a minute.
 * - Routes: adsbdb by callsign, remembered for a day (a day too when unknown, so
 *   an unknown callsign is not asked about again), at most 3 new lookups a poll.
 *
 * Polling happens only while a kitchen screen asks (every 20 seconds while it
 * is open and awake), never on a timer of its own.
 */

export const POSITIONS_FRESH_MS = 20_000;
export const FAILURE_PAUSE_MS = 60_000;
export const ROUTE_KEEP_MS = 24 * 60 * 60_000;
export const ROUTE_LOOKUPS_PER_POLL = 3;
const TIMEOUT_MS = 6_000;
/** The feeds take nautical miles; ask a little wider than the radius so edge planes are not missed. */
const KM_PER_NM = 1.852;
const USER_AGENT = "home-dashboard (household kitchen screen; polls every 20s)";

export const SOURCES = [
  { name: "adsb.lol", url: (lat: number, lon: number, nm: number) => `https://api.adsb.lol/v2/point/${lat}/${lon}/${nm}`, key: "ac" },
  {
    name: "adsb.fi",
    url: (lat: number, lon: number, nm: number) => `https://opendata.adsb.fi/api/v2/lat/${lat}/lon/${lon}/dist/${nm}`,
    key: "aircraft",
  },
] as const;

type Positions = { aircraft: RawAircraft[]; at: number; source: string };
const positions = new Map<string, Positions>();
const failedAt = new Map<string, number>();
type Route = { airline: string | null; origin: Airport | null; destination: Airport | null };
const routes = new Map<string, { route: Route | null; at: number }>();
const routeLookups = new Map<string, Promise<void>>();

/** For tests. */
export function resetPlaneCaches() {
  positions.clear();
  failedAt.clear();
  routes.clear();
  routeLookups.clear();
}

async function getJson(fetcher: typeof fetch, url: string): Promise<unknown> {
  const res = await fetcher(url, {
    headers: { accept: "application/json", "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`http ${res.status}`);
  return res.json();
}

/** Aircraft near a point, from the first source that answers; cached for 20 seconds. */
export async function aircraftNear(
  lat: number,
  lon: number,
  radiusKm: number,
  options: { now?: number; fetcher?: typeof fetch } = {},
): Promise<Positions | null> {
  const now = options.now ?? Date.now();
  const fetcher = options.fetcher ?? fetch;
  const rLat = Math.round(lat * 1000) / 1000;
  const rLon = Math.round(lon * 1000) / 1000;
  const nm = Math.min(250, Math.ceil(radiusKm / KM_PER_NM) + 1);
  const key = `${rLat},${rLon},${nm}`;
  const cached = positions.get(key);
  if (cached && now - cached.at < POSITIONS_FRESH_MS) return cached;
  const failed = failedAt.get(key);
  if (failed && now - failed < FAILURE_PAUSE_MS) return cached ?? null;

  for (const source of SOURCES) {
    try {
      const json = (await getJson(fetcher, source.url(rLat, rLon, nm))) as Record<string, unknown> | null;
      const list = json?.[source.key];
      if (!Array.isArray(list)) throw new Error("unexpected shape");
      const entry = { aircraft: list as RawAircraft[], at: now, source: source.name };
      positions.set(key, entry);
      failedAt.delete(key);
      return entry;
    } catch (err) {
      console.error(`planes: ${source.name} failed: ${err instanceof Error ? err.name : "error"}`);
    }
  }
  failedAt.set(key, now);
  return null;
}

function airport(a: unknown): Airport | null {
  const x = a as { iata_code?: string; name?: string; municipality?: string } | null;
  if (!x?.iata_code || !x.name) return null;
  return { iata: x.iata_code, name: x.name.replace(/ International Airport$| Airport$/, ""), city: x.municipality ?? null };
}

export function parseRoute(json: unknown): Route | null {
  const fr = (json as { response?: { flightroute?: Record<string, unknown> } } | null)?.response?.flightroute;
  if (!fr) return null;
  const airline = (fr.airline as { name?: string } | undefined)?.name ?? null;
  return { airline, origin: airport(fr.origin), destination: airport(fr.destination) };
}

/** Looks up routes for callsigns not seen within a day, a few at a time. */
async function lookUpRoutes(callsigns: string[], now: number, fetcher: typeof fetch) {
  const due = callsigns.filter((c) => {
    const r = routes.get(c);
    return !r || now - r.at >= ROUTE_KEEP_MS;
  });
  const batch = due.slice(0, ROUTE_LOOKUPS_PER_POLL);
  await Promise.all(
    batch.map((c) => {
      const running = routeLookups.get(c);
      if (running) return running;
      const job = (async () => {
        try {
          const json = await getJson(fetcher, `https://api.adsbdb.com/v0/callsign/${encodeURIComponent(c)}`);
          routes.set(c, { route: parseRoute(json), at: now });
        } catch (err) {
          // Try again on a later poll; don't remember a failure as "unknown".
          console.error(`planes: adsbdb failed: ${err instanceof Error ? err.name : "error"}`);
        } finally {
          routeLookups.delete(c);
        }
      })();
      routeLookups.set(c, job);
      return job;
    }),
  );
}

/** Records each aircraft once per household per day, for the tally. */
async function recordSightings(db: Db, householdId: string, day: string, planes: Plane[], now: number) {
  if (planes.length > 0) {
    await db
      .insert(planeSighting)
      .values(planes.map((p) => ({ householdId, day, hex: p.hex, callsign: p.callsign, firstSeen: new Date(now) })))
      .onConflictDoNothing();
  }
  const [row] = await db
    .select({ n: count() })
    .from(planeSighting)
    .where(and(eq(planeSighting.householdId, householdId), eq(planeSighting.day, day)));
  return Number(row?.n ?? 0);
}

/**
 * What a screen should show now. The server applies every rule (guest mode,
 * quiet hours, the switch, radius and altitude), so a screen can't get round
 * them.
 */
export async function planesFor(
  db: Db,
  viewer: Viewer,
  settings: SettingValues,
  options: { now?: number; fetcher?: typeof fetch } = {},
): Promise<PlanesResponse> {
  const now = options.now ?? Date.now();
  const empty = (reason: PlanesResponse["reason"], tally = 0): PlanesResponse => ({ planes: [], tally, reason, fetchedAt: null });
  if (!settings["planes.enabled"]) return empty("off");
  if (!settings["planes.showToGuests"] && !(await mayReceivePersonal(db, viewer, now))) return empty("guest");
  const home = settings.location;
  if (!home) return empty("no_location");
  const day = homeDate(now);
  if (inQuietHours(homeMinutes(now), settings["planes.quietStart"], settings["planes.quietEnd"])) {
    return empty("quiet", await recordSightings(db, viewer.householdId, day, [], now));
  }

  const fetcher = options.fetcher ?? fetch;
  const pos = await aircraftNear(home.lat, home.lon, settings["planes.radiusKm"], { now, fetcher });
  if (!pos) return empty("unavailable", await recordSightings(db, viewer.householdId, day, [], now));
  const near = nearbyPlanes(pos.aircraft, home, {
    radiusKm: settings["planes.radiusKm"],
    minAltitudeFt: settings["planes.minAltitudeFt"],
  });
  await lookUpRoutes(near.map((p) => p.callsign).filter((c): c is string => !!c), now, fetcher);
  const planes: Plane[] = near.map((p) => {
    const r = p.callsign ? routes.get(p.callsign)?.route : null;
    return { ...p, airline: r?.airline ?? null, origin: r?.origin ?? null, destination: r?.destination ?? null };
  });
  const tally = await recordSightings(db, viewer.householdId, day, planes, now);
  return { planes, tally, reason: null, fetchedAt: pos.at };
}
