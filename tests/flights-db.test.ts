import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { calendarEvent, calendarSource, flight, flightNotice, flightOverride, flightUsage } from "@/server/db/schema";
import { eventsFor } from "@/server/calendar/store";
import {
  checkFlights,
  chooseFlight,
  claimLookup,
  flightsFor,
  flightUsageNow,
  periodsOf,
  sendFlightNotices,
  setFlightNumbers,
  setPushFlights,
} from "@/server/flights";
import { aeroLookup } from "@/server/flights/aeroapi";
import { saveSubscription, type Sender, type Vapid } from "@/server/push";
import { fromGoogle, fromIcs } from "@/server/calendar/normalise";
import type { Viewer } from "@/shared/sync/types";
import { parseAeroFlights } from "@/shared/flights";
import { freshDb, seedHousehold } from "./setup/db";

/**
 * Flights in the database: rows follow the calendar, lookups are claimed
 * against the hard limits before they are made, an ambiguous number waits for
 * a choice (and shows nothing on the kitchen screen), notices go once to the
 * other adult, and one household can't reach another's flights.
 * Answers are AeroAPI-shaped fixtures from check B (19 Dec 2026, Auckland +13:00).
 */

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "aeroapi", name), "utf8"));
const ANSWERS: Record<string, unknown> = {
  ANZ409: fixture("nz409.json"),
  ANZ103: fixture("nz103.json"),
  QFA144: fixture("qf144.json"),
  ANZ421: fixture("nz421.json"),
};
const nz = (day: number, hh: number, mm = 0) => Date.UTC(2026, 11, day, hh - 13, mm);

describe("detection in calendar sync", () => {
  it("keeps only the numbers from a timed event's title and notes", () => {
    const g = fromGoogle(
      {
        id: "g1",
        summary: "Wellington trip",
        description: "Your booking ABC123. Flight NZ 409 departs 8:15am. Seat 14C.",
        start: { dateTime: "2026-12-21T08:15:00+13:00" },
        end: { dateTime: "2026-12-21T09:25:00+13:00" },
      },
      { privacy: "full", role: "owner" },
    )!;
    expect(g.flightIdents).toEqual(["NZ409"]);
    expect(JSON.stringify(g)).not.toContain("Seat 14C");
    expect(JSON.stringify(g)).not.toContain("ABC123");
  });

  it("finds nothing in Busy, private or all-day events", () => {
    const base = { id: "g2", summary: "NZ409 to Wellington", start: { dateTime: "2026-12-21T08:15:00+13:00" }, end: { dateTime: "2026-12-21T09:25:00+13:00" } };
    expect(fromGoogle(base, { privacy: "busy", role: "owner" })!.flightIdents).toBeNull();
    expect(fromGoogle({ ...base, visibility: "private" }, { privacy: "full", role: "owner" })!.flightIdents).toBeNull();
    expect(fromGoogle({ ...base, start: { date: "2026-12-21" }, end: { date: "2026-12-22" } }, { privacy: "full", role: "owner" })!.flightIdents).toBeNull();
  });

  it("reads ICS notes too", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "UID:f1",
      "DTSTART:20261220T191500Z",
      "DTEND:20261220T202500Z",
      "SUMMARY:Off to Wellington",
      "DESCRIPTION:Flight JQ251\\, gate closes 20 min before",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const rows = fromIcs(ics, new Date(nz(19, 0)), new Date(nz(25, 0)), "full");
    expect(rows[0].flightIdents).toEqual(["JQ251"]);
  });
});

describe("flights in the database", () => {
  let db: Db;
  let close: () => Promise<void>;
  let tag = 0;
  beforeAll(async () => {
    ({ db, close } = await freshDb());
  });
  afterAll(async () => close());
  // The timer looks at every household: each test starts with no flights anywhere.
  afterEach(async () => {
    await db.delete(flight);
    await db.delete(flightOverride);
    await db.delete(flightUsage);
    await db.delete(flightNotice);
    await db.delete(calendarEvent);
  });

  type Home = Awaited<ReturnType<typeof seedHousehold>>;
  const newHome = async () => {
    const home = await seedHousehold(db, `f${++tag}`);
    await db.insert(calendarSource).values([
      { householdId: home.householdId, calendarKey: `amal-${tag}`, name: "Amal", shown: true, owner: home.amal.id, colour: "blue", privacy: "full", kitchen: true, family: false },
      { householdId: home.householdId, calendarKey: `family-${tag}`, name: "Family", shown: true, owner: "ours", colour: "orange", privacy: "full", kitchen: true, family: true },
    ]);
    return { ...home, amalCal: `amal-${tag}`, familyCal: `family-${tag}` };
  };
  const addEvent = async (home: { householdId: string }, calendarKey: string, eventId: string, title: string, start: number, end: number, idents: string[] | null, more: Partial<typeof calendarEvent.$inferInsert> = {}) => {
    await db.insert(calendarEvent).values({
      householdId: home.householdId,
      calendarKey,
      eventId,
      icalUid: null,
      allDay: false,
      startsAt: new Date(start),
      endsAt: new Date(end),
      title,
      location: null,
      busy: false,
      tentative: false,
      recurring: false,
      flightIdents: idents,
      ...more,
    });
    return `${calendarKey}|${eventId}`;
  };
  const stub = () => {
    const calls: string[] = [];
    const lookup = async (ident: string) => {
      calls.push(ident);
      return ANSWERS[ident] ?? { flights: [] };
    };
    return { calls, lookup };
  };
  const user = (home: Home, who: "amal" | "bilal"): Viewer => ({ kind: "user", userId: home[who].id, householdId: home.householdId, name: who, members: [] });
  const kitchen = (home: Home): Viewer => ({ kind: "device", deviceId: randomUUID(), householdId: home.householdId, name: "Kitchen", members: [] });
  const rowsOf = (home: Home) => db.select().from(flight).where(eq(flight.householdId, home.householdId));
  const viewFor = async (viewer: Viewer, from: number, to: number) => {
    const { events } = await eventsFor(db, viewer, new Date(from), new Date(to));
    return flightsFor(db, viewer, events);
  };

  it("waits until 24 hours before, then looks once and finds the flight", async () => {
    const home = await newHome();
    await addEvent(home, home.amalCal, "e1", "Wellington", nz(21, 8, 15), nz(21, 9, 25), ["NZ409"]);
    const { calls, lookup } = stub();
    await checkFlights(db, lookup, nz(19, 12));
    expect(calls).toEqual([]);
    const [waiting] = await rowsOf(home);
    expect(waiting).toMatchObject({ state: "waiting", ident: "NZ409", calls: 0 });
    expect(waiting.nextCheckAt?.getTime()).toBe(nz(20, 8, 15));

    await checkFlights(db, lookup, nz(20, 8, 15));
    expect(calls).toEqual(["ANZ409"]);
    const [found] = await rowsOf(home);
    expect(found).toMatchObject({ state: "found", calls: 1 });
    expect((found.data as { scheduledOut: number }).scheduledOut).toBe(nz(21, 8, 15));
    expect(found.nextCheckAt?.getTime()).toBe(nz(21, 2, 15)); // 6 hours before
    expect(await flightUsageNow(db, home.householdId, nz(20, 9))).toMatchObject({ day: 1, month: 1 });

    // The phones and the kitchen screen get it with the event.
    const forKitchen = await viewFor(kitchen(home), nz(21, 0), nz(22, 0));
    expect(forKitchen).toHaveLength(1);
    expect(forKitchen[0]).toMatchObject({ ident: "NZ409", state: "found", traveller: { userId: home.amal.id } });
  });

  it("looks up at once a flight added less than 3 hours before it leaves", async () => {
    const home = await newHome();
    await addEvent(home, home.amalCal, "e1", "Wellington", nz(21, 8, 15), nz(21, 9, 25), ["NZ409"]);
    const { calls, lookup } = stub();
    // The first timer pass after the event reaches the database: made, and looked up in the same pass.
    await checkFlights(db, lookup, nz(21, 6, 15));
    expect(calls).toEqual(["ANZ409"]);
    const [row] = await rowsOf(home);
    expect(row).toMatchObject({ state: "found", calls: 1 });
    expect(row.checkedAt?.getTime()).toBe(nz(21, 6, 15));

    // A number typed on a phone is the same: due at once.
    const amal = { userId: home.amal.id, householdId: home.householdId };
    const key = await addEvent(home, home.amalCal, "e2", "Sydney", nz(21, 9), nz(21, 12, 35), null);
    expect(await setFlightNumbers(db, amal, key, ["NZ103"], nz(21, 6, 20))).toBe("ok");
    const [typed] = (await rowsOf(home)).filter((r) => r.ident === "NZ103");
    expect(typed.nextCheckAt?.getTime()).toBe(nz(21, 6, 20));
  });

  it("stops at the day's and the month's limits, taking nothing from either", async () => {
    const home = await newHome();
    const key = await addEvent(home, home.amalCal, "e1", "Wellington", nz(21, 8, 15), nz(21, 9, 25), ["NZ409"]);
    const { calls, lookup } = stub();
    await checkFlights(db, lookup, nz(19, 12)); // makes the row
    const { day, month } = periodsOf(nz(20, 8, 15));
    await db.insert(flightUsage).values([
      { householdId: home.householdId, period: day, count: 80 },
      { householdId: home.householdId, period: month, count: 100 },
    ]);
    await checkFlights(db, lookup, nz(20, 8, 15));
    expect(calls).toEqual([]);
    const [row] = await rowsOf(home);
    expect(row).toMatchObject({ paused: "day", calls: 0 });
    // The month's count didn't move with the refused day.
    expect(await flightUsageNow(db, home.householdId, nz(20, 9))).toMatchObject({ day: 80, month: 100 });

    await db.update(flightUsage).set({ count: 800 }).where(eq(flightUsage.period, month));
    expect(await claimLookup(db, { householdId: home.householdId, eventKey: key, leg: 0 }, nz(21, 9))).toBe("month");
  });

  it("stops one flight at 40 lookups", async () => {
    const home = await newHome();
    const key = await addEvent(home, home.amalCal, "e1", "Wellington", nz(21, 8, 15), nz(21, 9, 25), ["NZ409"]);
    const { calls, lookup } = stub();
    await checkFlights(db, lookup, nz(19, 12));
    await db.update(flight).set({ calls: 40 }).where(eq(flight.eventKey, key));
    await checkFlights(db, lookup, nz(20, 8, 15));
    expect(calls).toEqual([]);
    const [row] = await rowsOf(home);
    expect(row).toMatchObject({ paused: "flight", nextCheckAt: null });
  });

  it("lets only one of two lookups at once take the last place", async () => {
    const home = await newHome();
    const k1 = await addEvent(home, home.amalCal, "e1", "Wellington", nz(21, 8, 15), nz(21, 9, 25), ["NZ409"]);
    const k2 = await addEvent(home, home.amalCal, "e2", "Sydney", nz(21, 9), nz(21, 12, 35), ["NZ103"]);
    await checkFlights(db, stub().lookup, nz(19, 12));
    await db.insert(flightUsage).values({ householdId: home.householdId, period: periodsOf(nz(20, 9)).day, count: 79 });
    const results = await Promise.all([k1, k2].map((eventKey) => claimLookup(db, { householdId: home.householdId, eventKey, leg: 0 }, nz(20, 9))));
    expect(results.sort()).toEqual(["day", "ok"]);
  });

  it("asks which flight when the same number is equally near on two routes, and shows the kitchen nothing until chosen", async () => {
    const home = await newHome();
    const key = await addEvent(home, home.amalCal, "e1", "QF144", nz(21, 10), nz(21, 13), ["QF144"]);
    const { lookup } = stub();
    await checkFlights(db, lookup, nz(21, 8));
    const [row] = await rowsOf(home);
    expect(row.state).toBe("ambiguous");
    expect(row.nextCheckAt).toBeNull();

    expect(await viewFor(kitchen(home), nz(21, 0), nz(22, 0))).toEqual([]);
    const [onPhone] = await viewFor(user(home, "bilal"), nz(21, 0), nz(22, 0));
    expect(onPhone.candidates.map((c) => c.origin.code).sort()).toEqual(["AKL", "APW"]);

    const akl = onPhone.candidates.find((c) => c.origin.code === "AKL")!;
    expect(await chooseFlight(db, { householdId: home.householdId }, key, 0, akl.faId, nz(21, 8, 5))).toBe("ok");
    const [chosen] = await viewFor(kitchen(home), nz(21, 0), nz(22, 0));
    expect(chosen).toMatchObject({ state: "found", data: { origin: { code: "AKL" } } });

    // Later lookups follow the chosen one.
    await db.update(flight).set({ nextCheckAt: new Date(nz(21, 12)) }).where(eq(flight.eventKey, key));
    await checkFlights(db, lookup, nz(21, 12));
    const [after] = await rowsOf(home);
    expect(after).toMatchObject({ state: "found", chosenFaId: akl.faId });
  });

  it("matches the event's place when the number flies two routes", async () => {
    const home = await newHome();
    await addEvent(home, home.amalCal, "e1", "Flight home", nz(21, 10), nz(21, 13), ["QF144"], { location: "Faleolo International Airport, Apia" });
    await checkFlights(db, stub().lookup, nz(21, 8));
    const [row] = await rowsOf(home);
    expect(row).toMatchObject({ state: "found" });
    expect((row.data as { origin: { code: string } }).origin.code).toBe("APW");
  });

  it("looks twice for a number FlightAware doesn't know, then stops", async () => {
    const home = await newHome();
    await addEvent(home, home.amalCal, "e1", "NZ421", nz(21, 9), nz(21, 10), ["NZ421"]);
    const { calls, lookup } = stub();
    await checkFlights(db, lookup, nz(20, 9));
    let [row] = await rowsOf(home);
    expect(row).toMatchObject({ state: "not_found", misses: 1 });
    expect(row.nextCheckAt?.getTime()).toBe(nz(21, 3));
    await checkFlights(db, lookup, nz(21, 3));
    [row] = await rowsOf(home);
    expect(row).toMatchObject({ state: "not_found", misses: 2, nextCheckAt: null });
    expect(calls).toEqual(["ANZ421", "ANZ421"]);
    // The kitchen screen shows nothing; the phone gets the state to say "check the number".
    expect(await viewFor(kitchen(home), nz(21, 0), nz(22, 0))).toEqual([]);
    expect((await viewFor(user(home, "amal"), nz(21, 0), nz(22, 0)))[0].state).toBe("not_found");
  });

  it("lets a phone type a number, say it isn't a flight, or go back to the event's own", async () => {
    const home = await newHome();
    const key = await addEvent(home, home.amalCal, "e1", "Wellington NZ409", nz(21, 8, 15), nz(21, 9, 25), ["NZ409"]);
    const amal = { userId: home.amal.id, householdId: home.householdId };
    expect(await setFlightNumbers(db, amal, key, ["nz 0423"], nz(19, 12))).toBe("ok");
    expect((await rowsOf(home)).map((r) => r.ident)).toEqual(["NZ423"]);
    const { events } = await eventsFor(db, user(home, "amal"), new Date(nz(21, 0)), new Date(nz(22, 0)));
    expect(events[0].flight).toEqual({ idents: ["NZ423"], manual: true });

    expect(await setFlightNumbers(db, amal, key, [], nz(19, 12))).toBe("ok");
    expect(await rowsOf(home)).toEqual([]);

    expect(await setFlightNumbers(db, amal, key, null, nz(19, 12))).toBe("ok");
    expect((await rowsOf(home)).map((r) => r.ident)).toEqual(["NZ409"]);

    expect(await setFlightNumbers(db, amal, key, ["XX12"], nz(19, 12))).toBe("bad");
    const busy = await addEvent(home, home.amalCal, "e2", "", nz(21, 8), nz(21, 9), null, { busy: true, title: null });
    expect(await setFlightNumbers(db, amal, busy, ["NZ409"], nz(19, 12))).toBe("not_found");
  });

  it("makes legs, and the second starts from where the first lands", async () => {
    const home = await newHome();
    await addEvent(home, home.amalCal, "e1", "NZ409 / NZ529", nz(21, 8, 15), nz(21, 10, 55), ["NZ409", "NZ529"]);
    const lookup = async (ident: string) =>
      ident === "ANZ529"
        ? { flights: [{ ...fixture("nz409.json").flights[0], fa_flight_id: "ANZ529-x", ident_iata: "NZ529", origin: { code_iata: "WLG", city: "Wellington" }, destination: { code_iata: "CHC", city: "Christchurch" }, scheduled_out: "2026-12-20T21:30:00Z", scheduled_in: "2026-12-20T22:25:00Z" }] }
        : ANSWERS[ident];
    await checkFlights(db, lookup, nz(20, 9));
    const rows = (await rowsOf(home)).sort((a, b) => a.leg - b.leg);
    expect(rows.map((r) => [r.leg, r.ident, r.state])).toEqual([
      [0, "NZ409", "found"],
      [1, "NZ529", "waiting"],
    ]);
    expect(rows[1].eventStart.getTime()).toBe(nz(21, 9, 25)); // leg 1's landing
    await db.update(flight).set({ nextCheckAt: new Date(nz(20, 10)) }).where(eq(flight.leg, 1));
    await checkFlights(db, lookup, nz(20, 10));
    const [, second] = (await rowsOf(home)).sort((a, b) => a.leg - b.leg);
    expect(second.state).toBe("found");
    const views = await viewFor(user(home, "amal"), nz(21, 0), nz(22, 0));
    expect(views.map((v) => [v.leg, v.legs])).toEqual([[0, 2], [1, 2]]);
  });

  describe("notices", () => {
    const VAPID: Vapid = { publicKey: "pub", privateKey: "priv", subject: "https://home.example.test" };
    function recorder() {
      const sent: { endpoint: string; payload: Record<string, unknown> }[] = [];
      const send: Sender = async (s, payload) => {
        sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload) });
        return { statusCode: 201 };
      };
      return { sent, opts: { vapid: VAPID, send } };
    }
    const subscribe = (home: Home, name: "amal" | "bilal") =>
      saveSubscription(db, { userId: home[name].id, householdId: home.householdId }, {
        endpoint: `https://push.example.test/send/${name}-${randomUUID()}`,
        keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
      });

    it("tells the other adult once that the traveller landed, by first name and city", async () => {
      const home = await newHome();
      await subscribe(home, "amal");
      await subscribe(home, "bilal");
      const key = await addEvent(home, home.amalCal, "e1", "Wellington", nz(19, 8, 15), nz(19, 9, 25), ["NZ409"]);
      await checkFlights(db, stub().lookup, nz(19, 9, 30)); // Saturday's flight, landed 9:28 am
      const sat = parseAeroFlights(ANSWERS.ANZ409).find((f) => f.scheduledOut === nz(19, 8, 15))!;
      expect((await rowsOf(home))[0].data).toEqual(sat);
      const { sent, opts } = recorder();
      expect(await sendFlightNotices(db, home.householdId, nz(19, 9, 31), opts)).toBe(1);
      expect(await sendFlightNotices(db, home.householdId, nz(19, 9, 32), opts)).toBe(0);
      expect(sent).toHaveLength(1);
      expect(sent[0].endpoint).toContain("/bilal-");
      expect(sent[0].payload).toMatchObject({ title: "Flight", body: "Amal has landed in Wellington, 9:28 am." });
      expect(JSON.stringify(sent[0].payload)).not.toContain(key);
    });

    it("goes to both adults for the family calendar, and not to one who turned it off", async () => {
      const home = await newHome();
      await subscribe(home, "amal");
      await subscribe(home, "bilal");
      await setPushFlights(db, { userId: home.bilal.id, householdId: home.householdId }, false);
      await addEvent(home, home.familyCal, "e1", "Nani arrives", nz(19, 8, 15), nz(19, 9, 25), ["NZ409"]);
      await checkFlights(db, stub().lookup, nz(19, 9, 30));
      const { sent, opts } = recorder();
      await sendFlightNotices(db, home.householdId, nz(19, 9, 31), opts);
      expect(sent.map((s) => s.endpoint.includes("/amal-"))).toEqual([true]);
      expect(sent[0].payload.body).toBe("Flight NZ409 has landed in Wellington, 9:28 am.");
    });
  });

  it("keeps each household's flights to itself", async () => {
    const a = await newHome();
    const b = await newHome();
    const key = await addEvent(a, a.amalCal, "e1", "Wellington", nz(21, 8, 15), nz(21, 9, 25), ["QF144"]);
    await checkFlights(db, stub().lookup, nz(21, 6));
    expect(await viewFor(user(b, "amal"), nz(21, 0), nz(22, 0))).toEqual([]);
    expect(await flightsFor(db, user(b, "amal"), [{ key, flight: { idents: ["QF144"], manual: false } } as never])).toEqual([]);
    expect(await chooseFlight(db, { householdId: b.householdId }, key, 0, "anything")).toBe("not_found");
    expect(await setFlightNumbers(db, { userId: b.amal.id, householdId: b.householdId }, key, ["NZ1"])).toBe("not_found");
    const rows = await db.select().from(flight).where(and(eq(flight.householdId, a.householdId), eq(flight.eventKey, key)));
    expect(rows).toHaveLength(1);
  });
});

describe("the lookup", () => {
  it("is off without a key, never sends the key anywhere but FlightAware, and asks for one page", async () => {
    expect(aeroLookup({})).toBeNull();
    const seen: { url: string; key: string | null }[] = [];
    const http = (async (url: string, init: RequestInit) => {
      seen.push({ url, key: new Headers(init.headers).get("x-apikey") });
      return new Response(JSON.stringify({ flights: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    const lookup = aeroLookup({ FLIGHTAWARE_API_KEY: "k-test" }, http)!;
    expect(await lookup("ANZ409")).toEqual({ flights: [] });
    expect(seen).toEqual([{ url: "https://aeroapi.flightaware.com/aeroapi/flights/ANZ409?max_pages=1", key: "k-test" }]);
    await expect(lookup("../x")).rejects.toThrow();
  });

  it("refuses the stand-in in production", () => {
    expect(aeroLookup({ FLIGHTS_STAND_IN: "x.json", NODE_ENV: "production" })).toBeNull();
  });
});
