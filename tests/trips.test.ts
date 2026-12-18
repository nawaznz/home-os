import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import type { Mutation, MutationInput } from "@/shared/sync/mutations";
import {
  ANNOUNCE_SHIFT_MS,
  EXPIRE_MS,
  HARD_END_MS,
  homeAboutText,
  isActive,
  MAX_PROGRESS,
  progressOf,
  REFRESH_EVERY_MS,
  roadText,
  startAnnouncement,
  startNotification,
  tripPhase,
  welcomeAt,
  WELCOME_SHOW_MS,
  WELCOME_WINDOW_MS,
  type Trip,
} from "@/shared/trips";
import { CAR_ART, CARS, carFor } from "@/shared/cars";
import type { Db } from "@/server/db/client";
import { arrivalKey, device, trip } from "@/server/db/schema";
import { driveProvider, driveTime, parseDuration, standInSeconds } from "@/server/drive";
import { setGuest } from "@/server/guest";
import { clearPhoto, isJpeg, membersOf, photoOf, setCar, setPhoto } from "@/server/people";
import { pullChanges } from "@/server/sync/pull";
import { pushMutations } from "@/server/sync/push";
import { audienceOf, SHARED } from "@/server/sync/visibility";
import { askHomeYet, currentTrips, endTrip, recalcTrip, startTrip, stopTrip } from "@/server/trips";
import { arriveByKey, createArrivalKey, networkOf, recordDeviceNetwork, revokeArrivalKey } from "@/server/trips/arrive";
import { saveSubscription, type Sender, type Vapid } from "@/server/push";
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
  stoppedAt: null,
  legStartedAt: over.startedAt ?? NOW,
  legProgress: 0,
  etaNews: null,
  endedAt: null,
  endedBy: null,
  ...over,
});

describe("trip timing", () => {
  it("progress is the share of the drive time gone, and never reaches home without evidence", () => {
    const t = fakeTrip();
    expect(progressOf(t, NOW)).toBe(0);
    expect(progressOf(t, NOW + 15 * 60_000)).toBeCloseTo(0.5);
    expect(progressOf(t, NOW + 45 * 60_000)).toBe(MAX_PROGRESS);
  });

  it("with no arrival time the car creeps along and never quite gets home", () => {
    const t = fakeTrip({ arrivesAt: null });
    expect(progressOf(t, NOW)).toBe(0);
    expect(progressOf(t, NOW + 15 * 60_000)).toBeGreaterThan(0.35);
    expect(progressOf(t, NOW + 15 * 60_000)).toBeLessThan(0.5);
    expect(progressOf(t, NOW + EXPIRE_MS - 1)).toBeLessThan(0.86);
  });

  it("late: past the arrival time the car stays on the road, 'should be close', with no welcome", () => {
    const t = fakeTrip();
    const ten = t.arrivesAt! + 10 * 60_000;
    expect(tripPhase(t, t.arrivesAt! - 1)).toMatchObject({ kind: "driving", late: false });
    expect(tripPhase(t, ten)).toMatchObject({ kind: "driving", late: true });
    expect(tripPhase(t, t.arrivesAt! + 2 * 60 * 60_000)).toMatchObject({ kind: "driving", late: true });
    expect(roadText(t, ten)).toBe("should be close");
    expect(welcomeAt(t, ten)).toBeNull();
  });

  it("stopped: the car parks where it was, 'stopped on the way'", () => {
    const t = fakeTrip({ stoppedAt: NOW + 15 * 60_000 });
    expect(tripPhase(t, NOW + 50 * 60_000)).toEqual({ kind: "stopped", progress: 0.5 });
    expect(roadText(t, NOW + 50 * 60_000)).toBe("stopped on the way");
  });

  it("resumed: the car carries on from where it was, not from the start", () => {
    const t = fakeTrip({ legStartedAt: NOW + 20 * 60_000, legProgress: 0.5, arrivesAt: NOW + 40 * 60_000 });
    expect(progressOf(t, NOW + 20 * 60_000)).toBe(0.5);
    expect(progressOf(t, NOW + 30 * 60_000)).toBeCloseTo(0.75);
  });

  it("expired: silently, three hours after its last news, never later than eight hours after it started", () => {
    const t = fakeTrip();
    expect(isActive(t, t.arrivesAt! + EXPIRE_MS - 1)).toBe(true);
    expect(tripPhase(t, t.arrivesAt! + EXPIRE_MS)).toEqual({ kind: "ended", at: t.arrivesAt! + EXPIRE_MS, by: "auto" });
    expect(welcomeAt(t, t.arrivesAt! + EXPIRE_MS + 1000)).toBeNull();
    const stopped = fakeTrip({ stoppedAt: NOW + 20 * 60_000 });
    expect(tripPhase(stopped, NOW + 20 * 60_000 + EXPIRE_MS)).toMatchObject({ kind: "ended", by: "auto" });
    const noEta = fakeTrip({ arrivesAt: null });
    expect(isActive(noEta, NOW + EXPIRE_MS - 1)).toBe(true);
    expect(isActive(noEta, NOW + EXPIRE_MS)).toBe(false);
    const kept = fakeTrip({ legStartedAt: NOW + 7 * 60 * 60_000, arrivesAt: NOW + 7.5 * 60 * 60_000 });
    expect(isActive(kept, NOW + HARD_END_MS)).toBe(false);
  });

  it("welcomes home only on evidence: 'I'm home' (or the home Wi-Fi), never a cancel or an expiry", () => {
    const home = fakeTrip({ endedAt: NOW + 20 * 60_000, endedBy: "home" });
    expect(welcomeAt(home, NOW + 20 * 60_000 + 1000)).toBe(NOW + 20 * 60_000);
    expect(welcomeAt(home, NOW + 20 * 60_000 + WELCOME_SHOW_MS)).toBeNull();
    expect(welcomeAt(fakeTrip({ endedAt: NOW + 60_000, endedBy: "cancel" }), NOW + 61_000)).toBeNull();
    expect(welcomeAt(fakeTrip({ arrivesAt: null }), NOW + EXPIRE_MS + 1000)).toBeNull();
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
    expect(columns.rows.map((r) => r.column_name).sort()).toEqual([
      "announced_eta", "arrives_at", "asked_for", "ended_at", "ended_by", "eta_news", "eta_news_arrives", "eta_news_at", "household_id", "id",
      "leg_progress", "leg_started_at", "started_at", "stopped_at", "user_id",
    ]);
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

  it("an expired trip can't be ended by hand, and a new one can start", async () => {
    const home = await newHome();
    const { trip: t } = await startTrip(db, who(home, "amal"), AWAY, NOW, STANDIN);
    expect(await endTrip(db, who(home, "amal"), "home", t.arrivesAt! + EXPIRE_MS + 1)).toBeNull();
    expect(await currentTrips(db, home.householdId, t.arrivesAt! + EXPIRE_MS + 1)).toEqual([]);
    expect((await startTrip(db, who(home, "amal"), AWAY, t.arrivesAt! + EXPIRE_MS + 2, STANDIN)).trip.id).not.toBe(t.id);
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
    // Past the arrival time the car stays short of the house, still driving; stopped, it parks.
    expect(roadLanes([bilal], folk, NOW + 30 * 60_000)).toMatchObject([{ progress: MAX_PROGRESS, welcome: false, stopped: false }]);
    expect(roadLanes([{ ...bilal, stoppedAt: NOW }], folk, NOW + 5 * 60_000)).toMatchObject([{ progress: 0.5, stopped: true }]);
    const homeAt = NOW + 5 * 60_000;
    const done = { ...bilal, endedAt: homeAt, endedBy: "home" as const };
    expect(roadLanes([done], folk, homeAt + 1000)).toMatchObject([{ welcome: true, progress: 1 }]);
    expect(roadLanes([done], folk, homeAt + WELCOME_SHOW_MS + 1)).toEqual([]);
  });

  it("default cars: the first adult a greenish-grey coupe, the second a blue SUV", () => {
    expect(folk.map((p) => p.car)).toEqual(["coupe", "suv"]);
    expect(carFor(0, "suv")).toBe("suv");
    expect(carFor(1, "hatch")).toBe("suv");
    expect(carFor(5, null)).toBe("coupe");
  });

  it("the two cars are built in: small transparent WebP pictures whose sizes match, the SUV taller for its length", () => {
    for (const c of CARS) {
      const file = readFileSync(`public${CAR_ART[c].src}`);
      expect(file.length).toBeLessThan(80_000);
      // RIFF....WEBPVP8X: the extended header, with the alpha flag and the canvas size.
      expect(file.subarray(0, 4).toString()).toBe("RIFF");
      expect(file.subarray(8, 16).toString()).toBe("WEBPVP8X");
      expect(file[20] & 0x10).toBe(0x10);
      const width = (file[24] | (file[25] << 8) | (file[26] << 16)) + 1;
      const height = (file[27] | (file[28] << 8) | (file[29] << 16)) + 1;
      expect({ width, height }).toEqual({ width: CAR_ART[c].width, height: CAR_ART[c].height });
    }
    const tall = (c: (typeof CARS)[number]) => CAR_ART[c].height / CAR_ART[c].width;
    expect(tall("suv")).toBeGreaterThan(tall("coupe"));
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
    await setCar(db, who(home, "bilal"), "coupe");
    await setCar(db, who(home, "amal"), "suv");
    const p = await pullChanges(db, home.householdId, v0, SHARED, NOW);
    expect(p.members?.find((x) => x.id === home.bilal.id)?.car).toBe("coupe");
    expect(p.members?.find((x) => x.id === home.amal.id)?.car).toBe("suv");
    await setCar(db, who(home, "amal"), "hatch" as never);
    expect((await membersOf(db, home.householdId)).find((x) => x.id === home.amal.id)?.car).toBe("suv");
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

describe("a trip ends as home only on evidence", () => {
  const VAPID: Vapid = { publicKey: "pub", privateKey: "priv", subject: "https://home.example.test" };
  function recorder() {
    const sent: { endpoint: string; payload: Record<string, unknown> }[] = [];
    const send: Sender = async (s, payload) => {
      sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload) });
      return { statusCode: 201 };
    };
    return { sent, send };
  }
  async function subscribe(home: Home, name: "amal" | "bilal") {
    await saveSubscription(db, who(home, name), {
      endpoint: `https://push.example.test/send/${name}-${randomUUID()}`,
      keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
    });
  }

  it("stopped: the car parks; back on the road it carries on from there with a new arrival time, said once", async () => {
    const home = await newHome();
    const { trip: t } = await startTrip(db, who(home, "amal"), AWAY, NOW, STANDIN);
    const drive = t.arrivesAt! - NOW;
    const stopAt = NOW + drive / 2;
    const stopped = await stopTrip(db, who(home, "amal"), stopAt);
    expect(stopped).toMatchObject({ stoppedAt: stopAt });
    expect(tripPhase(stopped!, stopAt + 60 * 60_000)).toMatchObject({ kind: "stopped" });
    // Still on the road for the kitchen screen an hour later, past its old arrival time.
    expect((await currentTrips(db, home.householdId, stopAt + 60 * 60_000)).map((x) => x.id)).toEqual([t.id]);
    // While stopped a quiet refresh does nothing.
    expect((await recalcTrip(db, who(home, "amal"), AWAY, "refresh", stopAt + 60 * 60_000, STANDIN))?.changed).toBe(false);

    const backAt = stopAt + 60 * 60_000;
    const r = await recalcTrip(db, who(home, "amal"), AWAY, "resume", backAt, STANDIN);
    expect(r?.trip).toMatchObject({ stoppedAt: null, legStartedAt: backAt, arrivesAt: backAt + drive });
    expect(r!.trip.legProgress).toBeCloseTo(0.5);
    expect(r!.trip.etaNews).toEqual({ kind: "resumed", at: backAt, arrivesAt: backAt + drive });
    expect(tripPhase(r!.trip, backAt)).toMatchObject({ kind: "driving", late: false });
  });

  it("running late and a quiet refresh: a new arrival time, said again only if it moved more than ten minutes", async () => {
    const home = await newHome();
    const { trip: t } = await startTrip(db, who(home, "amal"), AWAY, NOW, STANDIN);
    const drive = t.arrivesAt! - NOW;
    // The app opened too soon after the last arrival time: nothing is asked of Google.
    expect((await recalcTrip(db, who(home, "amal"), AWAY, "refresh", NOW + REFRESH_EVERY_MS - 1, STANDIN))?.changed).toBe(false);
    // A few minutes on, from the same place: the arrival time moves a little, quietly.
    const soon = NOW + REFRESH_EVERY_MS + 1;
    const quiet = await recalcTrip(db, who(home, "amal"), AWAY, "refresh", soon, STANDIN);
    expect(quiet).toMatchObject({ changed: true, trip: { arrivesAt: soon + drive, etaNews: null } });
    // No position: a refresh changes nothing.
    expect((await recalcTrip(db, who(home, "amal"), null, "refresh", soon + REFRESH_EVERY_MS + 1, STANDIN))?.changed).toBe(false);
    // Running late, well past the arrival time: moved by more than ten minutes, so it is said.
    const lateAt = soon + drive + ANNOUNCE_SHIFT_MS;
    const late = await recalcTrip(db, who(home, "amal"), AWAY, "late", lateAt, STANDIN);
    expect(late?.trip.arrivesAt).toBe(lateAt + drive);
    expect(late?.trip.etaNews).toEqual({ kind: "changed", at: lateAt, arrivesAt: lateAt + drive });
    expect(roadText(late!.trip, lateAt)).toBe(homeAboutText(lateAt + drive));
  });

  it("every new arrival time is claimed from the day's Routes budget, and none is asked once it is spent", async () => {
    const home = await newHome();
    const day = Date.parse("2027-01-05T17:00:00+13:00");
    let calls = 0;
    const google = {
      env: { GOOGLE_ROUTES_API_KEY: "test-key", ROUTES_DAILY_CAP: "2" },
      fetch: (async () => {
        calls++;
        return Response.json({ routes: [{ duration: "1200s" }] });
      }) as unknown as typeof fetch,
    };
    await startTrip(db, who(home, "amal"), AWAY, day, google);
    await recalcTrip(db, who(home, "amal"), AWAY, "refresh", day + REFRESH_EVERY_MS + 1, google);
    const spent = await recalcTrip(db, who(home, "amal"), AWAY, "late", day + 30 * 60_000, google);
    expect(calls).toBe(2);
    expect(spent?.noEta).toBe("no_drive_time");
  });

  it("'Home yet?' goes to that adult only, at the arrival time, once per arrival time, never while stopped", async () => {
    const home = await newHome();
    await subscribe(home, "amal");
    await subscribe(home, "bilal");
    const r = recorder();
    const opts = { vapid: VAPID, send: r.send };
    const { trip: t } = await startTrip(db, who(home, "amal"), AWAY, NOW, STANDIN);
    expect(await askHomeYet(db, t.arrivesAt! - 1, opts)).toBe(0);
    expect(await askHomeYet(db, t.arrivesAt!, opts)).toBe(1);
    expect(await askHomeYet(db, t.arrivesAt! + 60_000, opts)).toBe(0);
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0].endpoint).toContain("/amal-");
    expect(r.sent[0].payload).toMatchObject({ title: "Home yet?", url: "/?trip=check", actions: [{ action: "home" }, { action: "late" }, { action: "stopped" }] });
    // Running late gives a new arrival time, which is asked about in its turn.
    const late = await recalcTrip(db, who(home, "amal"), AWAY, "late", t.arrivesAt! + 5 * 60_000, STANDIN);
    expect(await askHomeYet(db, late!.trip.arrivesAt!, opts)).toBe(1);
    // Stopped on the way: not asked.
    const other = await newHome();
    await subscribe(other, "bilal");
    const { trip: b } = await startTrip(db, who(other, "bilal"), AWAY, NOW, STANDIN);
    await stopTrip(db, who(other, "bilal"), NOW + 60_000);
    expect(await askHomeYet(db, b.arrivesAt!, opts)).toBe(0);
  });

  describe("arriving by home Wi-Fi", () => {
    const KITCHEN_IP = "203.0.113.7";
    async function kitchen(home: Home, ip = KITCHEN_IP, at = NOW) {
      const [d] = await db.insert(device).values({ householdId: home.householdId, kind: "dashboard", name: "Kitchen", tokenHash: randomUUID() }).returning();
      await recordDeviceNetwork(db, d.id, ip, at);
      return d;
    }

    it("the key is shown once and kept only as a hash; a bad or turned-off key does nothing", async () => {
      const home = await newHome();
      const key = await createArrivalKey(db, who(home, "amal"), NOW);
      expect(key.startsWith("hosa_")).toBe(true);
      const rows = await db.select().from(arrivalKey).where(eq(arrivalKey.userId, home.amal.id));
      expect(JSON.stringify(rows)).not.toContain(key);
      expect(await arriveByKey(db, "hosa_" + "x".repeat(43), KITCHEN_IP, NOW)).toBe("bad_key");
      await revokeArrivalKey(db, home.amal.id, NOW);
      expect(await arriveByKey(db, key, KITCHEN_IP, NOW)).toBe("bad_key");
    });

    it("during a trip, from home, it ends the trip as home and the kitchen screen welcomes them", async () => {
      const home = await newHome();
      await kitchen(home);
      const key = await createArrivalKey(db, who(home, "amal"), NOW);
      expect(await arriveByKey(db, key, KITCHEN_IP, NOW)).toBe("no_trip"); // no trip: nothing happens
      const { trip: t } = await startTrip(db, who(home, "amal"), AWAY, NOW, STANDIN);
      await stopTrip(db, who(home, "amal"), NOW + 5 * 60_000);
      const at = NOW + 40 * 60_000;
      expect(await arriveByKey(db, key, KITCHEN_IP, at)).toBe("arrived");
      const [ended] = await currentTrips(db, home.householdId, at + 1000);
      expect(ended).toMatchObject({ id: t.id, endedBy: "home", endedAt: at });
      expect(welcomeAt(ended, at + 1000)).toBe(at);
    });

    it("only from the kitchen screen's network (same IPv4, or the same IPv6 /64), unless the household turns the check off", async () => {
      const home = await newHome();
      await kitchen(home, "2001:db8:1:2:aaaa::1");
      const key = await createArrivalKey(db, who(home, "bilal"), NOW);
      await startTrip(db, who(home, "bilal"), AWAY, NOW, STANDIN);
      expect(await arriveByKey(db, key, "198.51.100.4", NOW + 60_000)).toBe("not_home_network");
      expect(await arriveByKey(db, key, "2001:db8:1:3::5", NOW + 60_000)).toBe("not_home_network");
      expect(await arriveByKey(db, key, "2001:db8:1:2:bbbb:cccc:dddd:eeee", NOW + 60_000)).toBe("arrived");

      const away = await newHome();
      await kitchen(away);
      const k2 = await createArrivalKey(db, who(away, "amal"), NOW);
      await pushMutations(db, away.householdId, away.amal.id, [m({ type: "settings.update", patch: { "arrive.sameNetwork": false } })]);
      await startTrip(db, who(away, "amal"), AWAY, NOW, STANDIN);
      expect(await arriveByKey(db, k2, "198.51.100.4", NOW + 60_000)).toBe("arrived");
    });

    it("a kitchen screen not seen on that network for hours doesn't count", async () => {
      const home = await newHome();
      await kitchen(home, KITCHEN_IP, NOW - 7 * 60 * 60_000);
      const key = await createArrivalKey(db, who(home, "amal"), NOW);
      await startTrip(db, who(home, "amal"), AWAY, NOW, STANDIN);
      expect(await arriveByKey(db, key, KITCHEN_IP, NOW + 60_000)).toBe("not_home_network");
    });

    it("networks: IPv4 whole, IPv6 by its first 64 bits; never the address itself in the database", async () => {
      expect(networkOf("203.0.113.7")).toBe("v4:203.0.113.7");
      expect(networkOf("::ffff:203.0.113.7")).toBe("v4:203.0.113.7");
      expect(networkOf("2001:db8:1:2::1")).toBe("v6:2001:db8:1:2");
      expect(networkOf("2001:0db8:0001:0002:ffff::9")).toBe("v6:2001:db8:1:2");
      expect(networkOf("local")).toBeNull();
      expect(networkOf("999.1.1.1")).toBeNull();
      const home = await newHome();
      const d = await kitchen(home);
      const [row] = await db.select().from(device).where(eq(device.id, d.id));
      expect(JSON.stringify(row)).not.toContain("203.0.113");
    });
  });
});
