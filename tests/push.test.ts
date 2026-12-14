import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { pushSubscription } from "@/server/db/schema";
import { setPushTrips } from "@/server/people";
import {
  hasSubscription,
  notifyTripStart,
  removeSubscription,
  saveSubscription,
  subscriptionSchema,
  vapidConfig,
  type Sender,
  type Vapid,
} from "@/server/push";
import { startTrip } from "@/server/trips";
import { freshDb, seedHousehold } from "./setup/db";

/**
 * Web Push for "On my way home": subscriptions, who gets told, cleaning up
 * subscriptions the push service has dropped, and the service worker showing it.
 */

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await freshDb());
});
afterAll(() => close());

const NOW = Date.parse("2026-12-21T17:00:00+13:00");
const VAPID: Vapid = { publicKey: "pub", privateKey: "priv", subject: "https://home.example.test" };
let n = 0;
const sub = () => ({
  endpoint: `https://push.example.test/send/${++n}-${"x".repeat(20)}`,
  keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
});
let tag = 0;
const newHome = () => seedHousehold(db, `p${++tag}`);
const who = (home: Awaited<ReturnType<typeof newHome>>, name: "amal" | "bilal") => ({ userId: home[name].id, householdId: home.householdId });

function recorder(fail: Record<string, number> = {}) {
  const sent: { endpoint: string; payload: unknown }[] = [];
  const send: Sender = async (s, payload) => {
    const status = fail[s.endpoint];
    if (status) throw Object.assign(new Error("push service said no"), { statusCode: status });
    sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload) });
    return { statusCode: 201 };
  };
  return { sent, send };
}

describe("push subscriptions", () => {
  it("checks what a browser sends: https endpoints and well-formed keys only", () => {
    expect(subscriptionSchema.safeParse(sub()).success).toBe(true);
    expect(subscriptionSchema.safeParse({ ...sub(), endpoint: "http://push.example.test/x" }).success).toBe(false);
    expect(subscriptionSchema.safeParse({ ...sub(), keys: { p256dh: "short", auth: "a".repeat(22) } }).success).toBe(false);
  });

  it("saves, finds and forgets a browser; a browser that changes hands moves to the new adult", async () => {
    const home = await newHome();
    const s = sub();
    await saveSubscription(db, who(home, "amal"), s);
    expect(await hasSubscription(db, home.amal.id, s.endpoint)).toBe(true);
    await saveSubscription(db, who(home, "bilal"), s);
    expect(await hasSubscription(db, home.amal.id, s.endpoint)).toBe(false);
    expect(await hasSubscription(db, home.bilal.id, s.endpoint)).toBe(true);
    // Only its owner can forget it.
    await removeSubscription(db, who(home, "amal"), s.endpoint);
    expect(await hasSubscription(db, home.bilal.id, s.endpoint)).toBe(true);
    await removeSubscription(db, who(home, "bilal"), s.endpoint);
    expect(await hasSubscription(db, home.bilal.id, s.endpoint)).toBe(false);
  });

  it("needs both VAPID keys and a contact address", () => {
    expect(vapidConfig({})).toBeNull();
    expect(vapidConfig({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b", APP_URL: "https://home.example.test" })).toMatchObject({
      subject: "https://home.example.test",
    });
    expect(vapidConfig({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b", VAPID_SUBJECT: "nope" })).toBeNull();
  });
});

describe("telling the other adult", () => {
  it("pushes to every browser of the other adult, never to the traveller, with the name and arrival time only", async () => {
    const home = await newHome();
    const bilalPhone = sub();
    const bilalTablet = sub();
    const amalPhone = sub();
    await saveSubscription(db, who(home, "bilal"), bilalPhone);
    await saveSubscription(db, who(home, "bilal"), bilalTablet);
    await saveSubscription(db, who(home, "amal"), amalPhone);
    const { trip } = await startTrip(db, who(home, "amal"), null, NOW);
    const r = recorder();
    expect(await notifyTripStart(db, { ...trip, arrivesAt: Date.parse("2026-12-21T17:40:00+13:00") }, home.householdId, { vapid: VAPID, send: r.send })).toBe(2);
    expect(r.sent.map((s) => s.endpoint).sort()).toEqual([bilalPhone.endpoint, bilalTablet.endpoint].sort());
    expect(r.sent[0].payload).toEqual({
      title: "Amal is on the way home",
      body: "Home about 5:40 pm.",
      url: "/",
      tag: `trip-${trip.id}`,
    });
  });

  it("not if the other adult turned trip pushes off, or push isn't set up", async () => {
    const home = await newHome();
    await saveSubscription(db, who(home, "bilal"), sub());
    const { trip } = await startTrip(db, who(home, "amal"), null, NOW);
    expect(await notifyTripStart(db, trip, home.householdId, { vapid: null, send: recorder().send })).toBe(0);
    await setPushTrips(db, who(home, "bilal"), false);
    const r = recorder();
    expect(await notifyTripStart(db, trip, home.householdId, { vapid: VAPID, send: r.send })).toBe(0);
    expect(r.sent).toEqual([]);
  });

  it("removes a subscription the push service says is gone; keeps it on other failures, logging only the status", async () => {
    const home = await newHome();
    const gone = sub();
    const busy = sub();
    await saveSubscription(db, who(home, "bilal"), gone);
    await saveSubscription(db, who(home, "bilal"), busy);
    const { trip } = await startTrip(db, who(home, "amal"), null, NOW);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await notifyTripStart(db, trip, home.householdId, { vapid: VAPID, send: recorder({ [gone.endpoint]: 410, [busy.endpoint]: 503 }).send });
    const left = await db.select().from(pushSubscription).where(eq(pushSubscription.userId, home.bilal.id));
    expect(left.map((s) => s.endpoint)).toEqual([busy.endpoint]);
    expect(errors.mock.calls.flat().join(" ")).toBe("push failed: 503");
    errors.mockRestore();
  });

  it("another household's adults are never told", async () => {
    const home = await newHome();
    const other = await newHome();
    await saveSubscription(db, who(other, "bilal"), sub());
    const { trip } = await startTrip(db, who(home, "amal"), null, NOW);
    const r = recorder();
    expect(await notifyTripStart(db, trip, home.householdId, { vapid: VAPID, send: r.send })).toBe(0);
  });
});

describe("the service worker", () => {
  type Handler = (event: unknown) => void;
  let handlers: Record<string, Handler>;
  let shown: { title: string; options: { body: string; tag?: string; data: { url: string } } }[];
  let opened: string[];
  let focused: string[];
  let windows: { url: string; focus: () => Promise<void>; navigate: (u: string) => Promise<void> }[];

  beforeEach(() => {
    handlers = {};
    shown = [];
    opened = [];
    focused = [];
    windows = [];
    const self = {
      location: { origin: "https://home.example.test" },
      addEventListener: (type: string, fn: Handler) => (handlers[type] = fn),
      skipWaiting: async () => {},
      registration: { showNotification: async (title: string, options: never) => void shown.push({ title, options }) },
      clients: {
        claim: async () => {},
        matchAll: async () => windows,
        openWindow: async (url: string) => void opened.push(url),
      },
    };
    vm.runInNewContext(readFileSync("public/sw.js", "utf8"), { self, caches: {}, fetch, Response, URL, console, setTimeout });
  });

  async function fire(type: string, event: object) {
    const waits: Promise<unknown>[] = [];
    handlers[type]({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  }

  it("shows the push as a notification", async () => {
    await fire("push", { data: { json: () => ({ title: "Amal is on the way home", body: "Home about 5:40 pm.", url: "/", tag: "trip-1" }) } });
    expect(shown).toEqual([
      {
        title: "Amal is on the way home",
        options: expect.objectContaining({ body: "Home about 5:40 pm.", tag: "trip-1", data: { url: "/" } }),
      },
    ]);
  });

  it("a tap opens the app, or brings an open one forward; never another site", async () => {
    const close = vi.fn();
    await fire("notificationclick", { notification: { close, data: { url: "/" } } });
    expect(close).toHaveBeenCalled();
    expect(opened).toEqual(["https://home.example.test/"]);
    windows.push({ url: "https://home.example.test/tasks", focus: async () => void focused.push("x"), navigate: async () => {} });
    await fire("notificationclick", { notification: { close, data: { url: "/" } } });
    expect(focused).toHaveLength(1);
    expect(opened).toHaveLength(1);
    // A push can't send the app elsewhere.
    await fire("push", { data: { json: () => ({ title: "x", url: "https://elsewhere.example/" }) } });
    expect(shown.at(-1)?.options.data.url).toBe("/");
  });
});
