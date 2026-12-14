import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { CalEvent } from "@/shared/calendar";
import {
  departGuess,
  driveText,
  LEAVE_BUFFER_MS,
  LEAVE_LOOKAHEAD_MS,
  LEAVE_MAX,
  leaveByFor,
  leaveCandidates,
  leaveLine,
  leaveToShow,
  looksOnline,
  type Leave,
} from "@/shared/leave";
import type { Mutation, MutationInput } from "@/shared/sync/mutations";
import type { Db } from "@/server/db/client";
import { driveTime, standInAddressSeconds } from "@/server/drive";
import { setGuest } from "@/server/guest";
import { clearLeaveCache, leaveCacheMs, leaveFor } from "@/server/leave";
import { pushMutations } from "@/server/sync/push";
import { freshDb, seedHousehold } from "./setup/db";

/**
 * Leave now: which events get a drive time, the leave-by time and its words,
 * the drive-time module with an address, guest mode, no home, the cache, and
 * that event places never reach the logs. Times are Monday 21 Dec 2026 in
 * Auckland; home is central Auckland. Places are made up.
 */

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await freshDb());
});
afterAll(() => close());
beforeEach(() => clearLeaveCache());
afterEach(() => vi.restoreAllMocks());

const NOW = Date.parse("2026-12-21T08:00:00+13:00");
const HOME = { lat: -36.8485, lon: 174.7633, label: "Auckland Central" };
const at = (hhmm: string, day = "2026-12-21") => Date.parse(`${day}T${hhmm}:00+13:00`);
const STANDIN = { env: { DRIVE_TIME_STANDIN: "1" } };

let n = 0;
function ev(over: Partial<CalEvent> = {}): CalEvent {
  const id = `e${++n}`;
  return {
    key: `cal|${id}`,
    calendarKey: "cal",
    eventId: id,
    icalUid: null,
    allDay: false,
    start: at("10:00"),
    end: at("11:00"),
    startDate: null,
    endDate: null,
    title: "Dentist",
    location: "12 Example Road, Mt Eden",
    busy: false,
    tentative: false,
    forWhom: null,
    editable: false,
    recurring: false,
    ...over,
  };
}

describe("which events", () => {
  it("timed events with a real place, starting within three hours, soonest first, at most three", () => {
    expect(LEAVE_LOOKAHEAD_MS).toBe(3 * 60 * 60_000);
    const keep = [ev({ start: at("10:45") }), ev({ start: at("09:00") }), ev({ start: at("11:00"), tentative: true })];
    const drop = [
      ev({ start: at("07:00") }), // already started
      ev({ allDay: true }),
      ev({ busy: true, title: null }),
      ev({ location: null }),
      ev({ location: "   " }),
      ev({ location: "https://example.zoom.us/j/123" }),
      ev({ location: "Microsoft Teams Meeting" }),
      ev({ location: "Google Meet" }),
      ev({ start: at("11:01") }), // more than three hours away
      ev({ start: at("09:00", "2026-12-22") }),
    ];
    const got = leaveCandidates([...drop, ...keep], NOW);
    expect(got.map((e) => e.start)).toEqual([at("09:00"), at("10:45"), at("11:00")]);
    const many = Array.from({ length: 6 }, (_, i) => ev({ start: at(`09:${i}0`), location: `Place ${i}` }));
    expect(leaveCandidates(many, NOW)).toHaveLength(LEAVE_MAX);
  });

  it("the same place at the same time counts once", () => {
    const a = ev({ start: at("10:00"), location: "Example Hall, Ponsonby" });
    const b = ev({ start: at("10:00"), location: "example hall, ponsonby " });
    expect(leaveCandidates([a, b], NOW)).toHaveLength(1);
  });

  it("video calls and links are not places to drive to; ordinary addresses are", () => {
    for (const p of ["Zoom", "https://meet.google.com/abc", "Online", "Phone call", "TBC", "Webex"]) expect(looksOnline(p)).toBe(true);
    for (const p of ["12 Example Road, Mt Eden", "Example Medical Centre", "Teamster Hall"]) expect(looksOnline(p)).toBe(false);
  });
});

describe("leave-by time", () => {
  it("the start, less the drive and five minutes to park, to the minute before", () => {
    expect(LEAVE_BUFFER_MS).toBe(5 * 60_000);
    expect(leaveByFor(at("10:00"), 25 * 60)).toBe(at("09:30"));
    expect(leaveByFor(at("10:00"), 25 * 60 + 20)).toBe(at("09:29"));
  });

  it("asks about the traffic for about when they will set off, never the past", () => {
    expect(departGuess(at("12:00"), NOW)).toBe(at("11:15"));
    expect(departGuess(at("08:20"), NOW)).toBe(NOW);
  });

  it("says when to leave, urgent from 15 minutes before, 'Leave now' once it is time, nothing once started", () => {
    const l: Leave = { eventKey: "k", start: at("10:00"), driveSeconds: 25 * 60, leaveBy: at("09:30"), source: "google" };
    expect(leaveLine(l, NOW)).toEqual({ text: "Leave by 9:30 am · 25 min drive", urgent: false });
    expect(leaveLine(l, at("09:15"))).toEqual({ text: "Leave by 9:30 am · 25 min drive", urgent: true });
    expect(leaveLine(l, at("09:31"))).toEqual({ text: "Leave now · 25 min drive", urgent: true });
    expect(leaveLine(l, at("10:00"))).toBeNull();
    expect(driveText(30)).toBe("1 min");
    expect(driveText(3600)).toBe("1 hr");
    expect(driveText(4200)).toBe("1 hr 10 min");
  });

  it("the kitchen screen shows the next one; the morning brief each of today's", () => {
    const mk = (start: number): Leave => ({ eventKey: String(start), start, driveSeconds: 600, leaveBy: start - 900_000, source: "standin" });
    const list = [mk(at("09:00")), mk(at("15:00")), mk(at("07:30", "2026-12-22"))];
    expect(leaveToShow(list, false, "2026-12-21")).toEqual([list[0]]);
    expect(leaveToShow(list, true, "2026-12-21")).toEqual([list[0], list[1]]);
  });
});

describe("drive time to an address", () => {
  it("Google gets the address as the destination, traffic-aware, departing when given", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fake = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return Response.json({ routes: [{ duration: "1500s" }] });
    }) as unknown as typeof fetch;
    const departAt = new Date(Date.now() + 3 * 3600_000);
    const got = await driveTime(HOME, { address: "12 Example Road, Mt Eden" }, { env: { GOOGLE_ROUTES_API_KEY: "k" }, fetch: fake, departAt });
    expect(got).toEqual({ seconds: 1500, source: "google" });
    expect(bodies[0]).toMatchObject({
      destination: { address: "12 Example Road, Mt Eden" },
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_AWARE",
      departureTime: departAt.toISOString(),
    });
  });

  it("the stand-in gives a steady 8 to 40 minutes for an address", async () => {
    const s = standInAddressSeconds("12 Example Road, Mt Eden");
    expect(s).toBe(standInAddressSeconds(" 12 example road, mt eden "));
    expect(s).toBeGreaterThanOrEqual(8 * 60);
    expect(s).toBeLessThanOrEqual(40 * 60);
    expect(await driveTime(HOME, { address: "12 Example Road, Mt Eden" }, STANDIN)).toEqual({ seconds: s, source: "standin" });
  });
});

describe("leave now on the server", () => {
  let tag = 0;
  let clock = NOW;
  const m = (input: MutationInput): Mutation => ({ ...input, mid: randomUUID(), at: ++clock }) as Mutation;
  async function newHome(withLocation = true) {
    const home = await seedHousehold(db, `l${++tag}`);
    if (withLocation) await pushMutations(db, home.householdId, home.amal.id, [m({ type: "settings.update", patch: { location: HOME } })]);
    const device = { kind: "device" as const, deviceId: "d", householdId: home.householdId, name: "Kitchen", members: [] };
    const phone = { kind: "user" as const, userId: home.amal.id, householdId: home.householdId, name: "Amal", members: [] };
    return { home, device, phone };
  }
  const events = [ev({ start: at("10:00"), location: "12 Example Road, Mt Eden" }), ev({ start: at("10:45"), location: "Example Hall, Ponsonby" })];
  const load = async () => ({ events, calendars: [] });

  it("works out the leave-by time for the next events with a place", async () => {
    const { device } = await newHome();
    const got = await leaveFor(db, device, NOW, { ...STANDIN, load });
    expect(got.leave.map((l) => l.eventKey)).toEqual(events.map((e) => e.key));
    const first = got.leave[0];
    expect(first.driveSeconds).toBe(standInAddressSeconds("12 Example Road, Mt Eden"));
    expect(first.leaveBy).toBe(leaveByFor(at("10:00"), first.driveSeconds));
    expect(first.source).toBe("standin");
  });

  it("the kitchen screen gets nothing in guest mode; the adults' phones still do", async () => {
    const { home, device, phone } = await newHome();
    await setGuest(db, home.householdId, true, NOW);
    const loader = vi.fn(load);
    expect(await leaveFor(db, device, NOW + 1000, { ...STANDIN, load: loader })).toEqual({ leave: [], hidden: true });
    expect(loader).not.toHaveBeenCalled();
    expect((await leaveFor(db, phone, NOW + 1000, { ...STANDIN, load })).leave).toHaveLength(2);
  });

  it("no home location, or no drive times at all, says so and asks no one", async () => {
    const { device } = await newHome(false);
    const fake = vi.fn();
    expect(await leaveFor(db, device, NOW, { ...STANDIN, load })).toEqual({ leave: [], noHome: true });
    const { device: d2 } = await newHome();
    expect(await leaveFor(db, d2, NOW, { env: {}, load, fetch: fake as unknown as typeof fetch })).toEqual({ leave: [], noProvider: true });
    expect(fake).not.toHaveBeenCalled();
  });

  it("keeps an answer 30 minutes, or 10 once the event is under an hour away", () => {
    expect(leaveCacheMs(at("10:00"), at("08:00"))).toBe(30 * 60_000);
    expect(leaveCacheMs(at("10:00"), at("08:59"))).toBe(30 * 60_000);
    expect(leaveCacheMs(at("10:00"), at("09:00"))).toBe(10 * 60_000);
    expect(leaveCacheMs(at("10:00"), at("09:45"))).toBe(10 * 60_000);
  });

  it("asks Google once per place for 30 minutes, then every 10 in the last hour, and never logs a place", async () => {
    const { device, phone } = await newHome();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    let calls = 0;
    const fake = (async () => {
      calls++;
      return calls === 1 ? Response.json({ routes: [{ duration: "1200s" }] }) : new Response("no", { status: 500 });
    }) as unknown as typeof fetch;
    const google = { env: { GOOGLE_ROUTES_API_KEY: "k" }, fetch: fake, load };
    const first = await leaveFor(db, device, NOW, google);
    expect(calls).toBe(2);
    expect(first.leave).toHaveLength(1); // the second place failed: no line for it, rather than a wrong one
    await leaveFor(db, phone, NOW + 5 * 60_000, google);
    expect(calls).toBe(2);
    await leaveFor(db, device, NOW + 29 * 60_000, google);
    expect(calls).toBe(2); // the failure is kept as long, not retried at every request
    await leaveFor(db, device, at("08:31"), google);
    expect(calls).toBe(4);
    await leaveFor(db, device, at("09:01"), google); // both due again; 10:00 is now under an hour away
    expect(calls).toBe(6);
    await leaveFor(db, device, at("09:10"), google);
    expect(calls).toBe(6);
    await leaveFor(db, device, at("09:12"), google); // only 10:00 (kept 10 minutes); 10:45 is still kept 30
    expect(calls).toBe(7);
    const logged = [...errors.mock.calls, ...logs.mock.calls].flat().join(" ");
    expect(logged).not.toMatch(/Example|Mt Eden|Ponsonby/);
  });

  it("another household never shares a cached answer", async () => {
    const a = await newHome();
    const b = await newHome();
    let calls = 0;
    const fake = (async () => {
      calls++;
      return Response.json({ routes: [{ duration: "900s" }] });
    }) as unknown as typeof fetch;
    const google = { env: { GOOGLE_ROUTES_API_KEY: "k" }, fetch: fake, load };
    await leaveFor(db, a.device, NOW, google);
    await leaveFor(db, b.device, NOW, google);
    expect(calls).toBe(4);
  });

  it("events more than three hours away get no drive time and cost nothing", async () => {
    const { device } = await newHome();
    const fake = vi.fn();
    const later = async () => ({ events: [ev({ start: at("11:30") }), ev({ start: at("15:00"), location: "Example Hall, Ponsonby" })], calendars: [] });
    const got = await leaveFor(db, device, NOW, { env: { GOOGLE_ROUTES_API_KEY: "k" }, fetch: fake as unknown as typeof fetch, load: later });
    expect(got).toEqual({ leave: [] });
    expect(fake).not.toHaveBeenCalled();
  });

  it("asks Google nothing once leave now's share of the day is spent", async () => {
    const { device } = await newHome();
    const fake = vi.fn();
    const spent = { env: { GOOGLE_ROUTES_API_KEY: "k", ROUTES_DAILY_CAP: "40", ROUTES_TRIP_RESERVE: "40" }, fetch: fake as unknown as typeof fetch, load };
    expect(await leaveFor(db, device, NOW, spent)).toEqual({ leave: [] });
    expect(fake).not.toHaveBeenCalled();
  });
});
