import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import type { Mutation, MutationInput } from "@/shared/sync/mutations";
import {
  AUTO_END_MS,
  homeAboutText,
  isDriving,
  NO_ETA_END_MS,
  progressOf,
  startAnnouncement,
  startNotification,
  tripPhase,
  welcomeAt,
  WELCOME_SHOW_MS,
  WELCOME_WINDOW_MS,
  type Trip,
} from "@/shared/trips";
import { CAR_LOOK, carFor, drawnLook } from "@/shared/cars";
import { DEFAULT_SETTINGS } from "@/shared/settings";
import { checkCarImage, inspectCarImage, pngSeeThrough } from "@/server/car-image";
import { deflateSync } from "node:zlib";
import type { Db } from "@/server/db/client";
import { trip } from "@/server/db/schema";
import { driveProvider, driveTime, parseDuration, standInSeconds } from "@/server/drive";
import { setGuest } from "@/server/guest";
import { carImageOf, clearCarImage, clearPhoto, isJpeg, membersOf, photoOf, setCar, setCarImage, setPhoto } from "@/server/people";
import { pullChanges } from "@/server/sync/pull";
import { pushMutations } from "@/server/sync/push";
import { audienceOf, SHARED } from "@/server/sync/visibility";
import { currentTrips, endTrip, startTrip } from "@/server/trips";
import { roadLanes } from "@/app/dashboard/HomeRoad";
import { people } from "@/client/people";
import { freshDb, seedHousehold } from "./setup/db";

/**
 * "On my way home": trip timing and expiry, the drive-time module, that the
 * phone's position is never kept, guest mode, and people's cars and photos.
 * Times are Monday 21 Dec 2026 in Auckland; home is central Auckland.
 */

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await freshDb());
});
afterAll(() => close());
afterEach(() => vi.restoreAllMocks());

const NOW = Date.parse("2026-12-21T17:00:00+13:00");
const HOME = { lat: -36.8485, lon: 174.7633, label: "Auckland Central" };
/** Somewhere a drive away (Albany), as a phone might report it. */
const AWAY = { lat: -36.728, lon: 174.7 };
const STANDIN = { env: { DRIVE_TIME_STANDIN: "1" } };
const NONE = { env: {} };

type Home = Awaited<ReturnType<typeof seedHousehold>>;
let tag = 0;
let clock = NOW;
const m = (input: MutationInput): Mutation => ({ ...input, mid: randomUUID(), at: ++clock }) as Mutation;
async function newHome(withLocation = true): Promise<Home> {
  const home = await seedHousehold(db, `t${++tag}`);
  if (withLocation) await pushMutations(db, home.householdId, home.amal.id, [m({ type: "settings.update", patch: { location: HOME } })]);
  return home;
}
const who = (home: Home, name: "amal" | "bilal") => ({ userId: home[name].id, householdId: home.householdId });
const fakeTrip = (over: Partial<Trip> = {}): Trip => ({
  id: randomUUID(),
  userId: "u1",
  startedAt: NOW,
  arrivesAt: NOW + 30 * 60_000,
  endedAt: null,
  endedBy: null,
  ...over,
});

describe("trip timing", () => {
  it("progress is the share of the drive time gone, and stops at home", () => {
    const t = fakeTrip();
    expect(progressOf(t, NOW)).toBe(0);
    expect(progressOf(t, NOW + 15 * 60_000)).toBeCloseTo(0.5);
    expect(progressOf(t, NOW + 45 * 60_000)).toBe(1);
  });

  it("with no arrival time the car creeps along and never quite gets home", () => {
    const t = fakeTrip({ arrivesAt: null });
    expect(progressOf(t, NOW)).toBe(0);
    expect(progressOf(t, NOW + 15 * 60_000)).toBeGreaterThan(0.35);
    expect(progressOf(t, NOW + 15 * 60_000)).toBeLessThan(0.5);
    expect(progressOf(t, NOW + NO_ETA_END_MS - 1)).toBeLessThan(0.86);
  });

  it("ends by itself shortly after the arrival time, with no write needed", () => {
    const t = fakeTrip();
    expect(isDriving(t, NOW + 30 * 60_000)).toBe(true); // at the arrival time: pulling in
    expect(isDriving(t, NOW + 30 * 60_000 + AUTO_END_MS - 1)).toBe(true);
    expect(tripPhase(t, NOW + 30 * 60_000 + AUTO_END_MS)).toEqual({ kind: "ended", at: t.arrivesAt! + AUTO_END_MS, by: "auto" });
  });

  it("a trip with no arrival time expires after two hours", () => {
    const t = fakeTrip({ arrivesAt: null });
    expect(isDriving(t, NOW + NO_ETA_END_MS - 1)).toBe(true);
    expect(tripPhase(t, NOW + NO_ETA_END_MS)).toMatchObject({ kind: "ended", by: "auto" });
  });

  it("welcomes home on 'I'm home' and after an arrival time, never after a cancel or an expiry with no arrival time", () => {
    const home = fakeTrip({ endedAt: NOW + 20 * 60_000, endedBy: "home" });
    expect(welcomeAt(home, NOW + 20 * 60_000 + 1000)).toBe(NOW + 20 * 60_000);
    expect(welcomeAt(home, NOW + 20 * 60_000 + WELCOME_SHOW_MS)).toBeNull();
    const auto = fakeTrip();
    const autoAt = auto.arrivesAt! + AUTO_END_MS;
    expect(welcomeAt(auto, autoAt + 5_000)).toBe(autoAt);
    expect(welcomeAt(fakeTrip({ endedAt: NOW + 60_000, endedBy: "cancel" }), NOW + 61_000)).toBeNull();
    expect(welcomeAt(fakeTrip({ arrivesAt: null }), NOW + NO_ETA_END_MS + 1000)).toBeNull();
  });

  it("words: the label, the announcement and the push", () => {
    const at = Date.parse("2026-12-21T17:40:00+13:00");
    expect(homeAboutText(at)).toBe("home about 5:40");
    expect(homeAboutText(null)).toBe("on the way home");
    expect(startAnnouncement("Amal", at)).toBe("Amal is on the way home, arriving about 5:40 pm.");
    expect(startAnnouncement("Amal", null)).toBe("Amal is on the way home.");
    expect(startNotification("Amal", at)).toEqual({ title: "Amal is on the way home", body: "Home about 5:40 pm." });
  });
});

describe("drive time", () => {
  it("uses Google with a key, the stand-in only when asked, and otherwise nothing", () => {
    expect(driveProvider({ GOOGLE_ROUTES_API_KEY: "k", DRIVE_TIME_STANDIN: "1" })).toBe("google");
    expect(driveProvider({ DRIVE_TIME_STANDIN: "1" })).toBe("standin");
    expect(driveProvider({})).toBe("none");
  });

  it("asks the Routes API for a traffic-aware drive and only the duration", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Response.json({ routes: [{ duration: "1534s" }] });
    }) as unknown as typeof fetch;
    const got = await driveTime(AWAY, HOME, { env: { GOOGLE_ROUTES_API_KEY: "test-key" }, fetch: fake });
    expect(got).toEqual({ seconds: 1534, source: "google" });
    expect(calls[0].url).toBe("https://routes.googleapis.com/directions/v2:computeRoutes");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers["x-goog-api-key"]).toBe("test-key");
    expect(headers["x-goog-fieldmask"]).toBe("routes.duration");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({ travelMode: "DRIVE", routingPreference: "TRAFFIC_AWARE" });
    expect(body.origin.location.latLng).toEqual({ latitude: AWAY.lat, longitude: AWAY.lon });
  });

  it("a failing or odd answer gives no drive time, and the log says only the status", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = (async () => new Response("quota", { status: 429 })) as unknown as typeof fetch;
    expect(await driveTime(AWAY, HOME, { env: { GOOGLE_ROUTES_API_KEY: "k" }, fetch: bad })).toBeNull();
    const thrown = (async () => {
      throw new Error(`failed for ${AWAY.lat},${AWAY.lon}`);
    }) as unknown as typeof fetch;
    expect(await driveTime(AWAY, HOME, { env: { GOOGLE_ROUTES_API_KEY: "k" }, fetch: thrown })).toBeNull();
    const logged = errors.mock.calls.flat().join(" ");
    expect(logged).toContain("429");
    expect(logged).not.toContain(String(AWAY.lat));
    expect(logged).not.toContain("174.7");
    expect(parseDuration("12.5s")).toBe(13);
    expect(parseDuration("soon")).toBeNull();
  });

  it("the stand-in is about right for a cross-town drive", () => {
    const minutes = standInSeconds(AWAY, HOME) / 60;
    expect(minutes).toBeGreaterThan(20);
    expect(minutes).toBeLessThan(45);
  });
});

describe("trips on the server", () => {
  it("start with an arrival time from the drive time, keeping no position anywhere", async () => {
    const home = await newHome();
    const log = vi.spyOn(console, "log");
    const err = vi.spyOn(console, "error");
    const { trip: t, noEta } = await startTrip(db, who(home, "amal"), AWAY, NOW, STANDIN);
    expect(noEta).toBeNull();
    expect(t.arrivesAt).toBe(NOW + standInSeconds(AWAY, HOME) * 1000);
    // No column could hold a position, and nothing was logged.
    const columns = await db.execute<{ column_name: string }>(sql`select column_name from information_schema.columns where table_name = 'trip'`);
    expect(columns.rows.map((r) => r.column_name).sort()).toEqual(["arrives_at", "ended_at", "ended_by", "household_id", "id", "started_at", "user_id"]);
    const [row] = await db.select().from(trip).where(eq(trip.id, t.id));
    expect(JSON.stringify(row)).not.toContain("174.7");
    expect([...log.mock.calls, ...err.mock.calls].flat().join(" ")).not.toContain(String(AWAY.lat));
  });

  it("start without an arrival time when there is no position, no home, no drive-time key, or it's too far", async () => {
    const home = await newHome();
    expect((await startTrip(db, who(home, "amal"), null, NOW, STANDIN)).noEta).toBe("no_position");
    expect((await startTrip(db, who(home, "amal"), AWAY, NOW, NONE)).noEta).toBe("no_drive_time");
    const far = { lat: -41.2865, lon: 174.7762 }; // Wellington: a day's drive, not a trip home
    expect((await startTrip(db, who(home, "amal"), far, NOW, STANDIN)).noEta).toBe("too_far");
    const noHome = await newHome(false);
    const r = await startTrip(db, who(noHome, "amal"), AWAY, NOW, STANDIN);
    expect(r.noEta).toBe("no_home");
    expect(r.trip.arrivesAt).toBeNull();
  });

  it("one trip at a time per adult: a new one replaces the old; both adults can be on the way at once", async () => {
    const home = await newHome();
    const first = await startTrip(db, who(home, "amal"), AWAY, NOW, STANDIN);
    const second = await startTrip(db, who(home, "amal"), AWAY, NOW + 60_000, STANDIN);
    await startTrip(db, who(home, "bilal"), null, NOW + 60_000, STANDIN);
    const trips = await currentTrips(db, home.householdId, NOW + 2 * 60_000);
    expect(trips.map((t) => t.id)).not.toContain(first.trip.id);
    expect(trips.filter((t) => t.userId === home.amal.id).map((t) => t.id)).toEqual([second.trip.id]);
    expect(trips.filter((t) => t.userId === home.bilal.id)).toHaveLength(1);
    await expect(
      db.insert(trip).values({ householdId: home.householdId, userId: home.amal.id, startedAt: new Date(NOW) }),
    ).rejects.toThrow();
  });

  it("I'm home and Cancel end only the adult's own trip; a cancel disappears, a homecoming stays a few minutes", async () => {
    const home = await newHome();
    await startTrip(db, who(home, "amal"), AWAY, NOW, STANDIN);
    await startTrip(db, who(home, "bilal"), AWAY, NOW, STANDIN);
    expect(await endTrip(db, who(home, "amal"), "home", NOW + 20 * 60_000)).toMatchObject({ endedBy: "home" });
    expect(await endTrip(db, who(home, "amal"), "home", NOW + 21 * 60_000)).toBeNull(); // nothing left to end
    await endTrip(db, who(home, "bilal"), "cancel", NOW + 20 * 60_000);
    const just = await currentTrips(db, home.householdId, NOW + 21 * 60_000);
    expect(just.map((t) => [t.userId, t.endedBy])).toEqual([[home.amal.id, "home"]]);
    expect(await currentTrips(db, home.householdId, NOW + 20 * 60_000 + WELCOME_WINDOW_MS + 1)).toEqual([]);
  });

  it("a trip past its arrival time can't be ended by hand (it already ended by itself)", async () => {
    const home = await newHome();
    const { trip: t } = await startTrip(db, who(home, "amal"), AWAY, NOW, STANDIN);
    expect(await endTrip(db, who(home, "amal"), "cancel", t.arrivesAt! + AUTO_END_MS + 1)).toBeNull();
    // And a new one can start.
    expect((await startTrip(db, who(home, "amal"), AWAY, t.arrivesAt! + AUTO_END_MS + 2, STANDIN)).trip.id).not.toBe(t.id);
  });

  it("another household never sees the trips", async () => {
    const home = await newHome();
    const other = await newHome();
    await startTrip(db, who(home, "amal"), AWAY, NOW, STANDIN);
    expect(await currentTrips(db, other.householdId, NOW + 1000)).toEqual([]);
  });

  it("devices hear of a trip: it moves the household version and rides with the pull", async () => {
    const home = await newHome();
    const before = await pullChanges(db, home.householdId, 0, SHARED, NOW);
    await startTrip(db, who(home, "bilal"), AWAY, NOW, STANDIN);
    const after = await pullChanges(db, home.householdId, before.version, SHARED, NOW + 1000);
    expect(after.version).toBeGreaterThan(before.version);
    expect(after.trips?.map((t) => t.userId)).toEqual([home.bilal.id]);
    expect(after.members?.map((p) => p.name)).toEqual(["Amal", "Bilal"]);
  });
});

describe("guest mode", () => {
  it("the kitchen screen gets no trips while guest mode is on; the adults' phones still do", async () => {
    const home = await newHome();
    await startTrip(db, who(home, "amal"), AWAY, NOW, STANDIN);
    await setGuest(db, home.householdId, true, NOW);
    const kitchen = await pullChanges(db, home.householdId, 0, SHARED, NOW + 1000);
    expect(kitchen.guest?.on).toBe(true);
    expect(kitchen.trips).toEqual([]);
    const viewer = { kind: "user" as const, userId: home.bilal.id, householdId: home.householdId, name: "Bilal", members: [] };
    const phone = await pullChanges(db, home.householdId, 0, audienceOf(viewer), NOW + 1000);
    expect(phone.trips).toHaveLength(1);
  });

  it("with 'silent in guest mode' off, the kitchen screen gets them to announce (the car stays hidden)", async () => {
    const home = await newHome();
    await pushMutations(db, home.householdId, home.amal.id, [m({ type: "settings.update", patch: { "announce.silentInGuest": false } })]);
    await startTrip(db, who(home, "amal"), AWAY, NOW, STANDIN);
    await setGuest(db, home.householdId, true, NOW);
    expect((await pullChanges(db, home.householdId, 0, SHARED, NOW + 1000)).trips).toHaveLength(1);
  });

  it("the guest view never draws the road", () => {
    const guestView = readFileSync("src/app/dashboard/GuestView.tsx", "utf8");
    expect(guestView).not.toMatch(/HomeRoad|CarArt/);
    const dash = readFileSync("src/app/dashboard/DashboardApp.tsx", "utf8");
    // The road comes after the guest view's early return.
    expect(dash.indexOf("<HomeRoad")).toBeGreaterThan(dash.indexOf("if (guestOn) {"));
  });
});

describe("the road on the kitchen screen", () => {
  const viewer = {
    kind: "device" as const,
    deviceId: "d",
    householdId: "h",
    name: "Kitchen",
    members: [
      { id: "a", name: "Amal", colour: null },
      { id: "b", name: "Bilal", colour: null },
    ],
  };
  const folk = people(viewer);

  it("one lane per adult on the way, placed by progress; welcome after 'I'm home', then gone", () => {
    const amal = fakeTrip({ userId: "a" });
    const bilal = fakeTrip({ userId: "b", startedAt: NOW - 10 * 60_000, arrivesAt: NOW + 10 * 60_000 });
    const lanes = roadLanes([amal, bilal], folk, NOW);
    expect(lanes.map((l) => [l.person.name, l.progress])).toEqual([
      ["Amal", 0],
      ["Bilal", 0.5],
    ]);
    const homeAt = NOW + 5 * 60_000;
    const done = { ...bilal, endedAt: homeAt, endedBy: "home" as const };
    expect(roadLanes([done], folk, homeAt + 1000)).toMatchObject([{ welcome: true, progress: 1 }]);
    expect(roadLanes([done], folk, homeAt + WELCOME_SHOW_MS + 1)).toEqual([]);
  });

  it("default cars: the first adult a greenish-grey coupe, the second a blue SUV", () => {
    expect(folk.map((p) => p.car)).toEqual([
      { body: "coupe", colour: "sage" },
      { body: "suv", colour: "blue" },
    ]);
    expect(carFor(0, { body: "suv", colour: "nonsense" })).toEqual({ body: "suv", colour: "sage" });
  });
});

describe("cars and photos", () => {
  const jpeg = (size = 2000) => {
    const b = new Uint8Array(size);
    b.set([0xff, 0xd8, 0xff, 0xe0], 0);
    b.set([0xff, 0xd9], size - 2);
    return b;
  };

  it("an adult changes their own car; everyone's devices get it with the next pull", async () => {
    const home = await newHome();
    const v0 = (await pullChanges(db, home.householdId, 0, SHARED, NOW)).version;
    await setCar(db, who(home, "bilal"), { body: "hatch", colour: "red" });
    const p = await pullChanges(db, home.householdId, v0, SHARED, NOW);
    expect(p.members?.find((x) => x.id === home.bilal.id)?.car).toEqual({ body: "hatch", colour: "red" });
    expect(p.members?.find((x) => x.id === home.amal.id)?.car).toEqual({ body: "coupe", colour: "sage" });
  });

  it("photos: JPEG only, small, versioned, and only within the household", async () => {
    const home = await newHome();
    const other = await newHome();
    expect(isJpeg(jpeg())).toBe(true);
    expect(await setPhoto(db, who(home, "amal"), new Uint8Array([1, 2, 3, 4, 5, 6]))).toBe("not_jpeg");
    expect(await setPhoto(db, who(home, "amal"), jpeg(200_000))).toBe("too_big");
    expect(await setPhoto(db, who(home, "amal"), jpeg())).toBeNull();
    const members = await membersOf(db, home.householdId);
    expect(members.find((x) => x.id === home.amal.id)?.photo).toBe(1);
    expect(members.find((x) => x.id === home.bilal.id)?.photo).toBeNull();
    expect((await photoOf(db, home.householdId, home.amal.id))?.length).toBe(2000);
    expect(await photoOf(db, other.householdId, home.amal.id)).toBeNull();
    await clearPhoto(db, who(home, "amal"));
    expect((await membersOf(db, home.householdId)).find((x) => x.id === home.amal.id)?.photo).toBeNull();
  });
});

describe("car pictures (the Photo look)", () => {
  const ascii = (t: string) => [...t].map((c) => c.charCodeAt(0));
  const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const le24 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];
  const chunk = (kind: string, data: number[]) => [...be32(data.length), ...ascii(kind), ...data, 0, 0, 0, 0];
  /** A PNG header: colour type 6 has alpha, 2 does not unless a tRNS chunk follows. */
  const png = (w: number, h: number, colourType: number, trns = false, pad = 0) =>
    new Uint8Array([
      0x89, ...ascii("PNG"), 0x0d, 0x0a, 0x1a, 0x0a,
      ...chunk("IHDR", [...be32(w), ...be32(h), 8, colourType, 0, 0, 0]),
      ...(trns ? chunk("tRNS", [0, 0, 0, 0, 0, 0]) : []),
      ...chunk("IDAT", new Array(pad).fill(0)),
      ...chunk("IEND", []),
    ]);
  /** A real RGBA PNG whose alpha at (x, y) is alpha(x, y); each row uses a different filter. */
  const rgba = (w: number, h: number, alpha: (x: number, y: number) => number) => {
    const raw: number[] = [];
    let prev = new Array(w * 4).fill(0);
    for (let y = 0; y < h; y++) {
      const row: number[] = [];
      for (let x = 0; x < w; x++) row.push(90, 120, 100, alpha(x, y));
      const filter = y % 3; // none, sub, up
      raw.push(filter, ...row.map((v, i) => (filter === 1 ? v - (i >= 4 ? row[i - 4] : 0) : filter === 2 ? v - prev[i] : v) & 255));
      prev = row;
    }
    return new Uint8Array([
      0x89, ...ascii("PNG"), 0x0d, 0x0a, 0x1a, 0x0a,
      ...chunk("IHDR", [...be32(w), ...be32(h), 8, 6, 0, 0, 0]),
      ...chunk("IDAT", [...deflateSync(Buffer.from(raw))]),
      ...chunk("IEND", []),
    ]);
  };
  const riff = (body: number[]) => new Uint8Array([...ascii("RIFF"), ...le24(body.length + 4), 0, ...ascii("WEBP"), ...body]);
  const webpX = (w: number, h: number, alpha: boolean) =>
    riff([...ascii("VP8X"), 10, 0, 0, 0, alpha ? 0x10 : 0, 0, 0, 0, ...le24(w - 1), ...le24(h - 1), ...new Array(8).fill(0)]);
  const webpL = (w: number, h: number, alpha: boolean) => {
    const bits = ((w - 1) | ((h - 1) << 14) | ((alpha ? 1 : 0) << 28)) >>> 0;
    return riff([...ascii("VP8L"), 5, 0, 0, 0, 0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255, ...new Array(8).fill(0)]);
  };

  it("Photo is the default look; with no car picture it falls back to the Flat drawing", () => {
    expect(CAR_LOOK).toBe("photo");
    expect(DEFAULT_SETTINGS["cars.look"]).toBe("photo");
    expect(drawnLook("photo", true)).toBeNull();
    expect(drawnLook("photo", false)).toBe("flat");
    expect(drawnLook("toy", true)).toBe("toy");
  });

  it("reads PNG and WebP headers, and requires transparency", () => {
    expect(inspectCarImage(png(800, 300, 6))).toEqual({ type: "image/png", width: 800, height: 300, alpha: true });
    expect(inspectCarImage(png(800, 300, 2))?.alpha).toBe(false);
    expect(inspectCarImage(png(800, 300, 2, true))?.alpha).toBe(true);
    expect(inspectCarImage(webpX(900, 400, true))).toEqual({ type: "image/webp", width: 900, height: 400, alpha: true });
    expect(inspectCarImage(webpL(640, 240, true))).toEqual({ type: "image/webp", width: 640, height: 240, alpha: true });
    expect(inspectCarImage(webpL(640, 240, false))?.alpha).toBe(false);
    expect(inspectCarImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(40).fill(0)]))).toBeNull();

    // A real PNG with an alpha channel but nothing see-through (a photo with its background) is refused.
    expect(checkCarImage(rgba(40, 20, () => 255))).toBe("not_transparent");
    expect(checkCarImage(rgba(40, 20, (x, y) => (y < 4 || x < 4 ? 0 : 255)))).toMatchObject({ type: "image/png", width: 40, height: 20 });
    expect(pngSeeThrough(rgba(10, 10, (x) => (x < 5 ? 0 : 255)), 10, 10)).toBe(0.5);
    expect(checkCarImage(png(800, 300, 6))).toMatchObject({ type: "image/png" });
    expect(checkCarImage(png(800, 300, 2))).toBe("not_transparent");
    expect(checkCarImage(webpX(900, 400, false))).toBe("not_transparent");
    expect(checkCarImage(png(4000, 300, 6))).toBe("too_large_pixels");
    expect(checkCarImage(png(800, 300, 6, false, 700_000))).toBe("too_big");
    expect(checkCarImage(new Uint8Array(100))).toBe("not_png_or_webp");
  });

  it("stored per adult, versioned, served only within the household, and removable", async () => {
    const home = await newHome();
    const other = await newHome();
    expect(await setCarImage(db, who(home, "amal"), png(800, 300, 2))).toBe("not_transparent");
    expect(await setCarImage(db, who(home, "amal"), png(800, 300, 6))).toBeNull();
    const v0 = (await pullChanges(db, home.householdId, 0, SHARED, NOW)).version;
    expect(await setCarImage(db, who(home, "bilal"), webpX(900, 400, true))).toBeNull();
    const p = await pullChanges(db, home.householdId, v0, SHARED, NOW);
    expect(p.members?.find((x) => x.id === home.amal.id)?.carImage).toBe(1);
    expect(p.members?.find((x) => x.id === home.bilal.id)?.carImage).toBe(1);
    expect((await carImageOf(db, home.householdId, home.bilal.id))?.type).toBe("image/webp");
    expect(await carImageOf(db, other.householdId, home.amal.id)).toBeNull();

    const folk = people({
      kind: "device",
      deviceId: "d",
      householdId: home.householdId,
      name: "Kitchen",
      members: (await membersOf(db, home.householdId)).map((x) => ({ ...x, colour: null })),
    });
    expect(folk.find((x) => x.id === home.amal.id)?.carImage).toBe(`/api/people/car-image?user=${home.amal.id}&v=1`);

    await clearCarImage(db, who(home, "amal"));
    expect((await membersOf(db, home.householdId)).find((x) => x.id === home.amal.id)?.carImage).toBeNull();
    expect(await carImageOf(db, home.householdId, home.amal.id)).toBeNull();
  });
});
