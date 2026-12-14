import { logSafely } from "../log";

/**
 * Drive times with live traffic, for "On my way home" now and leave now
 * (Step 3) later. One function, `driveTime`, behind which sits either:
 *
 * - Google's Routes API (computeRoutes, DRIVE, TRAFFIC_AWARE), when
 *   GOOGLE_ROUTES_API_KEY is set; or
 * - a stand-in for development and tests (DRIVE_TIME_STANDIN=1): straight-line
 *   distance, a road factor and a town speed. Never used in production unless
 *   that variable is set there.
 *
 * With neither, or if Google fails or is slow, it returns null and callers go
 * on without a drive time. Coordinates are sent to Google and nowhere else:
 * never stored and never logged.
 */

export type LatLon = { lat: number; lon: number };
export type DriveTime = { seconds: number; source: "google" | "standin" };
export type DriveOptions = {
  /** Leave at this time (leave now plans ahead); default now. */
  departAt?: Date;
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
};

const ROUTES_URL = "https://routes.googleapis.com/directions/v2:computeRoutes";
const TIMEOUT_MS = 6_000;

export type DriveProvider = "google" | "standin" | "none";

export function driveProvider(env: Record<string, string | undefined> = process.env): DriveProvider {
  if (env.GOOGLE_ROUTES_API_KEY?.trim()) return "google";
  if (env.DRIVE_TIME_STANDIN === "1") return "standin";
  return "none";
}

export async function driveTime(from: LatLon, to: LatLon, opts: DriveOptions = {}): Promise<DriveTime | null> {
  const env = opts.env ?? process.env;
  const provider = driveProvider(env);
  if (provider === "none") return null;
  if (provider === "standin") return { seconds: standInSeconds(from, to), source: "standin" };
  try {
    const seconds = await googleSeconds(from, to, env.GOOGLE_ROUTES_API_KEY!.trim(), opts);
    return seconds === null ? null : { seconds, source: "google" };
  } catch (err) {
    logSafely("drive time failed", err);
    return null;
  }
}

async function googleSeconds(from: LatLon, to: LatLon, key: string, opts: DriveOptions): Promise<number | null> {
  const point = (p: LatLon) => ({ location: { latLng: { latitude: p.lat, longitude: p.lon } } });
  const departAt = opts.departAt && opts.departAt.getTime() > Date.now() + 60_000 ? opts.departAt.toISOString() : undefined;
  const res = await (opts.fetch ?? fetch)(ROUTES_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": key,
      // Only the duration: the field mask also decides what Google bills for.
      "x-goog-fieldmask": "routes.duration",
    },
    body: JSON.stringify({
      origin: point(from),
      destination: point(to),
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_AWARE",
      ...(departAt ? { departureTime: departAt } : {}),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) {
    console.error(`drive time: Routes API answered ${res.status}`);
    return null;
  }
  const data = (await res.json().catch(() => null)) as { routes?: { duration?: string }[] } | null;
  return parseDuration(data?.routes?.[0]?.duration);
}

/** Google's durations are strings like "1234s". */
export function parseDuration(text: unknown): number | null {
  if (typeof text !== "string") return null;
  const m = /^(\d+(?:\.\d+)?)s$/.exec(text.trim());
  return m ? Math.round(Number(m[1])) : null;
}

/** About right for town driving: 1.35 × the straight line at 32 km/h, plus 2 minutes to get going. */
export function standInSeconds(from: LatLon, to: LatLon): number {
  const km = haversineKm(from, to) * 1.35;
  return Math.round((km / 32) * 3600 + 120);
}

export function haversineKm(a: LatLon, b: LatLon): number {
  const r = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}
