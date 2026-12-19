/**
 * Guest mode: the kitchen screen gets no groceries or tasks while it is on,
 * the PIN that turns it off there is hashed and rate limited, and it ends by
 * itself at the chosen time in Pacific/Auckland, never sooner than 4 hours.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { SyncEngine } from "@/client/sync/engine";
import { memoryStore } from "@/client/sync/storage";
import type { Db } from "@/server/db/client";
import { household } from "@/server/db/schema";
import {
  loadGuest,
  mayReceivePersonal,
  PIN_LOCK_MS,
  PIN_TRIES,
  setGuest,
  setGuestPin,
  turnOffWithPin,
} from "@/server/guest";
import { pullChanges } from "@/server/sync/pull";
import { pushMutations } from "@/server/sync/push";
import { SHARED } from "@/server/sync/visibility";
import { dueAzan } from "@/shared/dashboard-time";
import { guestEndsAt, guestStateAt, MIN_GUEST_MS, offAtText } from "@/shared/guest";
import { prayerTimesFor } from "@/shared/prayer";
import { DEFAULT_SETTINGS, settingsPatchSchema } from "@/shared/settings";
import type { Viewer } from "@/shared/sync/types";
import { freshDb, seedHousehold } from "./setup/db";

/** An instant from a New Zealand wall-clock time with its offset, e.g. "2026-12-13T21:00+13:00". */
const at = (iso: string) => Date.parse(iso);
const HOUR = 60 * 60_000;

describe("auto-off in Pacific/Auckland", () => {
  it("turned on at 9 pm, it ends at 2 am the next morning", () => {
    expect(guestEndsAt(at("2026-12-13T21:00+13:00"), "02:00")).toBe(at("2026-12-14T02:00+13:00"));
  });

  it("turned on at 1:30 am with a 2:00 am auto-off, it ends at 2:00 am the next night, not 30 minutes later", () => {
    expect(guestEndsAt(at("2026-12-14T01:30+13:00"), "02:00")).toBe(at("2026-12-15T02:00+13:00"));
  });

  it("is never less than 4 hours after it was turned on", () => {
    // 10:30 pm: 2 am is only 3.5 hours away, so the following night's.
    expect(guestEndsAt(at("2026-12-13T22:30+13:00"), "02:00")).toBe(at("2026-12-15T02:00+13:00"));
    // Exactly 4 hours is allowed.
    expect(guestEndsAt(at("2026-12-13T22:00+13:00"), "02:00")).toBe(at("2026-12-14T02:00+13:00"));
    for (let h = 0; h < 48; h += 0.25) {
      const since = at("2026-12-13T00:00+13:00") + h * HOUR;
      const end = guestEndsAt(since, "02:00")!;
      expect(end - since).toBeGreaterThanOrEqual(MIN_GUEST_MS);
      expect(end - since).toBeLessThan(MIN_GUEST_MS + 24 * HOUR);
    }
  });

  it("uses a custom time, and has no end when set to stay on", () => {
    expect(guestEndsAt(at("2026-12-13T18:00+13:00"), "23:30")).toBe(at("2026-12-13T23:30+13:00"));
    expect(guestEndsAt(at("2026-12-13T18:00+13:00"), null)).toBeNull();
  });

  it("on the night the clocks go forward, 2:00 am (which doesn't exist) becomes 3:00 am", () => {
    // New Zealand daylight time starts 2am Sunday 27 September 2026: 2:00 NZST jumps to 3:00 NZDT.
    expect(guestEndsAt(at("2026-09-26T20:00+12:00"), "02:00")).toBe(at("2026-09-27T03:00+13:00"));
  });

  it("on the night the clocks go back, 2:00 am (which happens twice) means the first one", () => {
    // Daylight time ends 3am Sunday 5 April 2026: 3:00 NZDT goes back to 2:00 NZST.
    expect(guestEndsAt(at("2026-04-04T20:00+13:00"), "02:00")).toBe(at("2026-04-05T02:00+13:00"));
  });

  it("is off once the time has passed, without anyone turning it off", () => {
    const since = at("2026-12-13T21:00+13:00");
    expect(guestStateAt(since, "02:00", true, at("2026-12-14T01:59+13:00")).on).toBe(true);
    expect(guestStateAt(since, "02:00", true, at("2026-12-14T02:00+13:00")).on).toBe(false);
    expect(guestStateAt(since, null, true, at("2027-01-01T00:00+13:00")).on).toBe(true);
  });

  it("reads the time aloud the usual way", () => {
    expect(offAtText("02:00")).toBe("2:00 am");
    expect(offAtText("23:30")).toBe("11:30 pm");
    expect(offAtText("12:05")).toBe("12:05 pm");
    expect(offAtText("00:15")).toBe("12:15 am");
  });
});

describe("guest settings", () => {
  it("default to the family's greeting, weather and prayer times shown, azan playing, off at 2 am", () => {
    expect(DEFAULT_SETTINGS["guest.message"]).toBe("");
    expect(DEFAULT_SETTINGS["guest.weather"]).toBe(true);
    expect(DEFAULT_SETTINGS["guest.prayer"]).toBe(true);
    expect(DEFAULT_SETTINGS["guest.muteAzan"]).toBe(false);
    expect(DEFAULT_SETTINGS["guest.offAt"]).toBe("02:00");
  });

  it("refuse a long welcome message and an unknown background", () => {
    expect(settingsPatchSchema.safeParse({ "guest.message": "x".repeat(81) }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ "guest.message": "Welcome, Aunty and Uncle" }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ "guest.background": "neon" }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ "guest.offAt": null }).success).toBe(true);
  });
});

describe("azan in guest mode", () => {
  const loc = { lat: -36.8485, lon: 174.7633, label: "Auckland Central" };
  const day = "2026-12-13";
  const times = prayerTimesFor(day, loc, DEFAULT_SETTINGS);
  const atDhuhr = times.dhuhr.getTime() + 1000;

  it("plays as usual", () => {
    expect(dueAzan(atDhuhr, day, times, DEFAULT_SETTINGS, new Set(), true)).toBe("dhuhr");
  });

  it("stays silent when 'Mute azan in guest mode' is on, and plays again once guest mode is off", () => {
    const muted = { ...DEFAULT_SETTINGS, "guest.muteAzan": true };
    expect(dueAzan(atDhuhr, day, times, muted, new Set(), true)).toBeNull();
    expect(dueAzan(atDhuhr, day, times, muted, new Set(), false)).toBe("dhuhr");
  });
});

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await freshDb());
});
afterAll(() => close());

const add = (name: string) => ({ type: "grocery.add" as const, mid: randomUUID(), at: Date.now(), itemId: randomUUID(), name });
const taskAdd = (title: string) => ({
  type: "task.add" as const,
  mid: randomUUID(),
  at: Date.now(),
  taskId: randomUUID(),
  title,
  owner: "both" as const,
});

/** A kitchen screen as a real sync engine against the real pull, guarded the way /api/sync guards it. */
function kitchenScreen(householdId: string) {
  const store = memoryStore();
  const viewer: Viewer = { kind: "device", deviceId: "d1", householdId, name: "Kitchen", members: [] };
  const http = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), "http://x");
    if (u.pathname === "/api/me") return Response.json(viewer);
    if (u.pathname === "/api/sync" && init?.method === "POST") {
      if (!(await mayReceivePersonal(db, viewer))) return Response.json({ error: "guest_mode" }, { status: 409 });
      return Response.json(await pushMutations(db, householdId, null, JSON.parse(init.body as string).mutations));
    }
    if (u.pathname === "/api/guest" && init?.method === "POST") {
      const body = JSON.parse(init.body as string);
      if (body.action === "on") return Response.json({ guest: await setGuest(db, householdId, true) });
      const r = await turnOffWithPin(db, householdId, body.pin);
      return Response.json(r.ok ? { guest: r.guest } : r, { status: r.ok ? 200 : 403 });
    }
    return Response.json(await pullChanges(db, householdId, Number(u.searchParams.get("since")), SHARED));
  }) as typeof fetch;
  return { engine: new SyncEngine(store, http), store };
}

async function waitFor(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("the kitchen screen receives no grocery or task data in guest mode", () => {
  it("gets empty lists while a phone still gets everything, and everything again once it ends", async () => {
    const fam = await seedHousehold(db, "lists");
    await pushMutations(db, fam.householdId, fam.amal.id, [add("Milk"), taskAdd("Fix the gate")]);
    const before = await pullChanges(db, fam.householdId, 0, SHARED);
    expect(before.groceries).toHaveLength(1);

    await setGuest(db, fam.householdId, true);
    for (const since of [0, before.version, before.version + 100]) {
      const pulled = await pullChanges(db, fam.householdId, since, SHARED);
      expect(pulled.guest?.on).toBe(true);
      expect(pulled.full).toBe(true);
      expect(pulled.groceries).toEqual([]);
      expect(pulled.tasks).toEqual([]);
      expect(pulled.suggestions).toEqual([]);
      expect(pulled.history).toEqual([]);
      expect(JSON.stringify(pulled)).not.toMatch(/Milk|Fix the gate/);
      // Settings still come (the welcome message, the background).
      expect(pulled.settings).not.toBeNull();
    }
    const phone = await pullChanges(db, fam.householdId, 0, { kind: "person", userId: fam.amal.id });
    expect(phone.groceries.map((g) => g.name)).toEqual(["Milk"]);
    expect(phone.guest?.on).toBe(true);

    await setGuest(db, fam.householdId, false);
    const after = await pullChanges(db, fam.householdId, 0, SHARED);
    expect(after.guest?.on).toBe(false);
    expect(after.groceries.map((g) => g.name)).toEqual(["Milk"]);
  });

  it("refuses the screen's changes but never a phone's", async () => {
    const fam = await seedHousehold(db, "refuse");
    const device: Viewer = { kind: "device", deviceId: "d", householdId: fam.householdId, name: "K", members: [] };
    const person: Viewer = { kind: "user", userId: fam.amal.id, householdId: fam.householdId, name: "Amal", members: [] };
    expect(await mayReceivePersonal(db, device)).toBe(true);
    await setGuest(db, fam.householdId, true);
    expect(await mayReceivePersonal(db, device)).toBe(false);
    expect(await mayReceivePersonal(db, person)).toBe(true);
  });

  it("makes the screen clear what it already holds, from memory and from storage, and fill up again after", async () => {
    const fam = await seedHousehold(db, "clear");
    await pushMutations(db, fam.householdId, fam.amal.id, [add("Dates"), taskAdd("Call the plumber")]);
    const { engine, store } = kitchenScreen(fam.householdId);
    await engine.start();
    await waitFor(() => Object.keys(engine.view.groceries).length === 1);
    expect(Object.keys(engine.view.tasks)).toHaveLength(1);

    // Turned on from a phone; the screen hears of it on its next pull.
    await setGuest(db, fam.householdId, true);
    await engine.pull();
    expect(engine.guest.on).toBe(true);
    expect(engine.view.groceries).toEqual({});
    expect(engine.view.tasks).toEqual({});
    expect(engine.history).toEqual({});
    await engine.saved();
    const saved = JSON.stringify(await store.load());
    expect(saved).not.toMatch(/Dates|Call the plumber/);

    // Anything it tries to change in guest mode goes nowhere.
    engine.mutate({ type: "grocery.add", itemId: randomUUID(), name: "Should not appear" });
    expect(engine.status.unsent).toBe(0);

    // A wrong PIN changes nothing; turning it off from a phone brings the lists back.
    await setGuest(db, fam.householdId, false);
    await engine.pull();
    expect(engine.guest.on).toBe(false);
    expect(Object.values(engine.view.groceries).map((g) => g.name)).toEqual(["Dates"]);
    expect(Object.values(engine.view.tasks).map((t) => t.title)).toEqual(["Call the plumber"]);
  });

  it("drops a change the screen queued just before guest mode started, instead of saying it couldn't save", async () => {
    const fam = await seedHousehold(db, "queued");
    const { engine } = kitchenScreen(fam.householdId);
    await engine.start();
    await setGuest(db, fam.householdId, true);
    engine.mutate({ type: "grocery.add", itemId: randomUUID(), name: "Late tick" });
    await waitFor(() => engine.guest.on && engine.status.unsent === 0);
    expect(engine.status.failed).toBe(false);
    const phone = await pullChanges(db, fam.householdId, 0, { kind: "person", userId: fam.amal.id });
    expect(phone.groceries.map((g) => g.name)).not.toContain("Late tick");
  });

  it("goes back to the lists by itself at the auto-off time", async () => {
    const fam = await seedHousehold(db, "auto");
    await pushMutations(db, fam.householdId, fam.amal.id, [add("Bread")]);
    const since = at("2026-12-13T21:00+13:00");
    await setGuest(db, fam.householdId, true, since);
    expect((await pullChanges(db, fam.householdId, 0, SHARED, at("2026-12-14T01:59+13:00"))).groceries).toEqual([]);
    const later = await pullChanges(db, fam.householdId, 0, SHARED, at("2026-12-14T02:00+13:00"));
    expect(later.guest?.on).toBe(false);
    expect(later.groceries.map((g) => g.name)).toEqual(["Bread"]);
  });

  it("every API route says whether it serves personal data, and those that do check guest mode", () => {
    // A new route must be added here. Personal ones must call mayReceivePersonal (or pass through
    // pullChanges, which applies the same rule), so later panels respect guest mode too.
    // "adult's own": personal, but only ever for one adult on their own phone, never the kitchen
    // screen, so guest mode (which is about the kitchen screen) doesn't apply.
    const classified: Record<string, "personal" | "not personal" | "adult's own"> = {
      "auth/login": "not personal",
      "auth/logout": "not personal",
      devices: "not personal", // adults only
      "drive-usage": "not personal", // adults only: a count of Google Routes calls, numbers only
      "calendar/accounts": "not personal", // adults only, and only their own connections
      "calendar/callback": "not personal", // adults only
      "calendar/calendars": "not personal", // adults only
      "calendar/connect": "not personal", // adults only
      "calendar/default": "not personal", // adults only
      "calendar/events": "personal",
      "groceries/usual": "personal", // what the household usually buys
      weekend: "personal", // the household's picks; guests get the card only if "weekend.showToGuests" is on
      leave: "personal", // drive times to the household's events
      guest: "not personal",
      health: "not personal",
      me: "not personal", // the family's names, used in the welcome
      "pair/claim": "not personal",
      pair: "not personal", // adults only
      places: "not personal",
      planes: "personal", // shows where home is; guests see it only if "Show planes to guests" is on
      "quick-add": "personal",
      stream: "not personal", // version numbers only; data always comes through /api/sync
      sync: "personal",
      weather: "not personal",
      "widget/feed": "adult's own", // the home screen widget, signed in with one adult's widget key
      "widget/key": "not personal", // adults only: their own widget key
      trips: "not personal", // adults only: start, stop, carry on, end or cancel their own trip (trips reach devices through sync)
      arrive: "adult's own", // a phone automation with one adult's arrival key: ends only that adult's trip, says nothing back
      "arrive/key": "not personal", // adults only: their own arrival key
      people: "not personal", // adults only: their own car
      flights: "not personal", // adults only: type, clear or choose an event's flight, and this month's lookup count (flight status reaches screens with the calendar, none to the kitchen screen in guest mode)
      renewals: "not personal", // adults only: add, edit, renew or delete a renewal (renewals reach devices through sync, none to the kitchen screen in guest mode)
      "people/photo": "personal", // the faces in the cars, hidden with them in guest mode
      push: "not personal", // adults only: their own notifications
      "announce/speech": "not personal", // says back only the sentence it is sent; the screen's own rules decide whether to ask
      songs: "not personal", // the playlist: titles the household typed, nothing else; the music button stays in guest mode. Adults only add songs
      "songs/[id]": "not personal", // adults only: rename, mark a lullaby, delete
      "songs/order": "not personal", // adults only: reorder
      "songs/[id]/file": "not personal", // a song's file, to a signed-in adult or a paired screen of the same household
    };
    const root = path.join(process.cwd(), "src/app/api");
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = path.join(dir, n);
        return statSync(p).isDirectory() ? walk(p) : n === "route.ts" ? [p] : [];
      });
    const routes = walk(root).map((f) => path.relative(root, path.dirname(f)).split(path.sep).join("/"));
    expect(routes.filter((r) => !(r in classified))).toEqual([]);
    for (const r of routes.filter((r) => classified[r] === "personal")) {
      expect(readFileSync(path.join(root, r, "route.ts"), "utf8")).toContain("mayReceivePersonal");
    }
    // An adult's own route never takes the kitchen screen's sign-in.
    for (const r of routes.filter((r) => classified[r] === "adult's own")) {
      expect(readFileSync(path.join(root, r, "route.ts"), "utf8")).not.toMatch(/viewerFor|DEVICE_COOKIE|cookies/);
    }
  });
});

describe("the kitchen screen's PIN", () => {
  async function guestHome(tag: string) {
    const fam = await seedHousehold(db, tag);
    await setGuestPin(db, fam.householdId, "4821");
    await setGuest(db, fam.householdId, true);
    return fam;
  }

  it("is stored as an Argon2id hash, never as the digits", async () => {
    const fam = await guestHome("hash");
    const [row] = await db.select({ h: household.guestPinHash }).from(household).where(sql`id = ${fam.householdId}`);
    expect(row.h).toMatch(/^\$argon2id\$/);
    expect(row.h).not.toContain("4821");
    expect((await loadGuest(db, fam.householdId)).pinSet).toBe(true);
    expect(JSON.stringify(await pullChanges(db, fam.householdId, 0, SHARED))).not.toContain("argon2");
  });

  it("turns guest mode off with the right PIN and not with a wrong one", async () => {
    const fam = await guestHome("right");
    const wrong = await turnOffWithPin(db, fam.householdId, "1111");
    expect(wrong).toEqual({ ok: false, error: "wrong_pin", triesLeft: PIN_TRIES - 1 });
    expect((await loadGuest(db, fam.householdId)).on).toBe(true);
    const right = await turnOffWithPin(db, fam.householdId, "4821");
    expect(right.ok).toBe(true);
    expect((await loadGuest(db, fam.householdId)).on).toBe(false);
  });

  it("locks for 15 minutes after 5 wrong tries, refusing even the right PIN, then works again", async () => {
    const fam = await guestHome("lock");
    const t0 = Date.now();
    for (let i = 1; i < PIN_TRIES; i++) {
      expect(await turnOffWithPin(db, fam.householdId, "0000", t0 + i)).toMatchObject({ triesLeft: PIN_TRIES - i });
    }
    expect(await turnOffWithPin(db, fam.householdId, "0000", t0 + 10)).toMatchObject({ error: "locked" });
    const locked = await turnOffWithPin(db, fam.householdId, "4821", t0 + 60_000);
    expect(locked).toMatchObject({ ok: false, error: "locked" });
    expect((locked as { retryInMs: number }).retryInMs).toBeGreaterThan(PIN_LOCK_MS - 61_000);
    expect((await loadGuest(db, fam.householdId)).on).toBe(true);
    // Tries during the lock don't extend it.
    expect(await turnOffWithPin(db, fam.householdId, "4821", t0 + PIN_LOCK_MS - 1)).toMatchObject({ error: "locked" });
    expect((await turnOffWithPin(db, fam.householdId, "4821", t0 + 10 + PIN_LOCK_MS + 1)).ok).toBe(true);
  });

  it("counts tries for the household, whichever screen they come from, and parallel tries can't slip past", async () => {
    const fam = await guestHome("parallel");
    const results = await Promise.all(
      Array.from({ length: 12 }, () => turnOffWithPin(db, fam.householdId, "9999")),
    );
    const checked = results.filter((r) => !r.ok && r.error === "wrong_pin").length;
    expect(checked).toBeLessThanOrEqual(PIN_TRIES - 1);
    expect(results.filter((r) => !r.ok && r.error === "locked").length).toBeGreaterThanOrEqual(12 - PIN_TRIES);
    expect(await turnOffWithPin(db, fam.householdId, "4821")).toMatchObject({ error: "locked" });
  });

  it("forgets old wrong tries after 15 minutes", async () => {
    const fam = await guestHome("forget");
    const t0 = Date.now();
    for (let i = 0; i < PIN_TRIES - 1; i++) await turnOffWithPin(db, fam.householdId, "0000", t0 + i);
    const later = await turnOffWithPin(db, fam.householdId, "0000", t0 + PIN_LOCK_MS + 10);
    expect(later).toMatchObject({ triesLeft: PIN_TRIES - 1 });
  });

  it("refuses a PIN that isn't 4 digits without using up a try, and says when none is set", async () => {
    const fam = await guestHome("shape");
    for (const bad of ["123", "12345", "12a4", "", null]) {
      expect(await turnOffWithPin(db, fam.householdId, bad)).toEqual({ ok: false, error: "bad_pin" });
    }
    expect(await turnOffWithPin(db, fam.householdId, "0000")).toMatchObject({ triesLeft: PIN_TRIES - 1 });

    const noPin = await seedHousehold(db, "nopin");
    await setGuest(db, noPin.householdId, true);
    expect(await turnOffWithPin(db, noPin.householdId, "1234")).toEqual({ ok: false, error: "no_pin" });
    await expect(setGuestPin(db, noPin.householdId, "12a4")).rejects.toThrow();
  });

  it("is not needed on a phone, and changing it clears the lock", async () => {
    const fam = await guestHome("phone");
    for (let i = 0; i < PIN_TRIES; i++) await turnOffWithPin(db, fam.householdId, "0000");
    expect(await turnOffWithPin(db, fam.householdId, "4821")).toMatchObject({ error: "locked" });
    await setGuestPin(db, fam.householdId, "5555");
    expect((await turnOffWithPin(db, fam.householdId, "5555")).ok).toBe(true);
    await setGuest(db, fam.householdId, true);
    expect((await setGuest(db, fam.householdId, false)).on).toBe(false);
  });

  it("turns off through the screen's own engine and brings the lists back", async () => {
    const fam = await guestHome("engine");
    await pushMutations(db, fam.householdId, fam.amal.id, [add("Lemons")]);
    const { engine } = kitchenScreen(fam.householdId);
    await engine.start();
    expect(engine.guest.on).toBe(true);
    expect(engine.view.groceries).toEqual({});
    const wrong = await engine.guestRequest({ action: "off", pin: "1212" });
    expect(wrong.ok).toBe(false);
    expect(engine.guest.on).toBe(true);
    const right = await engine.guestRequest({ action: "off", pin: "4821" });
    expect(right.ok).toBe(true);
    await waitFor(() => Object.keys(engine.view.groceries).length === 1);
    expect(engine.guest.on).toBe(false);
  });
});
