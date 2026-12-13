/**
 * Planes overhead: which aircraft are shown, how they are described, how
 * politely the outside services are asked (cached, a fallback, a pause after
 * failures, a limit on route lookups), the guest rule and the daily tally.
 * Central Auckland only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/server/db/client";
import { setGuest } from "@/server/guest";
import {
  aircraftNear,
  FAILURE_PAUSE_MS,
  parseRoute,
  planesFor,
  POSITIONS_FRESH_MS,
  resetPlaneCaches,
  ROUTE_LOOKUPS_PER_POLL,
} from "@/server/planes";
import {
  compass,
  crossDirection,
  describeType,
  flightText,
  inQuietHours,
  nearbyPlanes,
  planeLabel,
  routeText,
  type RawAircraft,
} from "@/shared/planes";
import { DEFAULT_SETTINGS, settingsPatchSchema, type SettingValues } from "@/shared/settings";
import type { Viewer } from "@/shared/sync/types";
import { freshDb, seedHousehold } from "./setup/db";

const HOME = { lat: -36.8485, lon: 174.7633, label: "Auckland Central" };
const RULES = { radiusKm: 8, minAltitudeFt: 500 };
/** 1 pm on 13 December in Auckland (NZDT, +13). */
const NOON = Date.parse("2026-12-13T13:00+13:00");

function plane(over: Partial<RawAircraft> = {}): RawAircraft {
  return {
    hex: "C8203A",
    flight: "ANZ422  ",
    r: "ZK-OYA",
    t: "A21N",
    alt_baro: 4200,
    gs: 196,
    track: 340,
    baro_rate: -900,
    lat: -36.86,
    lon: 174.75,
    dst: 0.9,
    dir: 152,
    seen_pos: 1.2,
    ...over,
  };
}

describe("which planes are shown", () => {
  it("keeps airborne planes within the radius and above the minimum altitude, nearest first", () => {
    const raw = [
      plane({ hex: "far", dst: 3 }),
      plane({ hex: "near", dst: 1 }),
      plane({ hex: "ground", alt_baro: "ground" }),
      plane({ hex: "low", alt_baro: 300 }),
      plane({ hex: "outside", dst: 5 * 1.852 }), // 9.3 km
      plane({ hex: "nopos", lat: undefined }),
      plane({ hex: "stale", seen_pos: 120 }),
      { r: "GND", t: "GND", alt_baro: "ground" } as RawAircraft,
    ];
    expect(nearbyPlanes(raw, HOME, RULES).map((p) => p.hex)).toEqual(["near", "far"]);
  });

  it("works out distance itself when the feed gives none", () => {
    const [p] = nearbyPlanes([plane({ dst: undefined, dir: undefined, lat: -36.87, lon: 174.78 })], HOME, RULES);
    expect(p.distanceKm).toBeGreaterThan(2);
    expect(p.distanceKm).toBeLessThan(4);
    expect(p.bearingDeg).toBeGreaterThan(90);
    expect(p.bearingDeg).toBeLessThan(180);
  });

  it("describes the plane the way the Stitch design does", () => {
    const [p] = nearbyPlanes([plane()], HOME, RULES);
    expect(p.callsign).toBe("ANZ422");
    expect(planeLabel({ ...p, airline: "Air New Zealand" })).toBe("Air New Zealand · A321neo");
    expect(planeLabel({ ...p, airline: null })).toBe("ANZ422 · A321neo");
    expect(p.typeName).toBe("Airbus A321neo");
    expect(flightText(p)).toBe("4,200 ft · 196 kts · Descending");
    expect(flightText({ altitudeFt: 35000, speedKts: 480, verticalFpm: 0 })).toBe("35,000 ft · 480 kts · Level");
    const wlg = { iata: "WLG", name: "Wellington", city: "Wellington" };
    const akl = { iata: "AKL", name: "Auckland", city: "Auckland" };
    expect(routeText({ origin: wlg, destination: akl })).toBe("WLG → AKL");
    expect(routeText({ origin: null, destination: akl })).toBeNull();
  });

  it("names types it doesn't know from the feed's description", () => {
    expect(describeType("B738", null)).toEqual({ short: "737-800", name: "Boeing 737-800" });
    expect(describeType("PC12", "PILATUS PC-12")).toEqual({ short: "PC12", name: "Pilatus Pc-12" });
    expect(describeType("ZZZZ", null)).toEqual({ short: "ZZZZ", name: "ZZZZ" });
    expect(describeType(null, null)).toEqual({ short: null, name: null });
  });

  it("gives compass points and the direction it crosses the screen", () => {
    expect(compass(225)).toBe("SW");
    expect(compass(0)).toBe("N");
    expect(compass(359)).toBe("N");
    expect(compass(90)).toBe("E");
    expect(crossDirection(90)).toBe("ltr");
    expect(crossDirection(270)).toBe("rtl");
    expect(crossDirection(200)).toBe("rtl");
    expect(crossDirection(null)).toBe("ltr");
  });
});

describe("quiet hours", () => {
  const m = (h: number, min = 0) => h * 60 + min;
  it("run past midnight", () => {
    expect(inQuietHours(m(23), "22:00", "07:00")).toBe(true);
    expect(inQuietHours(m(3), "22:00", "07:00")).toBe(true);
    expect(inQuietHours(m(7), "22:00", "07:00")).toBe(false);
    expect(inQuietHours(m(21, 59), "22:00", "07:00")).toBe(false);
    expect(inQuietHours(m(13), "22:00", "07:00")).toBe(false);
  });
  it("work within a day, and equal times mean never quiet", () => {
    expect(inQuietHours(m(13), "12:00", "14:00")).toBe(true);
    expect(inQuietHours(m(14), "12:00", "14:00")).toBe(false);
    expect(inQuietHours(m(3), "00:00", "00:00")).toBe(false);
  });
});

describe("settings", () => {
  it("have safe defaults and limits", () => {
    expect(DEFAULT_SETTINGS["planes.enabled"]).toBe(true);
    expect(DEFAULT_SETTINGS["planes.showToGuests"]).toBe(false);
    expect(DEFAULT_SETTINGS["planes.radiusKm"]).toBe(8);
    expect(settingsPatchSchema.safeParse({ "planes.radiusKm": 100 }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ "planes.minAltitudeFt": -5 }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ "planes.quietStart": "25:00" }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ "planes.quietStart": "21:30" }).success).toBe(true);
  });
});

/** A pretend internet: records each request and answers from `routes`. */
function fakeNet(answer: (url: string) => { status: number; body?: unknown } | Error) {
  const calls: string[] = [];
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const a = answer(url);
    if (a instanceof Error) throw a;
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { calls, fetcher };
}

const ROUTE = {
  response: {
    flightroute: {
      callsign: "ANZ422",
      airline: { name: "Air New Zealand", icao: "ANZ", iata: "NZ" },
      origin: { iata_code: "WLG", name: "Wellington International Airport", municipality: "Wellington" },
      destination: { iata_code: "AKL", name: "Auckland International Airport", municipality: "Auckland" },
    },
  },
};

describe("asking the outside services politely", () => {
  beforeEach(() => resetPlaneCaches());

  it("asks adsb.lol, reuses the answer for 20 seconds, and sends only the point and radius", async () => {
    const net = fakeNet(() => ({ status: 200, body: { ac: [plane()] } }));
    const a = await aircraftNear(HOME.lat, HOME.lon, 8, { now: NOON, fetcher: net.fetcher });
    expect(a?.source).toBe("adsb.lol");
    expect(net.calls).toEqual(["https://api.adsb.lol/v2/point/-36.848/174.763/6"]);
    await aircraftNear(HOME.lat, HOME.lon, 8, { now: NOON + POSITIONS_FRESH_MS - 1, fetcher: net.fetcher });
    expect(net.calls).toHaveLength(1);
    await aircraftNear(HOME.lat, HOME.lon, 8, { now: NOON + POSITIONS_FRESH_MS, fetcher: net.fetcher });
    expect(net.calls).toHaveLength(2);
  });

  it("falls back to adsb.fi when adsb.lol fails or changes shape", async () => {
    for (const lol of [{ status: 503 }, { status: 200, body: { unexpected: true } }, new Error("timeout")]) {
      resetPlaneCaches();
      const net = fakeNet((url) =>
        url.includes("adsb.lol") ? lol : { status: 200, body: { now: 1, aircraft: [plane({ desc: "AIRBUS A-321neo" })] } },
      );
      const a = await aircraftNear(HOME.lat, HOME.lon, 8, { now: NOON, fetcher: net.fetcher });
      expect(a?.source).toBe("adsb.fi");
      expect(net.calls[1]).toBe("https://opendata.adsb.fi/api/v2/lat/-36.848/lon/174.763/dist/6");
      expect(a?.aircraft).toHaveLength(1);
    }
  });

  it("pauses for a minute after both fail", async () => {
    const net = fakeNet(() => ({ status: 500 }));
    expect(await aircraftNear(HOME.lat, HOME.lon, 8, { now: NOON, fetcher: net.fetcher })).toBeNull();
    expect(net.calls).toHaveLength(2);
    await aircraftNear(HOME.lat, HOME.lon, 8, { now: NOON + FAILURE_PAUSE_MS - 1, fetcher: net.fetcher });
    expect(net.calls).toHaveLength(2);
    await aircraftNear(HOME.lat, HOME.lon, 8, { now: NOON + FAILURE_PAUSE_MS, fetcher: net.fetcher });
    expect(net.calls).toHaveLength(4);
  });

  it("reads an adsbdb route, and an unknown callsign as no route", () => {
    expect(parseRoute(ROUTE)).toEqual({
      airline: "Air New Zealand",
      origin: { iata: "WLG", name: "Wellington", city: "Wellington" },
      destination: { iata: "AKL", name: "Auckland", city: "Auckland" },
    });
    expect(parseRoute({ response: "unknown callsign" })).toBeNull();
    expect(parseRoute(null)).toBeNull();
  });
});

describe("what a screen gets", () => {
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await freshDb());
  });
  afterAll(() => close());
  beforeEach(() => resetPlaneCaches());

  const settings = (over: Partial<SettingValues> = {}): SettingValues => ({ ...DEFAULT_SETTINGS, location: HOME, ...over });
  const screen = (householdId: string): Viewer => ({ kind: "device", deviceId: "d", householdId, name: "Kitchen", members: [] });
  const net = () =>
    fakeNet((url) => {
      if (url.includes("adsbdb")) return url.endsWith("/ANZ422") ? { status: 200, body: ROUTE } : { status: 404, body: { response: "unknown callsign" } };
      return { status: 200, body: { ac: [plane(), plane({ hex: "7c1234", flight: "JST226", dst: 3, t: "A20N" })] } };
    });

  it("adds routes, counts each aircraft once a day, and looks a route up only once", async () => {
    const fam = await seedHousehold(db, "planes-tally");
    const n = net();
    const first = await planesFor(db, screen(fam.householdId), settings(), { now: NOON, fetcher: n.fetcher });
    expect(first.reason).toBeNull();
    expect(first.planes.map((p) => p.hex)).toEqual(["c8203a", "7c1234"]);
    expect(first.planes[0]).toMatchObject({ airline: "Air New Zealand", origin: { iata: "WLG" }, destination: { iata: "AKL" } });
    expect(first.planes[1]).toMatchObject({ airline: null, origin: null, typeShort: "A320neo" });
    expect(first.tally).toBe(2);
    const routeCalls = n.calls.filter((u) => u.includes("adsbdb")).length;
    expect(routeCalls).toBe(2);

    // A minute later: same planes, no new route lookups (unknown callsigns are remembered too), same tally.
    const later = await planesFor(db, screen(fam.householdId), settings(), { now: NOON + 60_000, fetcher: n.fetcher });
    expect(later.tally).toBe(2);
    expect(n.calls.filter((u) => u.includes("adsbdb")).length).toBe(routeCalls);

    // The next day the tally starts again.
    const tomorrow = await planesFor(db, screen(fam.householdId), settings(), { now: NOON + 24 * 3600_000, fetcher: n.fetcher });
    expect(tomorrow.tally).toBe(2);
  });

  it("looks up at most a few new routes per poll", async () => {
    const fam = await seedHousehold(db, "planes-limit");
    const many = Array.from({ length: 8 }, (_, i) => plane({ hex: `aa000${i}`, flight: `TST${i}`, dst: 1 + i * 0.1 }));
    const n = fakeNet((url) => (url.includes("adsbdb") ? { status: 404 } : { status: 200, body: { ac: many } }));
    await planesFor(db, screen(fam.householdId), settings(), { now: NOON, fetcher: n.fetcher });
    expect(n.calls.filter((u) => u.includes("adsbdb"))).toHaveLength(ROUTE_LOOKUPS_PER_POLL);
  });

  it("asks nothing when switched off, without a location, or in quiet hours", async () => {
    const fam = await seedHousehold(db, "planes-rules");
    const n = net();
    const v = screen(fam.householdId);
    expect((await planesFor(db, v, settings({ "planes.enabled": false }), { now: NOON, fetcher: n.fetcher })).reason).toBe("off");
    expect((await planesFor(db, v, settings({ location: null }), { now: NOON, fetcher: n.fetcher })).reason).toBe("no_location");
    const night = Date.parse("2026-12-13T23:30+13:00");
    const quiet = await planesFor(db, v, settings(), { now: night, fetcher: n.fetcher });
    expect(quiet).toMatchObject({ reason: "quiet", planes: [] });
    expect(n.calls).toEqual([]);
  });

  it("says unavailable, quietly, when both feeds are down", async () => {
    const fam = await seedHousehold(db, "planes-down");
    const n = fakeNet(() => ({ status: 502 }));
    const r = await planesFor(db, screen(fam.householdId), settings(), { now: NOON, fetcher: n.fetcher });
    expect(r).toMatchObject({ reason: "unavailable", planes: [] });
  });

  it("hides planes from the kitchen screen in guest mode unless guests may see them; phones always see them", async () => {
    const fam = await seedHousehold(db, "planes-guest");
    const n = net();
    await setGuest(db, fam.householdId, true, NOON - 60_000);
    const hidden = await planesFor(db, screen(fam.householdId), settings(), { now: NOON, fetcher: n.fetcher });
    expect(hidden).toMatchObject({ reason: "guest", planes: [], tally: 0 });
    expect(n.calls).toEqual([]);

    const shown = await planesFor(db, screen(fam.householdId), settings({ "planes.showToGuests": true }), { now: NOON, fetcher: n.fetcher });
    expect(shown.planes).toHaveLength(2);

    const phone: Viewer = { kind: "user", userId: fam.amal.id, householdId: fam.householdId, name: "Amal", members: [] };
    expect((await planesFor(db, phone, settings(), { now: NOON, fetcher: n.fetcher })).planes).toHaveLength(2);
  });
});
