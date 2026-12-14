import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { Mutation, MutationInput } from "@/shared/sync/mutations";
import type { Db } from "@/server/db/client";
import { driveTime } from "@/server/drive";
import { claimRoutesCall, quotaDay, quotaResetsAt, routesBudget, routesUsageToday } from "@/server/drive/usage";
import { pushMutations } from "@/server/sync/push";
import { startTrip } from "@/server/trips";
import { freshDb, seedHousehold } from "./setup/db";

/**
 * The Google Routes budget: leave now stops at the cap less the trip reserve,
 * "On my way home" may use the rest, counts are per Google quota day (midnight
 * Pacific time), and the log line is numbers only. Home is central Auckland.
 */

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await freshDb());
});
afterAll(() => close());
afterEach(() => vi.restoreAllMocks());

const at = (iso: string) => Date.parse(iso);
const HOME = { lat: -36.8485, lon: 174.7633, label: "Auckland Central" };
const AWAY = { lat: -36.9, lon: 174.8 };
const SMALL = { ROUTES_DAILY_CAP: "5", ROUTES_TRIP_RESERVE: "2" };

describe("the daily budget", () => {
  it("defaults to 100 a day with 40 kept for On my way home", () => {
    expect(routesBudget({})).toEqual({ cap: 100, reserve: 40, leaveLimit: 60 });
    expect(routesBudget({ ROUTES_DAILY_CAP: "50", ROUTES_TRIP_RESERVE: "70" })).toEqual({ cap: 50, reserve: 50, leaveLimit: 0 });
    expect(routesBudget({ ROUTES_DAILY_CAP: "nonsense" }).cap).toBe(100);
  });

  it("counts by Google's quota day, which starts at midnight Pacific time (9 pm in Auckland in summer)", () => {
    expect(quotaDay(at("2026-12-21T08:00:00+13:00"))).toBe("2026-12-20");
    expect(quotaDay(at("2026-12-21T20:59:59+13:00"))).toBe("2026-12-20");
    expect(quotaDay(at("2026-12-21T21:00:00+13:00"))).toBe("2026-12-21");
    expect(quotaResetsAt(at("2026-12-21T08:00:00+13:00"))).toBe(at("2026-12-21T21:00:00+13:00"));
  });

  it("leave now stops at its share; On my way home still gets the reserve; then nothing; numbers only in the log", async () => {
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    const now = at("2026-11-02T10:00:00+13:00");
    for (let i = 0; i < 3; i++) expect(await claimRoutesCall(db, "leave", now, SMALL)).toBe(true);
    expect(await claimRoutesCall(db, "leave", now, SMALL)).toBe(false);
    expect(await claimRoutesCall(db, "trip", now, SMALL)).toBe(true);
    expect(await claimRoutesCall(db, "trip", now, SMALL)).toBe(true);
    expect(await claimRoutesCall(db, "trip", now, SMALL)).toBe(false);
    expect(await routesUsageToday(db, now, SMALL)).toMatchObject({ trip: 2, leave: 3, total: 5, cap: 5, leaveLimit: 3 });
    // a new quota day starts afresh
    expect(await claimRoutesCall(db, "leave", now + 24 * 3600_000, SMALL)).toBe(true);
    const lines = logs.mock.calls.map((c) => c.join(" "));
    expect(lines).toHaveLength(6);
    for (const l of lines) expect(l).toMatch(/^routes calls \d{4}-\d{2}-\d{2}: \d+ \(trip \d+, leave \d+\)$/);
  });

  it("two at once never both take the last slot", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const now = at("2026-11-05T10:00:00+13:00");
    const got = await Promise.all(Array.from({ length: 8 }, () => claimRoutesCall(db, "leave", now, SMALL)));
    expect(got.filter(Boolean)).toHaveLength(3);
  });
});

describe("the drive-time module asks first", () => {
  it("a refused claim means no request to Google", async () => {
    const fake = vi.fn();
    expect(await driveTime(AWAY, HOME, { env: { GOOGLE_ROUTES_API_KEY: "k" }, fetch: fake as unknown as typeof fetch, claim: async () => false })).toBeNull();
    expect(fake).not.toHaveBeenCalled();
  });

  it("the stand-in costs nothing", async () => {
    const claim = vi.fn(async () => true);
    expect(await driveTime(AWAY, HOME, { env: { DRIVE_TIME_STANDIN: "1" }, claim })).not.toBeNull();
    expect(claim).not.toHaveBeenCalled();
  });

  it("On my way home counts as a trip call", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const home = await seedHousehold(db, "ru1");
    const m = (input: MutationInput): Mutation => ({ ...input, mid: randomUUID(), at: Date.now() }) as Mutation;
    await pushMutations(db, home.householdId, home.amal.id, [m({ type: "settings.update", patch: { location: HOME } })]);
    const now = at("2026-11-09T17:00:00+13:00");
    const fake = (async () => Response.json({ routes: [{ duration: "1500s" }] })) as unknown as typeof fetch;
    const { trip } = await startTrip(db, { userId: home.amal.id, householdId: home.householdId }, AWAY, now, { env: { GOOGLE_ROUTES_API_KEY: "k" }, fetch: fake });
    expect(trip.arrivesAt).toBe(now + 1500_000);
    expect(await routesUsageToday(db, now)).toMatchObject({ trip: 1, leave: 0 });
  });
});
