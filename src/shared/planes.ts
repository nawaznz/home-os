/**
 * Planes overhead: which aircraft near home are worth showing, and how to
 * describe them. Pure functions, shared by the server (which polls) and the
 * kitchen screen (which draws).
 */

/** One aircraft as the kitchen screen gets it. */
export type Plane = {
  hex: string;
  callsign: string | null;
  registration: string | null;
  airline: string | null;
  /** ICAO type code, such as "B789". */
  typeCode: string | null;
  /** Short type for the sky band, such as "A321neo". */
  typeShort: string | null;
  /** Full type for the detail card, such as "Boeing 787-9 Dreamliner". */
  typeName: string | null;
  origin: Airport | null;
  destination: Airport | null;
  altitudeFt: number;
  speedKts: number | null;
  /** Direction of travel, degrees from north. */
  trackDeg: number | null;
  /** Feet per minute; negative when descending. */
  verticalFpm: number | null;
  distanceKm: number;
  /** Where it is from home, degrees from north. */
  bearingDeg: number;
};

export type Airport = { iata: string; name: string; city: string | null };

export type PlanesResponse = {
  planes: Plane[];
  /** Distinct aircraft seen near home today (household time). */
  tally: number;
  /** Why the list is empty, if it is because of a rule rather than an empty sky. */
  reason: "off" | "quiet" | "guest" | "no_location" | "unavailable" | null;
  fetchedAt: number | null;
};

/** The subset of a readsb aircraft record (adsb.lol, adsb.fi) that is used. */
export type RawAircraft = {
  hex?: string;
  flight?: string;
  r?: string;
  t?: string;
  desc?: string;
  alt_baro?: number | "ground";
  alt_geom?: number;
  gs?: number;
  track?: number;
  true_heading?: number;
  baro_rate?: number;
  geom_rate?: number;
  lat?: number;
  lon?: number;
  /** Distance from the query point, nautical miles. */
  dst?: number;
  /** Bearing from the query point, degrees. */
  dir?: number;
  seen_pos?: number;
};

const NM_KM = 1.852;
const EARTH_KM = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLat = rad(bLat - aLat);
  const dLon = rad(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(h));
}

export function bearingDeg(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const y = Math.sin(rad(bLon - aLon)) * Math.cos(rad(bLat));
  const x = Math.cos(rad(aLat)) * Math.sin(rad(bLat)) - Math.sin(rad(aLat)) * Math.cos(rad(bLat)) * Math.cos(rad(bLon - aLon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
/** 225 → "SW". */
export const compass = (deg: number) => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

/** Which way a plane crosses the screen: east-going planes left to right, west-going right to left. */
export const crossDirection = (trackDeg: number | null): "ltr" | "rtl" =>
  trackDeg === null || (((trackDeg % 360) + 360) % 360) < 180 ? "ltr" : "rtl";

/** True during quiet hours, which may run past midnight (22:00 to 07:00). Equal times mean never quiet. */
export function inQuietHours(minutesNow: number, start: string, end: string): boolean {
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const a = toMin(start);
  const b = toMin(end);
  if (a === b) return false;
  return a < b ? minutesNow >= a && minutesNow < b : minutesNow >= a || minutesNow < b;
}

/**
 * Turns raw aircraft into planes worth showing: airborne, at or above the
 * minimum altitude, within the radius of home, with a recent position.
 * Nearest first.
 */
export function nearbyPlanes(
  raw: RawAircraft[],
  home: { lat: number; lon: number },
  rules: { radiusKm: number; minAltitudeFt: number },
): Omit<Plane, "airline" | "origin" | "destination">[] {
  const out: Omit<Plane, "airline" | "origin" | "destination">[] = [];
  for (const a of raw) {
    if (!a.hex || a.alt_baro === "ground" || a.alt_baro === undefined) continue;
    if (typeof a.lat !== "number" || typeof a.lon !== "number") continue;
    if (a.seen_pos !== undefined && a.seen_pos > 60) continue;
    if (a.alt_baro < rules.minAltitudeFt) continue;
    const km = a.dst !== undefined ? a.dst * NM_KM : distanceKm(home.lat, home.lon, a.lat, a.lon);
    if (km > rules.radiusKm) continue;
    const type = describeType(a.t ?? null, a.desc ?? null);
    out.push({
      hex: a.hex.toLowerCase(),
      callsign: a.flight?.trim() || null,
      registration: a.r && a.r !== "GND" ? a.r : null,
      typeCode: a.t && a.t !== "GND" ? a.t : null,
      typeShort: type.short,
      typeName: type.name,
      altitudeFt: Math.round(a.alt_baro),
      speedKts: typeof a.gs === "number" ? Math.round(a.gs) : null,
      trackDeg: typeof a.track === "number" ? a.track : typeof a.true_heading === "number" ? a.true_heading : null,
      verticalFpm: typeof a.baro_rate === "number" ? a.baro_rate : typeof a.geom_rate === "number" ? a.geom_rate : null,
      distanceKm: Math.round(km * 10) / 10,
      bearingDeg: Math.round(a.dir ?? bearingDeg(home.lat, home.lon, a.lat, a.lon)),
    });
  }
  return out.sort((x, y) => x.distanceKm - y.distanceKm);
}

/** Common types over Auckland, ICAO code to a short and a full name. */
const TYPES: Record<string, [string, string]> = {
  A20N: ["A320neo", "Airbus A320neo"],
  A21N: ["A321neo", "Airbus A321neo"],
  A320: ["A320", "Airbus A320"],
  A321: ["A321", "Airbus A321"],
  A332: ["A330-200", "Airbus A330-200"],
  A333: ["A330-300", "Airbus A330-300"],
  A339: ["A330-900", "Airbus A330-900neo"],
  A359: ["A350-900", "Airbus A350-900"],
  A35K: ["A350-1000", "Airbus A350-1000"],
  A388: ["A380", "Airbus A380"],
  AT72: ["ATR 72", "ATR 72"],
  AT75: ["ATR 72-500", "ATR 72-500"],
  AT76: ["ATR 72-600", "ATR 72-600"],
  B38M: ["737 MAX 8", "Boeing 737 MAX 8"],
  B39M: ["737 MAX 9", "Boeing 737 MAX 9"],
  B712: ["717", "Boeing 717"],
  B737: ["737-700", "Boeing 737-700"],
  B738: ["737-800", "Boeing 737-800"],
  B744: ["747-400", "Boeing 747-400"],
  B748: ["747-8", "Boeing 747-8"],
  B763: ["767-300", "Boeing 767-300"],
  B772: ["777-200", "Boeing 777-200"],
  B77L: ["777-200LR", "Boeing 777-200LR"],
  B77W: ["777-300ER", "Boeing 777-300ER"],
  B788: ["B787-8", "Boeing 787-8 Dreamliner"],
  B789: ["B787-9", "Boeing 787-9 Dreamliner"],
  B78X: ["B787-10", "Boeing 787-10 Dreamliner"],
  DH8C: ["Dash 8-300", "De Havilland Dash 8-300"],
  DH8D: ["Q400", "De Havilland Dash 8 Q400"],
  E190: ["E190", "Embraer E190"],
  B350: ["King Air 350", "Beechcraft King Air 350"],
  C208: ["Caravan", "Cessna 208 Caravan"],
  C172: ["Cessna 172", "Cessna 172 Skyhawk"],
  EC35: ["EC135", "Eurocopter EC135 helicopter"],
  AS50: ["AS350", "Airbus AS350 helicopter"],
  A109: ["AW109", "AgustaWestland AW109 helicopter"],
  BK17: ["BK117", "Kawasaki BK117 helicopter"],
  B429: ["Bell 429", "Bell 429 helicopter"],
  EC45: ["H145", "Airbus H145 helicopter"],
  EC30: ["H130", "Airbus H130 helicopter"],
  S76: ["S-76", "Sikorsky S-76 helicopter"],
  R44: ["R44", "Robinson R44 helicopter"],
  R22: ["R22", "Robinson R22 helicopter"],
};

const titleCase = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());

/** A short and a full name for an aircraft type, from its ICAO code, else the feed's description. */
export function describeType(code: string | null, desc: string | null): { short: string | null; name: string | null } {
  if (code && TYPES[code]) return { short: TYPES[code][0], name: TYPES[code][1] };
  if (desc && desc !== "GND") return { short: code && code !== "GND" ? code : titleCase(desc), name: titleCase(desc) };
  if (code && code !== "GND") return { short: code, name: code };
  return { short: null, name: null };
}

/** "WLG → AKL", or null when the route is unknown. */
export const routeText = (p: Pick<Plane, "origin" | "destination">) =>
  p.origin && p.destination ? `${p.origin.iata} → ${p.destination.iata}` : null;

/** "Air New Zealand · A321neo", falling back to the callsign when the airline is unknown. */
export const planeLabel = (p: Pick<Plane, "airline" | "callsign" | "typeShort">) =>
  [p.airline ?? p.callsign, p.typeShort].filter(Boolean).join(" · ") || "Aircraft";

/** "4,200 ft · 196 kts · Descending". */
export function flightText(p: Pick<Plane, "altitudeFt" | "speedKts" | "verticalFpm">): string {
  const parts = [`${p.altitudeFt.toLocaleString("en-NZ")} ft`];
  if (p.speedKts !== null) parts.push(`${p.speedKts} kts`);
  if (p.verticalFpm !== null && Math.abs(p.verticalFpm) >= 300) parts.push(p.verticalFpm < 0 ? "Descending" : "Climbing");
  else parts.push("Level");
  return parts.join(" · ");
}
