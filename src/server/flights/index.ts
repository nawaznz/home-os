/**
 * Flights on the calendar (src/shared/flights.ts for the rules).
 *
 * - `checkFlights` runs from the timer each minute: it keeps one `flight` row
 *   per leg of each event that names a flight (found in the event, or typed on
 *   a phone), looks up the ones that are due, within the hard limits counted in
 *   the database, and sends the notices.
 * - Each lookup claims its place in the counts first (per flight, per Auckland
 *   day, per month), in one transaction, so two servers can't pass a limit.
 * - Nothing about a flight is logged: only counts and error kinds.
 */
import { createHash } from "node:crypto";
import { and, asc, eq, gte, inArray, isNotNull, lt, lte, sql } from "drizzle-orm";
import type { CalEvent } from "@/shared/calendar";
import { OURS } from "@/shared/calendar";
import {
  arrivalAt,
  icaoIdent,
  MAX_LEGS,
  nextCheckAt,
  noticesFor,
  normaliseIdent,
  parseAeroFlights,
  PER_DAY_LIMIT,
  PER_FLIGHT_LIMIT,
  PER_MONTH_LIMIT,
  pickFlight,
  type FlightData,
  type FlightState,
  type FlightView,
  type Traveller,
} from "@/shared/flights";
import type { Viewer } from "@/shared/sync/types";
import { homeDate } from "@/shared/time";
import type { Db } from "../db/client";
import { appUser, calendarEvent, calendarSource, flight, flightNotice, flightOverride, flightUsage, personProfile } from "../db/schema";
import { logSafely } from "../log";
import { pushTo, type PushOptions } from "../push";
import { announceCalendar } from "../calendar/store";
import type { Lookup } from "./aeroapi";

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Flights are kept for events starting in this window around now. */
const KEEP_BEFORE = 36 * HOUR;
const KEEP_AHEAD = 3 * 24 * HOUR;
/** FlightAware's Personal tier allows 10 lookups a minute; stay under it. */
const PER_PASS = 8;
/** After a failed lookup (FlightAware down, a time-out), try again in this long. */
const RETRY_MS = 10 * MIN;
const PUSH_TTL = 2 * 60 * 60;

type Row = typeof flight.$inferSelect;
type Event = { key: string; start: Date; location: string | null; idents: string[] };

export const eventKeyOf = (calendarKey: string, eventId: string) => `${calendarKey}|${eventId}`;

/** The Auckland day and month a lookup is counted in. */
export function periodsOf(now: number) {
  const day = homeDate(now);
  return { day, month: day.slice(0, 7) };
}

/** The events of one household that name a flight now: typed on a phone first, else found in the event. */
async function flightEvents(db: Db, householdId: string, now: number): Promise<Event[]> {
  const rows = await db
    .select({
      calendarKey: calendarEvent.calendarKey,
      eventId: calendarEvent.eventId,
      start: calendarEvent.startsAt,
      location: calendarEvent.location,
      found: calendarEvent.flightIdents,
      typed: flightOverride.idents,
    })
    .from(calendarEvent)
    .leftJoin(
      flightOverride,
      and(eq(flightOverride.householdId, calendarEvent.householdId), eq(flightOverride.eventKey, sql`${calendarEvent.calendarKey} || '|' || ${calendarEvent.eventId}`)),
    )
    .where(
      and(
        eq(calendarEvent.householdId, householdId),
        eq(calendarEvent.allDay, false),
        eq(calendarEvent.busy, false),
        gte(calendarEvent.startsAt, new Date(now - KEEP_BEFORE)),
        lt(calendarEvent.startsAt, new Date(now + KEEP_AHEAD)),
        sql`(${calendarEvent.flightIdents} is not null or ${flightOverride.idents} is not null)`,
      ),
    );
  const seen = new Set<string>();
  const out: Event[] = [];
  for (const r of rows) {
    const key = eventKeyOf(r.calendarKey, r.eventId);
    if (seen.has(key)) continue;
    seen.add(key);
    const idents = (r.typed ?? r.found ?? []).slice(0, MAX_LEGS);
    if (idents.length) out.push({ key, start: r.start, location: r.location, idents });
  }
  return out;
}

/**
 * Brings the household's flight rows in line with its events: a new event or
 * leg gets a waiting row, a changed number starts afresh, a moved event moves
 * its first leg, and rows for events that are gone (or no longer flights) go.
 * A later leg waits for the one before it: it starts when that one lands.
 */
export async function reconcileFlights(db: Db, householdId: string, now = Date.now()): Promise<Row[]> {
  const events = await flightEvents(db, householdId, now);
  const rows = await db.select().from(flight).where(eq(flight.householdId, householdId));
  const byKey = new Map(rows.map((r) => [`${r.eventKey}#${r.leg}`, r]));
  const keep = new Set<string>();
  for (const e of events) {
    let prev: Row | null = null;
    for (let leg = 0; leg < e.idents.length; leg++) {
      const id = `${e.key}#${leg}`;
      keep.add(id);
      const ident = e.idents[leg];
      const prevData = (prev as Row | null)?.data as FlightData | null | undefined;
      const start = leg === 0 ? e.start : new Date((prevData && arrivalAt(prevData)) ?? e.start.getTime());
      // A later leg is looked up only once the one before it is found.
      const blocked: boolean = leg > 0 && (prev as Row | null)?.state !== "found";
      let row = byKey.get(id);
      if (!row || row.ident !== ident) {
        const fresh = { householdId, eventKey: e.key, leg, ident, eventStart: start, state: "waiting", nextCheckAt: null as Date | null };
        if (!blocked) fresh.nextCheckAt = dateOrNull(nextCheckAt({ eventStart: start.getTime(), data: null, checkedAt: null, state: "waiting", misses: 0 }, now));
        [row] = await db
          .insert(flight)
          .values(fresh)
          .onConflictDoUpdate({
            target: [flight.householdId, flight.eventKey, flight.leg],
            set: { ...fresh, chosenFaId: null, data: null, candidates: null, checkedAt: null, misses: 0, paused: null, updatedAt: new Date(now) },
          })
          .returning();
      } else if (row.eventStart.getTime() !== start.getTime() || (leg > 0 && !blocked && !row.paused && row.state === "waiting" && row.nextCheckAt === null)) {
        // Moved (or the leg before was just found): look again on the new schedule; a "not found" gets its tries back.
        const state = (row.state === "not_found" ? "waiting" : row.state) as FlightState;
        const misses = row.state === "not_found" ? 0 : row.misses;
        const next: number | null = blocked ? null : nextCheckAt({ eventStart: start.getTime(), data: row.data as FlightData | null, checkedAt: row.checkedAt?.getTime() ?? null, state, misses }, now);
        [row] = await db
          .update(flight)
          .set({ eventStart: start, state, misses, nextCheckAt: dateOrNull(next), updatedAt: new Date(now) })
          .where(and(eq(flight.householdId, householdId), eq(flight.eventKey, e.key), eq(flight.leg, leg)))
          .returning();
      }
      prev = row;
    }
  }
  const gone = rows.filter((r) => !keep.has(`${r.eventKey}#${r.leg}`));
  for (const r of gone) {
    await db.delete(flight).where(and(eq(flight.householdId, householdId), eq(flight.eventKey, r.eventKey), eq(flight.leg, r.leg)));
  }
  return db.select().from(flight).where(eq(flight.householdId, householdId));
}

const dateOrNull = (ms: number | null) => (ms === null ? null : new Date(ms));

type Claim = "ok" | "flight" | "day" | "month";

/** Takes one lookup from the flight's, the day's and the month's allowance, or says which is spent. Nothing is taken unless all three allow it. */
export async function claimLookup(db: Db, row: Pick<Row, "householdId" | "eventKey" | "leg">, now = Date.now()): Promise<Claim> {
  const { day, month } = periodsOf(now);
  return db
    .transaction(async (tx) => {
      const took = await tx
        .update(flight)
        .set({ calls: sql`${flight.calls} + 1` })
        .where(and(eq(flight.householdId, row.householdId), eq(flight.eventKey, row.eventKey), eq(flight.leg, row.leg), lt(flight.calls, PER_FLIGHT_LIMIT)))
        .returning({ calls: flight.calls });
      if (took.length === 0) throw new Refused("flight");
      for (const [period, limit, kind] of [[day, PER_DAY_LIMIT, "day"], [month, PER_MONTH_LIMIT, "month"]] as const) {
        const [counted] = await tx
          .insert(flightUsage)
          .values({ householdId: row.householdId, period, count: 1 })
          .onConflictDoUpdate({
            target: [flightUsage.householdId, flightUsage.period],
            set: { count: sql`${flightUsage.count} + 1` },
            setWhere: sql`${flightUsage.count} < ${limit}`,
          })
          .returning({ count: flightUsage.count });
        if (!counted) throw new Refused(kind);
      }
      return "ok" as const;
    })
    .catch((err) => {
      if (err instanceof Refused) return err.kind;
      throw err;
    });
}

class Refused extends Error {
  constructor(readonly kind: Exclude<Claim, "ok">) {
    super("refused");
  }
}

export type FlightUsage = { day: number; month: number; dayLimit: number; monthLimit: number; flightLimit: number };

/** This household's lookups today and this month (Auckland), for Settings. */
export async function flightUsageNow(db: Db, householdId: string, now = Date.now()): Promise<FlightUsage> {
  const { day, month } = periodsOf(now);
  const rows = await db
    .select()
    .from(flightUsage)
    .where(and(eq(flightUsage.householdId, householdId), inArray(flightUsage.period, [day, month])));
  const count = (p: string) => rows.find((r) => r.period === p)?.count ?? 0;
  return { day: count(day), month: count(month), dayLimit: PER_DAY_LIMIT, monthLimit: PER_MONTH_LIMIT, flightLimit: PER_FLIGHT_LIMIT };
}

/** What one lookup's answer means for a row. */
export function applyAnswer(row: Row, flights: FlightData[], place: string | null, now: number) {
  const prevData = row.data as FlightData | null;
  const chosen = row.chosenFaId ? flights.find((f) => f.faId === row.chosenFaId) : undefined;
  const pick = chosen
    ? ({ kind: "found", flight: chosen } as const)
    : prevData
      ? // Already found: follow the same flight, even once it has moved more than 12 hours.
        (() => {
          const same = flights.find((f) => f.faId === prevData.faId);
          return same ? ({ kind: "found", flight: same } as const) : pickFlight(flights, row.ident, row.eventStart.getTime(), place);
        })()
      : pickFlight(flights, row.ident, row.eventStart.getTime(), place);
  let state: FlightState;
  let data: FlightData | null = prevData;
  let candidates: FlightData[] | null = null;
  let misses = row.misses;
  if (pick.kind === "found") {
    state = "found";
    data = pick.flight;
  } else if (pick.kind === "ambiguous") {
    state = "ambiguous";
    data = null;
    candidates = pick.candidates;
  } else if (prevData) {
    // Gone from FlightAware's list (long after it flew): keep what we last saw.
    state = "found";
  } else {
    state = "not_found";
    misses += 1;
  }
  const next = nextCheckAt({ eventStart: row.eventStart.getTime(), data, checkedAt: now, state, misses }, now);
  return { state, data, candidates, misses, nextCheckAt: dateOrNull(next) };
}

/**
 * The timer's work for flights: for every household, keep the rows in line,
 * look up the due ones (at most PER_PASS in all), tell devices when anything
 * changed, and send the notices.
 */
export async function checkFlights(db: Db, lookup: Lookup | null, now = Date.now(), opts: PushOptions = {}): Promise<{ looked: number }> {
  if (!lookup) return { looked: 0 };
  const households = await db.selectDistinct({ id: calendarEvent.householdId }).from(calendarEvent).where(isNotNull(calendarEvent.flightIdents));
  const withTyped = await db.selectDistinct({ id: flightOverride.householdId }).from(flightOverride);
  const withRows = await db.selectDistinct({ id: flight.householdId }).from(flight);
  const ids = [...new Set([...households, ...withTyped, ...withRows].map((h) => h.id))];
  let looked = 0;
  for (const householdId of ids) {
    try {
      await reconcileFlights(db, householdId, now);
    } catch (err) {
      logSafely("flight rows failed", err);
    }
  }
  const due = await db
    .select()
    .from(flight)
    .where(and(lte(flight.nextCheckAt, new Date(now)), inArray(flight.householdId, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"])))
    .orderBy(asc(flight.nextCheckAt))
    .limit(PER_PASS);
  const changed = new Set<string>();
  for (const row of due) {
    const where = and(eq(flight.householdId, row.householdId), eq(flight.eventKey, row.eventKey), eq(flight.leg, row.leg));
    try {
      const claim = await claimLookup(db, row, now);
      if (claim !== "ok") {
        // At a limit: stop looking; the screens show the last status with its time.
        await db.update(flight).set({ paused: claim, nextCheckAt: claim === "flight" ? null : row.nextCheckAt, updatedAt: new Date(now) }).where(where);
        if (row.paused !== claim) changed.add(row.householdId);
        if (claim === "flight") continue;
        // A day or month limit holds for the whole household until the period turns.
        continue;
      }
      const ident = icaoIdent(row.ident);
      if (!ident) {
        await db.update(flight).set({ state: "not_found", nextCheckAt: null, checkedAt: new Date(now) }).where(where);
        continue;
      }
      looked++;
      let answer: unknown;
      try {
        answer = await lookup(ident);
      } catch (err) {
        logSafely("flight lookup failed", err);
        await db.update(flight).set({ nextCheckAt: new Date(now + RETRY_MS) }).where(where);
        continue;
      }
      const place = await placeOf(db, row);
      const next = applyAnswer(row, parseAeroFlights(answer), place, now);
      await db
        .update(flight)
        .set({ ...next, checkedAt: new Date(now), paused: null, updatedAt: new Date(now) })
        .where(where);
      changed.add(row.householdId);
    } catch (err) {
      logSafely("flight check failed", err);
    }
  }
  for (const householdId of changed) {
    try {
      await reconcileFlights(db, householdId, now); // later legs start from the new landing time
      await announceCalendar(db, householdId);
      await sendFlightNotices(db, householdId, now, opts);
    } catch (err) {
      logSafely("flight notices failed", err);
    }
  }
  if (looked > 0) console.log(`flight lookups: ${looked}`);
  return { looked };
}

/** Where to match the flight's departure airport: the event's place for the first leg, the leg before's destination after that. */
async function placeOf(db: Db, row: Row): Promise<string | null> {
  if (row.leg > 0) {
    const [prev] = await db
      .select({ data: flight.data })
      .from(flight)
      .where(and(eq(flight.householdId, row.householdId), eq(flight.eventKey, row.eventKey), eq(flight.leg, row.leg - 1)));
    return (prev?.data as FlightData | null)?.destination.code ?? null;
  }
  const [calendarKey, ...rest] = row.eventKey.split("|");
  const [ev] = await db
    .select({ location: calendarEvent.location })
    .from(calendarEvent)
    .where(and(eq(calendarEvent.householdId, row.householdId), eq(calendarEvent.calendarKey, calendarKey), eq(calendarEvent.eventId, rest.join("|"))));
  return ev?.location ?? null;
}

/** Who is flying: the adult whose calendar (or Home OS event) it is, else the event's title. */
async function travellers(db: Db, householdId: string, eventKeys: string[]): Promise<Map<string, { userId: string | null; title: string }>> {
  const out = new Map<string, { userId: string | null; title: string }>();
  if (eventKeys.length === 0) return out;
  const rows = await db
    .select({ calendarKey: calendarEvent.calendarKey, eventId: calendarEvent.eventId, title: calendarEvent.title, forWhom: calendarEvent.forWhom, owner: calendarSource.owner, family: calendarSource.family })
    .from(calendarEvent)
    .innerJoin(calendarSource, and(eq(calendarSource.householdId, calendarEvent.householdId), eq(calendarSource.calendarKey, calendarEvent.calendarKey)))
    .where(and(eq(calendarEvent.householdId, householdId), inArray(sql`${calendarEvent.calendarKey} || '|' || ${calendarEvent.eventId}`, eventKeys)));
  for (const r of rows) {
    const person = r.forWhom && r.forWhom !== OURS ? r.forWhom : !r.family && r.owner !== OURS ? r.owner : null;
    out.set(eventKeyOf(r.calendarKey, r.eventId), { userId: person, title: r.title ?? "Flight" });
  }
  return out;
}

const tagOf = (eventKey: string, leg: number) => `flight-${createHash("sha256").update(`${eventKey}#${leg}`).digest("hex").slice(0, 16)}`;

/**
 * Departed, delayed, landed and cancelled, to the adults who want them, other
 * than the traveller. Each claimed in the database before sending; given back
 * if nothing got through.
 */
export async function sendFlightNotices(db: Db, householdId: string, now = Date.now(), opts: PushOptions = {}): Promise<number> {
  const rows = (await db.select().from(flight).where(and(eq(flight.householdId, householdId), eq(flight.state, "found")))).filter((r) => r.data);
  if (rows.length === 0) return 0;
  const who = await travellers(db, householdId, [...new Set(rows.map((r) => r.eventKey))]);
  const adults = await db
    .select({ id: appUser.id, name: appUser.name, wants: personProfile.pushFlights })
    .from(appUser)
    .leftJoin(personProfile, eq(personProfile.userId, appUser.id))
    .where(eq(appUser.householdId, householdId));
  let sent = 0;
  for (const r of rows) {
    const t = who.get(r.eventKey);
    if (!t) continue;
    const name = t.userId ? (adults.find((a) => a.id === t.userId)?.name.split(/\s+/)[0] ?? null) : null;
    const to = adults.filter((a) => a.wants !== false && a.id !== t.userId).map((a) => a.id);
    if (to.length === 0) continue;
    for (const n of noticesFor(r.data as FlightData, r.ident, name, now)) {
      const claimed = await db
        .insert(flightNotice)
        .values({ householdId, eventKey: r.eventKey, leg: r.leg, kind: n.kind, sentAt: new Date(now) })
        .onConflictDoNothing()
        .returning({ kind: flightNotice.kind });
      if (claimed.length === 0) continue;
      const result = await pushTo(db, to, { title: n.title, body: n.body, url: "/?tab=calendar", tag: tagOf(r.eventKey, r.leg) }, PUSH_TTL, opts);
      // Nothing got through (no phone subscribed, or all failed): give the claim back, so a later pass tries again while it is news.
      if (result.sent === 0) {
        await db
          .delete(flightNotice)
          .where(and(eq(flightNotice.householdId, householdId), eq(flightNotice.eventKey, r.eventKey), eq(flightNotice.leg, r.leg), eq(flightNotice.kind, n.kind)));
      }
      sent += result.sent;
    }
  }
  // Old claims are no use once the flight is long gone.
  await db.delete(flightNotice).where(and(eq(flightNotice.householdId, householdId), lt(flightNotice.sentAt, new Date(now - 7 * 24 * HOUR))));
  if (sent > 0) console.log(`flight notices: ${sent} sent`);
  return sent;
}

/**
 * The flights for the events a viewer was sent. The kitchen screen gets only
 * flights that were found (an ambiguous one shows nothing there until chosen);
 * guest mode is the caller's check, as for the events themselves.
 */
export async function flightsFor(db: Db, viewer: Viewer, events: CalEvent[]): Promise<FlightView[]> {
  const keys = events.filter((e) => e.flight).map((e) => e.key);
  if (keys.length === 0) return [];
  const rows = await db
    .select()
    .from(flight)
    .where(and(eq(flight.householdId, viewer.householdId), inArray(flight.eventKey, keys)))
    .orderBy(asc(flight.eventKey), asc(flight.leg));
  const who = await travellers(db, viewer.householdId, [...new Set(rows.map((r) => r.eventKey))]);
  const legs = new Map<string, number>();
  for (const r of rows) legs.set(r.eventKey, (legs.get(r.eventKey) ?? 0) + 1);
  const manual = new Set(events.filter((e) => e.flight?.manual).map((e) => e.key));
  return rows
    .filter((r) => viewer.kind === "user" || r.state === "found")
    .map((r) => {
      const t = who.get(r.eventKey);
      const traveller: Traveller = t?.userId ? { userId: t.userId, title: null } : { userId: null, title: t?.title ?? "Flight" };
      return {
        eventKey: r.eventKey,
        leg: r.leg,
        legs: legs.get(r.eventKey) ?? 1,
        ident: r.ident,
        state: r.state as FlightState,
        manual: manual.has(r.eventKey),
        traveller,
        data: (r.data as FlightData | null) ?? null,
        candidates: viewer.kind === "user" ? ((r.candidates as FlightData[] | null) ?? []) : [],
        checkedAt: r.checkedAt?.getTime() ?? null,
        paused: (r.paused as FlightView["paused"]) ?? null,
        eventStart: r.eventStart.getTime(),
      };
    });
}

/** The flight numbers typed or found for each event, for the phone's Flight field. */
export async function flightIdentsFor(db: Db, householdId: string, eventKeys: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (eventKeys.length === 0) return out;
  const rows = await db
    .select({ eventKey: flightOverride.eventKey, idents: flightOverride.idents })
    .from(flightOverride)
    .where(and(eq(flightOverride.householdId, householdId), inArray(flightOverride.eventKey, eventKeys)));
  for (const r of rows) out.set(r.eventKey, r.idents);
  return out;
}

/** Whether an event exists for this household and can carry a flight (timed, not Busy). */
async function eventFor(db: Db, householdId: string, eventKey: string) {
  const i = eventKey.indexOf("|");
  if (i < 1) return null;
  const [ev] = await db
    .select({ allDay: calendarEvent.allDay, busy: calendarEvent.busy })
    .from(calendarEvent)
    .where(and(eq(calendarEvent.householdId, householdId), eq(calendarEvent.calendarKey, eventKey.slice(0, i)), eq(calendarEvent.eventId, eventKey.slice(i + 1))));
  return ev && !ev.allDay && !ev.busy ? ev : null;
}

/**
 * Sets the flight numbers for an event from a phone: a list (it is a flight,
 * these legs), an empty list ("Not a flight"), or null (go back to what the
 * event itself says). Only in our database; nothing is written to Google.
 */
export async function setFlightNumbers(
  db: Db,
  viewer: { userId: string; householdId: string },
  eventKey: string,
  raw: string[] | null,
  now = Date.now(),
): Promise<"ok" | "not_found" | "bad"> {
  if (!(await eventFor(db, viewer.householdId, eventKey))) return "not_found";
  if (raw === null) {
    await db.delete(flightOverride).where(and(eq(flightOverride.householdId, viewer.householdId), eq(flightOverride.eventKey, eventKey)));
  } else {
    const idents = raw.map(normaliseIdent);
    if (idents.some((i) => i === null) || idents.length > MAX_LEGS) return "bad";
    const list = [...new Set(idents as string[])];
    await db
      .insert(flightOverride)
      .values({ householdId: viewer.householdId, eventKey, idents: list, setBy: viewer.userId, updatedAt: new Date(now) })
      .onConflictDoUpdate({ target: [flightOverride.householdId, flightOverride.eventKey], set: { idents: list, setBy: viewer.userId, updatedAt: new Date(now) } });
  }
  await reconcileFlights(db, viewer.householdId, now);
  await announceCalendar(db, viewer.householdId);
  return "ok";
}

/** Chooses between two equally near flights with the same number. */
export async function chooseFlight(
  db: Db,
  viewer: { householdId: string },
  eventKey: string,
  leg: number,
  faId: string,
  now = Date.now(),
): Promise<"ok" | "not_found"> {
  const where = and(eq(flight.householdId, viewer.householdId), eq(flight.eventKey, eventKey), eq(flight.leg, leg));
  const [row] = await db.select().from(flight).where(where);
  const pick = ((row?.candidates as FlightData[] | null) ?? []).find((f) => f.faId === faId);
  if (!row || !pick) return "not_found";
  const next = nextCheckAt({ eventStart: row.eventStart.getTime(), data: pick, checkedAt: row.checkedAt?.getTime() ?? null, state: "found", misses: 0 }, now);
  await db
    .update(flight)
    .set({ chosenFaId: faId, state: "found", data: pick, candidates: null, nextCheckAt: dateOrNull(next), updatedAt: new Date(now) })
    .where(where);
  await reconcileFlights(db, viewer.householdId, now);
  await announceCalendar(db, viewer.householdId);
  return "ok";
}

/** Typed flight numbers for events long gone are cleared after 60 days. */
export async function pruneFlightOverrides(db: Db, now = Date.now()) {
  await db.delete(flightOverride).where(lt(flightOverride.updatedAt, new Date(now - 60 * 24 * HOUR)));
}

export async function pushFlightsWanted(db: Db, userId: string): Promise<boolean> {
  const [row] = await db.select({ on: personProfile.pushFlights }).from(personProfile).where(eq(personProfile.userId, userId));
  return row?.on ?? true;
}

export async function setPushFlights(db: Db, who: { userId: string; householdId: string }, on: boolean) {
  await db
    .insert(personProfile)
    .values({ userId: who.userId, householdId: who.householdId, pushFlights: on })
    .onConflictDoUpdate({ target: personProfile.userId, set: { pushFlights: on, updatedAt: new Date() } });
}
