import { clockText } from "./calendar";
import { homeDate } from "./time";

/**
 * Flights: live status for a flight found on a calendar event (SPEC.md, Flights).
 *
 * - A flight number is found in an event's title or notes ("NZ409",
 *   "Flight QF 144", Gmail's "Flight to Sydney (NZ 103)"), or typed on the
 *   phone. Only the numbers are kept, never the notes.
 * - Status comes from FlightAware AeroAPI's flight lookup (one $0.005 query),
 *   checked on a schedule (`nextCheckAt`) within hard limits counted in the
 *   database: 40 lookups per flight, 80 per household a day, 800 a month.
 * - Everything here is pure, so it is tested with the real response shapes.
 */

export const PER_FLIGHT_LIMIT = 40;
export const PER_DAY_LIMIT = 80;
export const PER_MONTH_LIMIT = 800;
/** Legs looked for in one event at most ("NZ123 / NZ456" is two). */
export const MAX_LEGS = 4;

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Airlines whose numbers are recognised: IATA code to FlightAware's (ICAO) code. */
export const AIRLINES: Record<string, string> = {
  NZ: "ANZ", // Air New Zealand
  JQ: "JST", // Jetstar
  QF: "QFA", // Qantas
  VA: "VOZ", // Virgin Australia
  "3C": "CVA", // Air Chathams
  FJ: "FJI", // Fiji Airways
  NF: "AVN", // Air Vanuatu
  SB: "ACI", // Aircalin
  TN: "THT", // Air Tahiti Nui
  IE: "SOL", // Solomon Airlines
  PX: "ANG", // Air Niugini
  EK: "UAE", // Emirates
  QR: "QTR", // Qatar Airways
  SQ: "SIA", // Singapore Airlines
  TR: "TGW", // Scoot
  CX: "CPA", // Cathay Pacific
  MH: "MAS", // Malaysia Airlines
  TG: "THA", // Thai Airways
  GA: "GIA", // Garuda Indonesia
  PR: "PAL", // Philippine Airlines
  VN: "HVN", // Vietnam Airlines
  NH: "ANA", // ANA
  JL: "JAL", // Japan Airlines
  KE: "KAL", // Korean Air
  OZ: "AAR", // Asiana
  CA: "CCA", // Air China
  CZ: "CSN", // China Southern
  MU: "CES", // China Eastern
  HU: "CHH", // Hainan Airlines
  "3U": "CSC", // Sichuan Airlines
  BR: "EVA", // EVA Air
  CI: "CAL", // China Airlines
  UA: "UAL", // United
  AA: "AAL", // American
  DL: "DAL", // Delta
  HA: "HAL", // Hawaiian
  AC: "ACA", // Air Canada
  LA: "LAN", // LATAM
};

/** "NZ409" from "NZ 0409" or "nz409"; null if it isn't an airline we know and a 1 to 4 digit number. */
export function normaliseIdent(raw: string): string | null {
  const m = /^\s*([A-Z0-9]{2})\s*0*(\d{1,4})\s*$/i.exec(raw);
  if (!m || !AIRLINES[m[1].toUpperCase()]) return null;
  const n = m[2] === "" ? "0" : m[2];
  return `${m[1].toUpperCase()}${n}`;
}

/** FlightAware's form, "ANZ409". */
export function icaoIdent(ident: string): string | null {
  const m = /^([A-Z0-9]{2})(\d{1,4})$/.exec(ident);
  return m && AIRLINES[m[1]] ? `${AIRLINES[m[1]]}${m[2]}` : null;
}

/** Airlines whose numbers are recognised with a space ("NZ 409") even without the word "flight". */
const HOME_AIRLINES = new Set(["NZ", "JQ", "QF", "VA", "3C"]);
const CODE = /(?<![A-Z0-9])([A-Z][A-Z0-9]|[0-9][A-Z])\s?0*(\d{1,4})(?![0-9])/g;
const AFTER_FLIGHT = /\bflights?\s*(?:no\.?|number|#)?\s*:?\s*([a-z0-9]{2})\s?0*(\d{1,4})(?![0-9])/gi;

/**
 * The flight numbers in an event, in order, at most MAX_LEGS. Codes must be
 * capitals ("NZ409", "QF 144") unless they follow the word "flight" ("flight
 * nz409"). A space then a year ("NZ 2026") is not a flight unless "flight" is
 * there too. Only airlines in AIRLINES count, so "RM 101" or "Level 2" never do.
 */
export function detectFlights(...texts: (string | null | undefined)[]): string[] {
  const found: { at: number; ident: string }[] = [];
  let offset = 0;
  for (const text of texts) {
    if (!text) continue;
    const flagged = new Set<number>();
    for (const m of text.matchAll(AFTER_FLIGHT)) {
      const ident = normaliseIdent(`${m[1]}${m[2]}`);
      if (ident) {
        found.push({ at: offset + m.index!, ident });
        flagged.add(m.index! + m[0].length - m[2].length);
      }
    }
    for (const m of text.matchAll(CODE)) {
      const ident = normaliseIdent(`${m[1]}${m[2]}`);
      if (!ident || flagged.has(m.index! + m[0].length - m[2].length)) continue;
      const spaced = /\s/.test(m[0]);
      if (spaced && /^(19|20)\d\d$/.test(m[2])) continue; // "NZ 2026": a year, not a flight
      // Without the word "flight", only a 2+ digit number, and a space only after the airlines we fly most.
      if (m[2].length < 2 || (spaced && !HOME_AIRLINES.has(m[1]))) continue;
      found.push({ at: offset + m.index!, ident });
    }
    offset += text.length + 1;
  }
  const out: string[] = [];
  for (const f of found.sort((a, b) => a.at - b.at)) if (!out.includes(f.ident)) out.push(f.ident);
  return out.slice(0, MAX_LEGS);
}

// ---------------------------------------------------------------------------
// FlightAware's answer

/** `tz` is the airport's IANA time zone, for the phone's "local time" line. */
export type Airport = { code: string; city: string | null; tz?: string | null };

/** One flight as we keep it: times are epoch ms (null when not known). Delays are worked out from the times. */
export type FlightData = {
  faId: string;
  ident: string;
  origin: Airport;
  destination: Airport;
  scheduledOut: number | null;
  estimatedOut: number | null;
  actualOut: number | null;
  scheduledIn: number | null;
  estimatedIn: number | null;
  /** Wheels down (actual_on), else at the gate (actual_in). */
  landedAt: number | null;
  gateOrigin: string | null;
  terminalOrigin: string | null;
  gateDestination: string | null;
  terminalDestination: string | null;
  cancelled: boolean;
  diverted: boolean;
};

const ms = (v: unknown): number | null => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};
const str = (v: unknown, max = 40): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const airport = (v: unknown): Airport | null => {
  const a = v as { code_iata?: unknown; code?: unknown; city?: unknown; timezone?: unknown } | null;
  const code = str(a?.code_iata, 4) ?? str(a?.code, 5);
  const tz = str(a?.timezone, 60);
  return code ? { code, city: str(a?.city, 60), ...(tz && /^[A-Za-z_]+(\/[A-Za-z_+-]+){0,2}$/.test(tz) ? { tz } : {}) } : null;
};

/**
 * The flights in one AeroAPI /flights/{ident} answer: about two days back and
 * two ahead, possibly on more than one route. FlightAware's own delay numbers
 * are ignored (a cancelled flight came back with minus 1.8 billion seconds);
 * delays are worked out from the times.
 */
export function parseAeroFlights(json: unknown): FlightData[] {
  const list = (json as { flights?: unknown } | null)?.flights;
  if (!Array.isArray(list)) return [];
  const out: FlightData[] = [];
  for (const raw of list) {
    const f = raw as Record<string, unknown>;
    const origin = airport(f.origin);
    const destination = airport(f.destination);
    const faId = str(f.fa_flight_id, 120);
    if (!origin || !destination || !faId) continue;
    const cancelled = f.cancelled === true;
    out.push({
      faId,
      ident: str(f.ident_iata, 8) ?? str(f.ident, 10) ?? "",
      origin,
      destination,
      scheduledOut: ms(f.scheduled_out),
      estimatedOut: cancelled ? null : ms(f.estimated_out),
      actualOut: cancelled ? null : ms(f.actual_out),
      scheduledIn: ms(f.scheduled_in),
      estimatedIn: cancelled ? null : ms(f.estimated_in),
      landedAt: cancelled ? null : (ms(f.actual_on) ?? ms(f.actual_in)),
      gateOrigin: str(f.gate_origin, 8),
      terminalOrigin: str(f.terminal_origin, 8),
      gateDestination: str(f.gate_destination, 8),
      terminalDestination: str(f.terminal_destination, 8),
      cancelled,
      diverted: f.diverted === true,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Which flight the event means

/** How far a flight's departure may be from the event's start and still be the event's flight. */
export const MATCH_WINDOW_MS = 12 * HOUR;
/** Two flights whose departures are this close to the event's start (and neither matches its place) can't be told apart. */
const TIE_MS = 90 * MIN;

export type Pick = { kind: "found"; flight: FlightData } | { kind: "ambiguous"; candidates: FlightData[] } | { kind: "not_found" };

/** Whether the event's place names this airport ("Auckland Airport", "AKL"). */
function placeMatches(place: string | null, a: Airport): boolean {
  if (!place) return false;
  const p = place.toLowerCase();
  return new RegExp(`(^|[^a-z])${a.code.toLowerCase()}([^a-z]|$)`).test(p) || (!!a.city && p.includes(a.city.toLowerCase()));
}

/**
 * The flight the event means, from one lookup's flights: the one departing
 * nearest the event's start, within 12 hours, preferring one whose departure
 * airport is the event's place. The same number on two routes the same day is
 * told apart by time; if two are still close (within 90 minutes of each other)
 * the phone asks which.
 */
export function pickFlight(flights: FlightData[], ident: string, eventStart: number, place: string | null): Pick {
  const near = flights
    .filter((f) => f.ident === ident || f.ident === "")
    .map((f) => ({ f, gap: Math.abs((f.scheduledOut ?? Number.POSITIVE_INFINITY) - eventStart), here: placeMatches(place, f.origin) }))
    .filter((c) => c.gap <= MATCH_WINDOW_MS);
  if (near.length === 0) return { kind: "not_found" };
  const pool = near.some((c) => c.here) ? near.filter((c) => c.here) : near;
  pool.sort((a, b) => a.gap - b.gap);
  const close = pool.filter((c) => c.gap - pool[0].gap < TIE_MS);
  if (close.length > 1) return { kind: "ambiguous", candidates: close.map((c) => c.f) };
  return { kind: "found", flight: pool[0].f };
}

// ---------------------------------------------------------------------------
// When to look

export type CheckState = {
  /** The event's start: the departure until FlightAware says otherwise. */
  eventStart: number;
  data: FlightData | null;
  /** When it was last looked up (null: never). */
  checkedAt: number | null;
  state: FlightState;
  /** Lookups that found no such flight. */
  misses: number;
};

export type FlightState = "waiting" | "found" | "not_found" | "ambiguous";

export const departureAt = (f: FlightData) => f.actualOut ?? f.estimatedOut ?? f.scheduledOut;
export const arrivalAt = (f: FlightData) => f.landedAt ?? f.estimatedIn ?? f.scheduledIn;
/** Scheduled time in the air, for choosing how often to look in the middle of the flight. */
const flightLength = (f: FlightData) =>
  f.scheduledIn !== null && f.scheduledOut !== null ? f.scheduledIn - f.scheduledOut : null;

/** No two lookups closer than this, so a check just before a planned one doesn't add another. */
const MIN_GAP = 8 * MIN;

/**
 * The lookup times, in order, given what is known:
 * - 24 hours, 6 hours and 3 hours before departure, then every 15 minutes in its last hour;
 * - in the air: every 10 minutes for the first 20 minutes and the last hour,
 *   every 30 minutes in between (60 on flights over 6 hours);
 * - after the expected landing, every 10 minutes, three times at most;
 * - none after it has landed or been cancelled.
 * A delay moves the times before departure; nothing is looked up before the 24-hour mark.
 */
export function checkTimes(s: CheckState): number[] {
  const f = s.data;
  if (f && (f.cancelled || f.landedAt !== null)) return [];
  const dep = f ? (departureAt(f) ?? s.eventStart) : s.eventStart;
  const times = [dep - 24 * HOUR, dep - 6 * HOUR, dep - 3 * HOUR, dep - 60 * MIN, dep - 45 * MIN, dep - 30 * MIN, dep - 15 * MIN];
  if (!f) return times;
  // Delayed before take-off: every 30 minutes from 3 hours before the old time until the last hour before the new one.
  const planned = f.scheduledOut;
  if (f.actualOut === null && planned !== null && dep - planned >= DELAY_SHOWN_MIN * MIN) {
    for (let t = planned - 3 * HOUR + 30 * MIN; t < dep - 60 * MIN; t += 30 * MIN) times.push(t);
  }
  const off = f.actualOut ?? dep;
  const arr = arrivalAt(f) ?? off + (flightLength(f) ?? HOUR);
  const middle = (flightLength(f) ?? arr - off) > 6 * HOUR ? 60 * MIN : 30 * MIN;
  times.push(off + 10 * MIN, off + 20 * MIN);
  for (let t = off + 20 * MIN + middle; t < arr - 60 * MIN; t += middle) times.push(t);
  for (let t = Math.max(arr - 60 * MIN, off + 30 * MIN); t <= arr; t += 10 * MIN) times.push(t);
  // Not seen landing yet: three more, 10 minutes apart.
  times.push(arr + 10 * MIN, arr + 20 * MIN, arr + 30 * MIN);
  return [...new Set(times)].sort((a, b) => a - b);
}

/**
 * When to look up this flight next, or null to stop: after it lands or is
 * cancelled, when it can't be found twice (24 hours and 6 hours before), and
 * once the expected landing is half an hour past. An ambiguous flight waits for
 * a person to choose.
 */
export function nextCheckAt(s: CheckState, now: number): number | null {
  if (s.state === "ambiguous") return null;
  if (s.state === "not_found") {
    if (s.misses >= 2) return null;
    const retry = s.eventStart - 6 * HOUR;
    return retry > (s.checkedAt ?? 0) ? Math.max(retry, now) : null;
  }
  const after = s.checkedAt === null ? Number.NEGATIVE_INFINITY : s.checkedAt + MIN_GAP;
  const next = checkTimes(s).find((t) => t >= after && t > (s.checkedAt ?? Number.NEGATIVE_INFINITY));
  if (next === undefined) return null;
  return Math.max(next, now);
}

// ---------------------------------------------------------------------------
// What to say

/** "4:35 pm", "tomorrow 1:10 am" or "Tue 6:40 pm", in Auckland time. */
export function whenText(at: number, now: number): string {
  const day = homeDate(at);
  const today = homeDate(now);
  if (day === today) return clockText(at);
  const tomorrow = homeDate(now + 24 * HOUR);
  if (day === tomorrow) return `tomorrow ${clockText(at)}`;
  const wd = new Date(`${day}T12:00:00Z`).toLocaleDateString("en-NZ", { weekday: "short", timeZone: "UTC" });
  return `${wd} ${clockText(at)}`;
}

/** Minutes late: before take-off against the scheduled departure, after it against the scheduled landing. */
export function delayMinutes(f: FlightData): number {
  if (f.cancelled) return 0;
  const late = (est: number | null, sched: number | null) => (est !== null && sched !== null ? Math.max(0, Math.round((est - sched) / MIN)) : 0);
  if (f.actualOut === null) return late(f.estimatedOut, f.scheduledOut);
  return late(f.landedAt ?? f.estimatedIn, f.scheduledIn);
}

export type Phase = "scheduled" | "boarding" | "late" | "air" | "landed" | "cancelled" | "diverted";

/** Boarding is shown from this long before the (expected) departure. FlightAware doesn't say; it is a guess by time. */
export const BOARDING_MS = 40 * MIN;
/** "Delayed" from this many minutes late. */
export const DELAY_SHOWN_MIN = 15;

export function phaseOf(f: FlightData, now: number): Phase {
  if (f.cancelled) return "cancelled";
  if (f.diverted) return "diverted";
  if (f.landedAt !== null) return "landed";
  if (f.actualOut !== null) return "air";
  const dep = departureAt(f);
  if (dep !== null && now >= dep - BOARDING_MS) return "boarding";
  return "scheduled";
}

/** A gate is only worth saying once it was seen in the hour before departure; earlier ones often change. */
export function gateIsFresh(f: FlightData, checkedAt: number | null): boolean {
  const dep = departureAt(f);
  return !!f.gateOrigin && checkedAt !== null && dep !== null && checkedAt >= dep - 60 * MIN;
}

/** The status in words, for the kitchen strip and the phone: "In the air, lands 4:35 pm". */
export function statusLine(f: FlightData, checkedAt: number | null, now: number): string {
  const phase = phaseOf(f, now);
  const late = delayMinutes(f);
  const dep = departureAt(f);
  const arr = arrivalAt(f);
  switch (phase) {
    case "cancelled":
      return "Cancelled";
    case "diverted":
      return "Diverted";
    case "landed":
      return `Landed ${whenText(f.landedAt!, now)}`;
    case "air":
      return arr !== null ? `In the air, lands ${whenText(arr, now)}` : "In the air";
  }
  if (late >= DELAY_SHOWN_MIN && dep !== null) return `Delayed ${late} min, now leaves ${whenText(dep, now)}`;
  const gate = gateIsFresh(f, checkedAt) ? `gate ${f.gateOrigin}` : null;
  if (phase === "boarding") {
    if (dep !== null && now > dep + 10 * MIN) return `Due to leave ${whenText(dep, now)}, not in the air yet`;
    return gate ? `Boarding, ${gate}` : "Boarding";
  }
  return dep !== null ? `Leaves ${whenText(dep, now)}${gate ? `, ${gate}` : ""}` : "Scheduled";
}

/**
 * The short form for the road's corner, where there is room for a few words:
 * "Lands 6:35 pm", "Delayed 40 min", "Boarding, gate 23", "Landed 6:31 pm".
 */
export function shortLine(f: FlightData, checkedAt: number | null, now: number): string {
  const phase = phaseOf(f, now);
  const dep = departureAt(f);
  const arr = arrivalAt(f);
  if (phase === "cancelled") return "Cancelled";
  if (phase === "diverted") return "Diverted";
  if (phase === "landed") return `Landed ${whenText(f.landedAt!, now)}`;
  if (phase === "air") return arr !== null ? `Lands ${whenText(arr, now)}` : "In the air";
  const late = delayMinutes(f);
  if (late >= DELAY_SHOWN_MIN) return `Delayed ${late} min`;
  if (phase === "boarding") return gateIsFresh(f, checkedAt) ? `Boarding, gate ${f.gateOrigin}` : "Boarding";
  return dep !== null ? `Leaves ${whenText(dep, now)}` : "Scheduled";
}

/** How far along the line the plane is drawn: 0 before take-off, by time in the air, 1 once landed. */
export function progressOf(f: FlightData, now: number): number {
  if (f.landedAt !== null) return 1;
  if (f.actualOut === null || f.cancelled) return 0;
  const arr = arrivalAt(f);
  if (arr === null || arr <= f.actualOut) return 0.5;
  return Math.min(0.97, Math.max(0.03, (now - f.actualOut) / (arr - f.actualOut)));
}

// ---------------------------------------------------------------------------
// What the screens get

/** Whose flight: a household adult (with their face pin) or, on a shared calendar, the event's title. */
export type Traveller = { userId: string; title: null } | { userId: null; title: string };

/** One flight leg as the phones and the kitchen screen see it. */
export type FlightView = {
  eventKey: string;
  leg: number;
  legs: number;
  ident: string;
  state: FlightState;
  /** Typed on the phone rather than found in the event. */
  manual: boolean;
  traveller: Traveller;
  data: FlightData | null;
  /** For "ambiguous": the flights to choose between. */
  candidates: FlightData[];
  checkedAt: number | null;
  /** A lookup limit was reached: the last known status, as of `checkedAt`. */
  paused: "flight" | "day" | "month" | null;
  eventStart: number;
};

/** The kitchen screen shows a flight from 3 hours before departure to 30 minutes after landing (or the cancelled departure). */
export const SHOW_BEFORE_MS = 3 * HOUR;
export const SHOW_AFTER_MS = 30 * MIN;

export function kitchenShows(v: FlightView, now: number): boolean {
  if (v.state !== "found" || !v.data) return false;
  const f = v.data;
  const dep = departureAt(f) ?? v.eventStart;
  if (now < dep - SHOW_BEFORE_MS) return false;
  if (f.landedAt !== null) return now < f.landedAt + SHOW_AFTER_MS;
  if (f.cancelled) return now < (f.scheduledOut ?? v.eventStart) + SHOW_AFTER_MS;
  const arr = arrivalAt(f);
  // No news of landing: hide an hour after it was due, rather than show it in the air for ever.
  return arr === null || now < arr + 60 * MIN;
}

/**
 * One leg per event for the kitchen screen: the leg in the air; else, between
 * legs (the one before has landed), the next one; else the first leg still
 * showing. Ambiguous and missing legs show nothing.
 */
export function currentLegs(views: FlightView[], now: number): FlightView[] {
  const byEvent = new Map<string, FlightView[]>();
  for (const v of views) byEvent.set(v.eventKey, [...(byEvent.get(v.eventKey) ?? []), v]);
  const out: FlightView[] = [];
  for (const legs of byEvent.values()) {
    legs.sort((a, b) => a.leg - b.leg);
    const air = legs.find((v) => v.state === "found" && v.data && phaseOf(v.data, now) === "air");
    if (air) {
      out.push(air);
      continue;
    }
    const waiting = legs.find((v, i) => i > 0 && v.state === "found" && v.data && v.data.actualOut === null && !v.data.cancelled && legs[i - 1].data?.landedAt != null);
    if (waiting) {
      out.push(waiting);
      continue;
    }
    const showing = legs.filter((v) => kitchenShows(v, now));
    const next = showing.find((v) => v.data!.landedAt === null) ?? showing.at(-1);
    if (next) out.push(next);
  }
  return out;
}

/** "In Sydney, next flight leaves 6:40 pm": a later leg waiting while the one before has landed. */
export function betweenLegsLine(v: FlightView, views: FlightView[], now: number): string | null {
  if (v.leg === 0 || !v.data || v.data.actualOut !== null || v.data.cancelled) return null;
  const prev = views.find((p) => p.eventKey === v.eventKey && p.leg === v.leg - 1)?.data;
  if (!prev?.landedAt) return null;
  const dep = departureAt(v.data);
  return `In ${city(prev.destination)}${dep !== null ? `, next flight leaves ${whenText(dep, now)}` : ""}`;
}

/** The kitchen strip's flights (one leg per event), the one in the air first, then the one leaving soonest. */
export function stripFlights(views: FlightView[], now: number): FlightView[] {
  const legs = currentLegs(views, now);
  const rank = (v: FlightView) => {
    const p = phaseOf(v.data!, now);
    return p === "air" ? 0 : p === "landed" || p === "cancelled" || p === "diverted" ? 2 : 1;
  };
  return legs.sort((a, b) => rank(a) - rank(b) || (departureAt(a.data!) ?? a.eventStart) - (departureAt(b.data!) ?? b.eventStart));
}

/** The flights for the kitchen strip, the one in the air first, then the one leaving soonest. */
export function kitchenFlights(views: FlightView[], now: number): FlightView[] {
  const rank = (v: FlightView) => {
    const f = v.data!;
    const p = phaseOf(f, now);
    return p === "air" ? 0 : p === "landed" || p === "cancelled" || p === "diverted" ? 2 : 1;
  };
  return views
    .filter((v) => kitchenShows(v, now))
    .sort((a, b) => rank(a) - rank(b) || (departureAt(a.data!) ?? a.eventStart) - (departureAt(b.data!) ?? b.eventStart));
}

/** The strip's line, with "as of 2:10 pm" when lookups have stopped at a limit. */
export function stripLine(v: FlightView, now: number): string {
  const line = statusLine(v.data!, v.checkedAt, now);
  return v.paused && v.checkedAt !== null ? `${line} · as of ${clockText(v.checkedAt)}` : line;
}

/** "AKL → WLG". */
export const routeText = (f: FlightData) => `${f.origin.code} → ${f.destination.code}`;
export const city = (a: Airport) => a.city ?? a.code;

/** "10:35 am Sydney time", for a place in another time zone; null when it is Auckland's. */
export function localTimeText(at: number, a: Airport): string | null {
  if (!a.tz || a.tz === "Pacific/Auckland") return null;
  try {
    const t = new Intl.DateTimeFormat("en-NZ", { timeZone: a.tz, hour: "numeric", minute: "2-digit", hour12: true }).format(at);
    return `${t.replace(/\s?([ap])\.?m\.?/i, (_, x: string) => ` ${x.toLowerCase()}m`)} ${city(a)} time`;
  } catch {
    return null;
  }
}

/** Gate words for the overlay: "Gate 23, terminal D"; "Gate 29 (may change)" when it was seen more than an hour before departure. */
export function gateText(f: FlightData, checkedAt: number | null): string | null {
  if (!f.gateOrigin) return null;
  const terminal = f.terminalOrigin ? `, terminal ${f.terminalOrigin}` : "";
  return gateIsFresh(f, checkedAt) || f.actualOut !== null ? `Gate ${f.gateOrigin}${terminal}` : `Gate ${f.gateOrigin}${terminal} (may change)`;
}

/** What the phone says under an event with a flight number, by state. */
export function phoneLine(v: FlightView, views: FlightView[], now: number): string {
  if (v.state === "not_found") return `${v.ident} not found on ${dayText(v.eventStart)}: check the number`;
  if (v.state === "ambiguous") return `${v.ident} flies two routes that day: choose which`;
  if (!v.data) {
    if (now < v.eventStart - 24 * HOUR) return `${v.ident}: live status from 24 hours before`;
    return `${v.ident}: no live status`;
  }
  const between = betweenLegsLine(v, views, now);
  const line = between ?? statusLine(v.data, v.checkedAt, now);
  const legs = v.legs > 1 ? ` · leg ${v.leg + 1} of ${v.legs}` : "";
  return `${v.ident} ${routeText(v.data)}${legs} · ${line}${v.paused && v.checkedAt !== null ? ` (as of ${clockText(v.checkedAt)})` : ""}`;
}

/** "Mon 21 Dec", in Auckland. */
function dayText(at: number): string {
  const d = new Date(`${homeDate(at)}T12:00:00Z`);
  return d.toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");
}

// ---------------------------------------------------------------------------
// Notifications and the landing announcement

export type NoticeKind = "departed" | "landed" | "cancelled" | `delay:${number}`;
export type Notice = { kind: NoticeKind; title: string; body: string };

/** News older than this isn't sent (a server that was down, a lookup that ran late). */
const NEWS_MS = 2 * HOUR;

/** The first delay notice at 20 minutes, then another each time it grows by 30. */
export function delayStep(minutes: number): number | null {
  if (minutes < 20) return null;
  return 20 + Math.floor((minutes - 20) / 30) * 30;
}

/** "Sam's flight NZ409" or "Flight NZ409". */
const whose = (name: string | null, ident: string) => (name ? `${name}'s flight ${ident}` : `Flight ${ident}`);

/**
 * Notices for the other adult(s): departed, delayed by 20 minutes or more
 * (again each 30 minutes more), landed, cancelled. The caller sends each kind
 * once. `name` is the traveller's first name, or null on a shared calendar.
 */
export function noticesFor(f: FlightData, ident: string, name: string | null, now: number): Notice[] {
  const out: Notice[] = [];
  const title = "Flight";
  if (f.cancelled) return [{ kind: "cancelled", title, body: `${whose(name, ident)} has been cancelled.` }];
  if (f.landedAt !== null) {
    if (now - f.landedAt < NEWS_MS) {
      const who = name ? `${name} has` : `Flight ${ident} has`;
      out.push({ kind: "landed", title, body: `${who} landed in ${city(f.destination)}, ${clockText(f.landedAt)}.` });
    }
    return out;
  }
  if (f.actualOut !== null && now - f.actualOut < NEWS_MS) {
    const arr = arrivalAt(f);
    out.push({ kind: "departed", title, body: `${whose(name, ident)} has left ${city(f.origin)}${arr ? `, lands ${whenText(arr, now)}` : ""}.` });
  }
  const step = delayStep(delayMinutes(f));
  if (step !== null) {
    const late = delayMinutes(f);
    const body =
      f.actualOut === null
        ? `${whose(name, ident)} is delayed ${late} min, now leaves ${whenText(departureAt(f)!, now)}.`
        : `${whose(name, ident)} is running ${late} min late, now lands ${whenText(arrivalAt(f)!, now)}.`;
    out.push({ kind: `delay:${step}`, title, body });
  }
  return out;
}

/** "Sam has landed in Wellington." On a shared calendar: "Flight NZ409 has landed in Wellington." */
export function landingSentence(f: FlightData, ident: string, name: string | null): string {
  return `${name ?? `Flight ${ident}`} has landed in ${city(f.destination)}.`;
}
