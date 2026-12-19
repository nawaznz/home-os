import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { announcementsFrom } from "../src/shared/announce";
import { DEFAULT_SETTINGS } from "../src/shared/settings";
import {
  checkTimes,
  delayMinutes,
  delayStep,
  detectFlights,
  icaoIdent,
  kitchenFlights,
  kitchenShows,
  landingSentence,
  nextCheckAt,
  noticesFor,
  parseAeroFlights,
  pickFlight,
  progressOf,
  statusLine,
  betweenLegsLine,
  gateText,
  localTimeText,
  phoneLine,
  shortLine,
  stripFlights,
  type CheckState,
  type FlightData,
  type FlightView,
} from "../src/shared/flights";

// Shaped like the AeroAPI answers from check B (19 Dec 2026). Times are UTC; Auckland is UTC+13.
const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "aeroapi", name), "utf8"));
const nz = (day: number, hh: number, mm = 0) => Date.UTC(2026, 11, day, hh - 13, mm);
const MIN = 60_000;
const HOUR = 60 * MIN;

describe("detectFlights", () => {
  it("finds numbers in titles and notes", () => {
    expect(detectFlights("NZ409 to Wellington")).toEqual(["NZ409"]);
    expect(detectFlights("Flight to Sydney (NZ 103)")).toEqual(["NZ103"]);
    expect(detectFlights("Flight JQ 251")).toEqual(["JQ251"]);
    expect(detectFlights("Sydney trip", "Booking ref ABC123. Flight number qf144, seat 12A")).toEqual(["QF144"]);
    expect(detectFlights("NZ0409")).toEqual(["NZ409"]);
  });

  it("splits legs in order and drops repeats", () => {
    expect(detectFlights("NZ123 / NZ456 to London")).toEqual(["NZ123", "NZ456"]);
    expect(detectFlights("QF144 then EK413", "QF144")).toEqual(["QF144", "EK413"]);
  });

  it("ignores things that only look like flight numbers", () => {
    expect(detectFlights("Room B12 meeting")).toEqual([]);
    expect(detectFlights("NZ 2026 conference")).toEqual([]);
    expect(detectFlights("PR 101 review")).toEqual([]); // spaced, and not an airline we fly most
    expect(detectFlights("Level 2, AA1 room")).toEqual([]); // one digit
    expect(detectFlights("nz409 lowercase without the word")).toEqual([]);
    expect(detectFlights("ZZ123")).toEqual([]);
  });

  it("maps to FlightAware's codes", () => {
    expect(icaoIdent("NZ409")).toBe("ANZ409");
    expect(icaoIdent("JQ251")).toBe("JST251");
    expect(icaoIdent("QF144")).toBe("QFA144");
    expect(icaoIdent("ZZ1")).toBeNull();
  });
});

describe("parseAeroFlights with real answers", () => {
  it("reads a multi-day answer and picks the event's day", () => {
    const flights = parseAeroFlights(fixture("nz103.json"));
    expect(flights).toHaveLength(6);
    expect(flights[0]).toMatchObject({ ident: "NZ103", origin: { code: "AKL", city: "Auckland" }, destination: { code: "SYD" } });

    const sunday = pickFlight(flights, "NZ103", nz(20, 9), "Auckland Airport");
    expect(sunday.kind).toBe("found");
    if (sunday.kind === "found") expect(sunday.flight.scheduledOut).toBe(nz(20, 9));

    const wednesday = pickFlight(flights, "NZ103", nz(16, 9), null);
    expect(wednesday.kind).toBe("found");
    if (wednesday.kind === "found") {
      expect(delayMinutes(wednesday.flight)).toBe(103); // our own sum: landed 2:18 pm against 12:35 pm
      expect(statusLine(wednesday.flight, nz(16, 15), nz(16, 15))).toBe("Landed 2:18 pm");
    }
  });

  it("tells the same number on two routes apart by time and place", () => {
    const flights = parseAeroFlights(fixture("qf144.json"));
    const routes = new Set(flights.map((f) => `${f.origin.code}-${f.destination.code}`));
    expect(routes).toEqual(new Set(["AKL-SYD", "APW-AKL"]));

    const out = pickFlight(flights, "QF144", nz(21, 13, 15), null);
    expect(out.kind === "found" && out.flight.origin.code).toBe("AKL");
    const back = pickFlight(flights, "QF144", nz(21, 6, 50), "Apia");
    expect(back.kind === "found" && back.flight.origin.code).toBe("APW");
  });

  it("asks which when two flights with the number are equally near", () => {
    const flights = parseAeroFlights(fixture("qf144.json"));
    // An event at 10 am Monday is 3h10m from Apia's 6:50 am and 3h15m from Auckland's 1:15 pm.
    const pick = pickFlight(flights, "QF144", nz(21, 10), null);
    expect(pick.kind).toBe("ambiguous");
    if (pick.kind === "ambiguous") expect(pick.candidates.map((f) => f.origin.code).sort()).toEqual(["AKL", "APW"]);
    // The event's place settles it.
    const settled = pickFlight(flights, "QF144", nz(21, 10), "Auckland International Airport");
    expect(settled.kind === "found" && settled.flight.origin.code).toBe("AKL");
  });

  it("ignores FlightAware's nonsense delays on a cancelled record", () => {
    const flights = parseAeroFlights(fixture("qf144.json"));
    const cancelled = flights.find((f) => f.cancelled)!;
    expect(cancelled).toBeDefined();
    expect(delayMinutes(cancelled)).toBe(0);
    expect(statusLine(cancelled, null, nz(21, 6))).toBe("Cancelled");
    expect(noticesFor(cancelled, "QF144", "Sam", nz(21, 6)).map((n) => n.kind)).toEqual(["cancelled"]);
    // With no times it can't be matched to an event.
    expect(pickFlight([cancelled], "QF144", nz(18, 12), null).kind).toBe("not_found");
  });

  it("reads wheels-down as landed while still taxiing", () => {
    const flights = parseAeroFlights(fixture("qf144.json"));
    const sat = flights.find((f) => f.scheduledOut === nz(19, 13, 15))!;
    expect(sat.landedAt).toBe(nz(19, 17, 9));
    expect(statusLine(sat, nz(19, 17), nz(19, 17, 12))).toBe("Landed 5:09 pm");
  });

  it("treats \"No flights found\" as not found", () => {
    const flights = parseAeroFlights(fixture("nz421.json"));
    expect(flights).toEqual([]);
    expect(pickFlight(flights, "NZ421", nz(21, 9), null).kind).toBe("not_found");
    expect(parseAeroFlights(null)).toEqual([]);
    expect(parseAeroFlights({ error: "x" })).toEqual([]);
  });

  it("only says the gate once it was seen in the last hour before departure", () => {
    const mon = parseAeroFlights(fixture("nz409.json")).find((f) => f.scheduledOut === nz(21, 8, 15))!;
    expect(mon.gateOrigin).toBe("29");
    // Looked up two days ahead: no gate in the words.
    expect(statusLine(mon, nz(19, 9), nz(21, 7))).toBe("Leaves 8:15 am");
    // Looked up at 7:45 am, boarding from 7:35 am.
    expect(statusLine(mon, nz(21, 7, 45), nz(21, 7, 50))).toBe("Boarding, gate 29");
  });
});

// A made-up AKL to WLG flight for the schedule and wording tests.
const base: FlightData = {
  faId: "ANZ409-test",
  ident: "NZ409",
  origin: { code: "AKL", city: "Auckland" },
  destination: { code: "WLG", city: "Wellington" },
  scheduledOut: nz(21, 8, 15),
  estimatedOut: nz(21, 8, 15),
  actualOut: null,
  scheduledIn: nz(21, 9, 25),
  estimatedIn: nz(21, 9, 25),
  landedAt: null,
  gateOrigin: "29",
  terminalOrigin: "D",
  gateDestination: null,
  terminalDestination: null,
  cancelled: false,
  diverted: false,
};
const flight = (o: Partial<FlightData>): FlightData => ({ ...base, ...o });

describe("status words", () => {
  it("says delays with the new time", () => {
    const f = flight({ estimatedOut: nz(21, 8, 55) });
    expect(statusLine(f, nz(21, 6), nz(21, 6))).toBe("Delayed 40 min, now leaves 8:55 am");
  });
  it("says in the air with the landing time, and tomorrow after midnight", () => {
    const f = flight({ actualOut: nz(21, 8, 20), estimatedIn: nz(21, 9, 30) });
    expect(statusLine(f, nz(21, 8, 30), nz(21, 8, 30))).toBe("In the air, lands 9:30 am");
    const late = flight({ scheduledOut: nz(21, 23), actualOut: nz(21, 23), estimatedIn: nz(22, 1, 10) });
    expect(statusLine(late, nz(21, 23, 30), nz(21, 23, 30))).toBe("In the air, lands tomorrow 1:10 am");
  });
  it("has a short form for the road's corner", () => {
    expect(shortLine(flight({ actualOut: nz(21, 8, 20), estimatedIn: nz(21, 9, 30) }), null, nz(21, 8, 30))).toBe("Lands 9:30 am");
    expect(shortLine(flight({ estimatedOut: nz(21, 8, 55) }), null, nz(21, 6))).toBe("Delayed 40 min");
    expect(shortLine(base, nz(21, 7, 40), nz(21, 7, 45))).toBe("Boarding, gate 29");
    expect(shortLine(flight({ cancelled: true }), null, nz(21, 6))).toBe("Cancelled");
    expect(shortLine(base, null, nz(21, 6))).toBe("Leaves 8:15 am");
  });
  it("moves the plane by time", () => {
    const f = flight({ actualOut: nz(21, 8, 15), estimatedIn: nz(21, 9, 15) });
    expect(progressOf(f, nz(21, 8, 45))).toBeCloseTo(0.5);
    expect(progressOf(base, nz(21, 8))).toBe(0);
    expect(progressOf(flight({ landedAt: nz(21, 9, 20) }), nz(21, 9, 30))).toBe(1);
  });
});

describe("when to look", () => {
  const state = (o: Partial<CheckState>): CheckState => ({ eventStart: nz(21, 8, 15), data: null, checkedAt: null, state: "waiting", misses: 0, ...o });

  it("first looks 24 hours before", () => {
    expect(nextCheckAt(state({}), nz(19, 12))).toBe(nz(20, 8, 15));
    // An event made late is looked up now.
    expect(nextCheckAt(state({}), nz(21, 6))).toBe(nz(21, 6));
  });

  // Lookups up to the expected landing (the normal case); three more follow only if no landing is seen.
  const upToLanding = (f: FlightData) => checkTimes(state({ data: f, state: "found" })).filter((t) => t <= (f.estimatedIn ?? 0)).length;

  it("keeps a 1 hour flight to 13 lookups, 3 hours to 19 and 12 hours to 26", () => {
    const len = (h: number) => flight({ actualOut: nz(21, 8, 15), scheduledIn: nz(21, 8, 15) + h * HOUR, estimatedIn: nz(21, 8, 15) + h * HOUR });
    expect(upToLanding(len(1))).toBe(13);
    expect(upToLanding(len(3))).toBe(19);
    expect(upToLanding(len(12))).toBe(26);
    expect(checkTimes(state({ data: len(1), state: "found" }))).toHaveLength(16);
  });

  it("stays under the per-flight limit when 2 hours late", () => {
    const late = flight({ estimatedOut: nz(21, 10, 15), actualOut: nz(21, 10, 15), estimatedIn: nz(21, 11, 25) });
    expect(checkTimes(state({ data: late, state: "found" })).length).toBeLessThanOrEqual(40);
  });

  it("stops after landing or cancelling, and when twice not found", () => {
    expect(nextCheckAt(state({ data: flight({ landedAt: nz(21, 9, 20) }), state: "found", checkedAt: nz(21, 9, 25) }), nz(21, 9, 30))).toBeNull();
    expect(nextCheckAt(state({ data: flight({ cancelled: true }), state: "found", checkedAt: nz(21, 6) }), nz(21, 6))).toBeNull();
    expect(nextCheckAt(state({ state: "not_found", misses: 1, checkedAt: nz(20, 8, 15) }), nz(20, 9))).toBe(nz(21, 2, 15));
    expect(nextCheckAt(state({ state: "not_found", misses: 2, checkedAt: nz(21, 2, 15) }), nz(21, 3))).toBeNull();
    expect(nextCheckAt(state({ state: "ambiguous", checkedAt: nz(20, 8, 15) }), nz(20, 9))).toBeNull();
  });

  it("looks three times at most after an overdue landing", () => {
    const f = flight({ actualOut: nz(21, 8, 15) });
    expect(nextCheckAt(state({ data: f, state: "found", checkedAt: nz(21, 9, 55) }), nz(21, 9, 56))).toBeNull();
  });
});

describe("kitchen screen", () => {
  const view = (o: Partial<FlightView>): FlightView => ({
    eventKey: "cal|e1",
    leg: 0,
    legs: 1,
    ident: "NZ409",
    state: "found",
    manual: false,
    traveller: { userId: "u1", title: null },
    data: base,
    candidates: [],
    checkedAt: nz(21, 7),
    paused: null,
    eventStart: nz(21, 8, 15),
    ...o,
  });

  it("shows from 3 hours before to 30 minutes after landing", () => {
    expect(kitchenShows(view({}), nz(21, 5, 14))).toBe(false);
    expect(kitchenShows(view({}), nz(21, 5, 16))).toBe(true);
    const landed = view({ data: flight({ actualOut: nz(21, 8, 15), landedAt: nz(21, 9, 20) }) });
    expect(kitchenShows(landed, nz(21, 9, 49))).toBe(true);
    expect(kitchenShows(landed, nz(21, 9, 51))).toBe(false);
  });

  it("shows nothing for an ambiguous or missing flight", () => {
    expect(kitchenShows(view({ state: "ambiguous", data: null }), nz(21, 7))).toBe(false);
    expect(kitchenShows(view({ state: "not_found", data: null }), nz(21, 7))).toBe(false);
  });

  it("puts the one in the air first, then the soonest", () => {
    const air = view({ eventKey: "b", data: flight({ actualOut: nz(21, 8), scheduledOut: nz(21, 8) }) });
    const soon = view({ eventKey: "a", data: flight({ scheduledOut: nz(21, 9), estimatedOut: nz(21, 9) }) });
    expect(kitchenFlights([soon, air], nz(21, 8, 30)).map((v) => v.eventKey)).toEqual(["b", "a"]);
  });
});

describe("notices", () => {
  it("sends delay notices at 20 minutes and every 30 more", () => {
    expect(delayStep(19)).toBeNull();
    expect(delayStep(20)).toBe(20);
    expect(delayStep(49)).toBe(20);
    expect(delayStep(50)).toBe(50);
  });

  it("names the traveller, the city and the time", () => {
    const f = flight({ actualOut: nz(21, 8, 15), landedAt: nz(21, 9, 20) });
    expect(noticesFor(f, "NZ409", "Sam", nz(21, 9, 25))).toEqual([
      { kind: "landed", title: "Flight", body: "Sam has landed in Wellington, 9:20 am." },
    ]);
    expect(landingSentence(f, "NZ409", "Sam")).toBe("Sam has landed in Wellington.");
    expect(landingSentence(f, "NZ409", null)).toBe("Flight NZ409 has landed in Wellington.");
    // Old news isn't sent.
    expect(noticesFor(f, "NZ409", "Sam", nz(21, 12))).toEqual([]);
  });

  it("says departed and delayed", () => {
    const late = flight({ estimatedOut: nz(21, 8, 40) });
    expect(noticesFor(late, "NZ409", null, nz(21, 7)).map((n) => [n.kind, n.body])).toEqual([
      ["delay:20", "Flight NZ409 is delayed 25 min, now leaves 8:40 am."],
    ]);
    const off = flight({ actualOut: nz(21, 8, 20) });
    expect(noticesFor(off, "NZ409", "Sam", nz(21, 8, 30))[0]).toMatchObject({ kind: "departed", body: "Sam's flight NZ409 has left Auckland, lands 9:25 am." });
  });
});

describe("legs, the phone and the announcement", () => {
  const view = (o: Partial<FlightView>): FlightView => ({
    eventKey: "cal|e1",
    leg: 0,
    legs: 1,
    ident: "NZ409",
    state: "found",
    manual: false,
    traveller: { userId: "u1", title: null },
    data: base,
    candidates: [],
    checkedAt: nz(21, 7),
    paused: null,
    eventStart: nz(21, 8, 15),
    ...o,
  });
  const syd: FlightData = {
    ...base,
    faId: "ANZ103-test",
    ident: "NZ103",
    origin: { code: "AKL", city: "Auckland", tz: "Pacific/Auckland" },
    destination: { code: "SYD", city: "Sydney", tz: "Australia/Sydney" },
    scheduledOut: nz(21, 9),
    estimatedOut: nz(21, 9),
    actualOut: nz(21, 9),
    scheduledIn: nz(21, 12, 35),
    estimatedIn: nz(21, 12, 35),
    landedAt: nz(21, 12, 30),
  };
  const onward = flight({ faId: "QF1-test", ident: "QF1", origin: { code: "SYD", city: "Sydney" }, destination: { code: "LHR", city: "London" }, scheduledOut: nz(21, 18, 40), estimatedOut: nz(21, 18, 40), scheduledIn: nz(22, 18), estimatedIn: nz(22, 18) });
  const legs = [view({ leg: 0, legs: 2, ident: "NZ103", data: syd }), view({ leg: 1, legs: 2, ident: "QF1", data: onward, eventStart: nz(21, 12, 30) })];

  it("shows the wait between legs, and one leg per event on the kitchen screen", () => {
    expect(betweenLegsLine(legs[1], legs, nz(21, 14))).toBe("In Sydney, next flight leaves 6:40 pm");
    expect(stripFlights(legs, nz(21, 14)).map((v) => v.ident)).toEqual(["QF1"]);
    const inAir = [view({ leg: 0, legs: 2, ident: "NZ103", data: { ...syd, landedAt: null } }), legs[1]];
    expect(stripFlights(inAir, nz(21, 10)).map((v) => v.ident)).toEqual(["NZ103"]);
    expect(phoneLine(legs[1], legs, nz(21, 14))).toBe("QF1 SYD → LHR · leg 2 of 2 · In Sydney, next flight leaves 6:40 pm");
  });

  it("puts two flights at once in order, in the air first", () => {
    const air = view({ eventKey: "b|1", data: flight({ actualOut: nz(21, 8, 20) }) });
    const later = view({ eventKey: "c|1", ident: "JQ251", data: flight({ ident: "JQ251", scheduledOut: nz(21, 10), estimatedOut: nz(21, 10) }) });
    expect(stripFlights([later, air], nz(21, 8, 30)).map((v) => v.eventKey)).toEqual(["b|1", "c|1"]);
  });

  it("says what the phone shows for each state", () => {
    expect(phoneLine(view({ ident: "NZ999", state: "not_found", data: null }), [], nz(20, 12))).toBe("NZ999 not found on Mon 21 Dec: check the number");
    expect(phoneLine(view({ state: "ambiguous", data: null }), [], nz(20, 12))).toBe("NZ409 flies two routes that day: choose which");
    expect(phoneLine(view({ state: "waiting", data: null }), [], nz(19, 12))).toBe("NZ409: live status from 24 hours before");
    expect(phoneLine(view({ state: "waiting", data: null }), [], nz(21, 7))).toBe("NZ409: no live status");
    expect(phoneLine(view({ paused: "month", checkedAt: nz(21, 7, 10) }), [], nz(21, 7, 30))).toBe("NZ409 AKL → WLG · Leaves 8:15 am (as of 7:10 am)");
  });

  it("gives the other city's own time and says when a gate may change", () => {
    expect(localTimeText(nz(21, 12, 35), syd.destination)).toBe("10:35 am Sydney time");
    expect(localTimeText(nz(21, 9), syd.origin)).toBeNull();
    expect(gateText(base, nz(19, 9))).toBe("Gate 29, terminal D (may change)");
    expect(gateText(base, nz(21, 7, 30))).toBe("Gate 29, terminal D");
  });

  it("announces a landing once, by name, only when turned on", () => {
    const landed = view({ data: flight({ actualOut: nz(21, 8, 15), landedAt: nz(21, 9, 20) }), checkedAt: nz(21, 9, 25) });
    const nameOf = (id: string) => (id === "u1" ? "Sam" : null);
    const said = announcementsFrom([], nameOf, DEFAULT_SETTINGS, nz(21, 9, 26), [landed]);
    expect(said).toEqual([{ key: "landed:ANZ409-test", text: "Sam has landed in Wellington.", at: nz(21, 9, 25), test: false }]);
    expect(announcementsFrom([], nameOf, { ...DEFAULT_SETTINGS, "announce.flights": false }, nz(21, 9, 26), [landed])).toEqual([]);
    const shared = view({ traveller: { userId: null, title: "Nani arrives" }, data: landed.data, checkedAt: nz(21, 9, 25) });
    expect(announcementsFrom([], nameOf, DEFAULT_SETTINGS, nz(21, 9, 26), [shared])[0].text).toBe("Flight NZ409 has landed in Wellington.");
    // An hour later it is old news.
    expect(announcementsFrom([], nameOf, DEFAULT_SETTINGS, nz(21, 10, 30), [landed])).toEqual([]);
  });
});
