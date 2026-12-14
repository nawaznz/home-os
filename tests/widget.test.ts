import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import type { Mutation, MutationInput } from "@/shared/sync/mutations";
import { WIDGET_PEOPLE_COLOURS, type WidgetFeed } from "@/shared/widget";
import { hashToken } from "@/server/auth/crypto";
import { LIMITS } from "@/server/auth/rate-limit";
import type { Db } from "@/server/db/client";
import { calendarEvent, calendarSource, session, widgetToken } from "@/server/db/schema";
import { pushMutations } from "@/server/sync/push";
import { cachedFeed, FEED_TTL_MS, forgetFeed } from "@/server/widget/cache";
import { buildWidgetFeed } from "@/server/widget/feed";
import { createWidgetKey, revokeWidgetKey, setWidgetPrivate, widgetKeyOwner, widgetKeyStatus } from "@/server/widget/keys";
import { serveWidgetFeed } from "@/server/widget/serve";
import { freshDb, seedHousehold } from "./setup/db";

/**
 * The home screen widget: its key (shown once, stored hashed, one live per
 * adult, good only for the feed) and what the feed may contain. Times are
 * Monday 21 Dec 2026, 5 pm in Auckland.
 */

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await freshDb());
});
afterAll(() => close());
afterEach(() => {
  forgetFeed();
  vi.restoreAllMocks();
});

const NOW = Date.parse("2026-12-21T17:00:00+13:00");
const APP = "https://home.example.test";
type Home = Awaited<ReturnType<typeof seedHousehold>>;
let tag = 0;
const newHome = () => seedHousehold(db, `w${++tag}`);

let clock = NOW;
const m = (input: MutationInput): Mutation => ({ ...input, mid: randomUUID(), at: ++clock }) as Mutation;
const push = (home: Home, actor: string, ...inputs: MutationInput[]) => pushMutations(db, home.householdId, actor, inputs.map(m));
const adult = (home: Home, who: "amal" | "bilal") => ({ userId: home[who].id, householdId: home.householdId });

let ip = 0;
async function fetchFeed(key: string | null, extra: { ifNoneMatch?: string; ip?: string; now?: number } = {}) {
  const res = await serveWidgetFeed({
    db,
    authorization: key === null ? null : `Bearer ${key}`,
    ifNoneMatch: extra.ifNoneMatch ?? null,
    ip: extra.ip ?? `10.0.0.${++ip}`,
    appUrl: APP,
    now: extra.now ?? NOW,
  });
  const text = await res.text();
  return { res, text, json: text ? JSON.parse(text) : null };
}
const feedOf = async (key: string) => (await fetchFeed(key)).json as WidgetFeed;

/** A household with lists, tasks of every kind, calendars and settings. */
async function busyHome() {
  const home = await newHome();
  const { amal, bilal } = home;
  await push(
    home,
    amal.id,
    {
      type: "settings.update",
      patch: {
        location: { lat: -36.8485, lon: 174.7633, label: "Auckland Central" },
        "bins.schedule": { weekday: 2, bins: { rubbish: { every: 1, from: "2026-12-01" } } },
      },
    },
    { type: "grocery.add", itemId: randomUUID(), name: "Milk", quantity: null },
    { type: "grocery.add", itemId: randomUUID(), name: "Eggs", quantity: null },
    { type: "grocery.add", itemId: randomUUID(), name: "Bread", quantity: null },
    { type: "grocery.add", itemId: randomUUID(), name: "Apples", quantity: null },
    { type: "task.add", taskId: randomUUID(), title: "Shared plumber call", owner: "both", dueOn: "2026-12-21", dueAt: "18:30" },
    { type: "task.add", taskId: randomUUID(), title: "Amal renews rego", owner: amal.id, dueOn: "2026-12-21" },
    { type: "task.add", taskId: randomUUID(), title: "Amal overdue form", owner: amal.id, dueOn: "2026-12-18" },
    { type: "task.add", taskId: randomUUID(), title: "Amal secret gift", owner: amal.id, dueOn: "2026-12-21", private: true },
    { type: "task.add", taskId: randomUUID(), title: "Amal next week", owner: amal.id, dueOn: "2026-12-28" },
  );
  await push(
    home,
    bilal.id,
    { type: "task.add", taskId: randomUUID(), title: "Bilal shared chore", owner: bilal.id, dueOn: "2026-12-21" },
    { type: "task.add", taskId: randomUUID(), title: "Bilal hidden surprise", owner: bilal.id, dueOn: "2026-12-21", private: true },
  );
  const source = (calendarKey: string, owner: string, extra: Partial<typeof calendarSource.$inferInsert> = {}) => ({
    householdId: home.householdId,
    calendarKey,
    name: calendarKey,
    shown: true,
    owner,
    colour: "blue",
    ...extra,
  });
  await db.insert(calendarSource).values([
    source(`a-${tag}`, amal.id),
    source(`b-${tag}`, bilal.id),
    source(`hidden-${tag}`, amal.id, { shown: false }),
    source(`busy-${tag}`, bilal.id, { privacy: "busy" }),
  ]);
  const event = (calendarKey: string, eventId: string, title: string, start: string, end: string, busy = false) => ({
    householdId: home.householdId,
    calendarKey,
    eventId,
    icalUid: null,
    allDay: false,
    startsAt: new Date(start),
    endsAt: new Date(end),
    title: busy ? null : title,
    busy,
    tentative: false,
    recurring: false,
  });
  await db.insert(calendarEvent).values([
    event(`a-${tag}`, "e1", "Amal dentist", "2026-12-21T18:00:00+13:00", "2026-12-21T19:00:00+13:00"),
    event(`a-${tag}`, "e0", "Amal morning meeting", "2026-12-21T09:00:00+13:00", "2026-12-21T10:00:00+13:00"),
    event(`b-${tag}`, "e2", "Bilal swimming", "2026-12-22T16:30:00+13:00", "2026-12-22T17:15:00+13:00"),
    event(`hidden-${tag}`, "e3", "Hidden calendar thing", "2026-12-21T19:00:00+13:00", "2026-12-21T20:00:00+13:00"),
    event(`busy-${tag}`, "e4", "Bilal private appointment", "2026-12-22T10:00:00+13:00", "2026-12-22T11:00:00+13:00", true),
  ]);
  return home;
}

describe("widget keys", () => {
  it("are shown once, stored only as a hash, and start hosw_", async () => {
    const home = await newHome();
    const key = await createWidgetKey(db, adult(home, "amal"), NOW);
    expect(key).toMatch(/^hosw_[A-Za-z0-9_-]{43}$/);
    const rows = await db.select().from(widgetToken).where(eq(widgetToken.userId, home.amal.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(hashToken(key));
    expect(JSON.stringify(rows)).not.toContain(key);
    const status = await widgetKeyStatus(db, home.amal.id);
    expect(status.key).toMatchObject({ includePrivate: false, lastUsedAt: null });
    expect(JSON.stringify(status)).not.toContain(key);
  });

  it("one live key per adult: a new key turns the old one off and keeps the private-task choice", async () => {
    const home = await newHome();
    const first = await createWidgetKey(db, adult(home, "amal"), NOW);
    await setWidgetPrivate(db, home.amal.id, true);
    const second = await createWidgetKey(db, adult(home, "amal"), NOW + 1000);
    expect(await widgetKeyOwner(db, first, NOW)).toBeNull();
    expect(await widgetKeyOwner(db, second, NOW)).toMatchObject({ userId: home.amal.id, includePrivate: true });
    const { res, json } = await fetchFeed(first);
    expect(res.status).toBe(401);
    expect(json).toEqual({ error: "revoked" });
  });

  it("turned off, a key stops working at once", async () => {
    const home = await newHome();
    const key = await createWidgetKey(db, adult(home, "amal"), NOW);
    expect((await fetchFeed(key)).res.status).toBe(200);
    await revokeWidgetKey(db, home.amal.id, NOW);
    expect((await fetchFeed(key)).res.status).toBe(401);
    expect((await widgetKeyStatus(db, home.amal.id)).key).toBeNull();
  });

  it("records when it was last used, at most every ten minutes", async () => {
    const home = await newHome();
    const key = await createWidgetKey(db, adult(home, "amal"), NOW);
    await widgetKeyOwner(db, key, NOW);
    await widgetKeyOwner(db, key, NOW + 60_000);
    expect((await widgetKeyStatus(db, home.amal.id)).key?.lastUsedAt).toBe(new Date(NOW).toISOString());
    await widgetKeyOwner(db, key, NOW + 11 * 60_000);
    expect((await widgetKeyStatus(db, home.amal.id)).key?.lastUsedAt).toBe(new Date(NOW + 11 * 60_000).toISOString());
  });

  it("refuses no key, a malformed key, and a sign-in session token", async () => {
    const home = await newHome();
    expect((await fetchFeed(null)).json).toEqual({ error: "no_key" });
    expect((await fetchFeed("not-a-key")).res.status).toBe(401);
    // A session whose token even looks like a widget key is still not a widget key.
    const fake = `hosw_${"a".repeat(43)}`;
    await db.insert(session).values({ userId: home.amal.id, tokenHash: hashToken(fake), expiresAt: new Date(NOW + 86_400_000) });
    expect((await fetchFeed(fake)).res.status).toBe(401);
  });

  it("are read only by the feed: no other code looks a key up, and the feed takes no session", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = path.join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(f)) files.push(p.split(path.sep).join("/"));
      }
    };
    walk("src");
    const users = files.filter((f) => /\bwidgetKeyOwner\b/.test(readFileSync(f, "utf8")));
    expect(users.sort()).toEqual(["src/server/widget/keys.ts", "src/server/widget/serve.ts"]);
    const servers = files.filter((f) => /\bserveWidgetFeed\b/.test(readFileSync(f, "utf8")));
    expect(servers.sort()).toEqual(["src/app/api/widget/feed/route.ts", "src/server/widget/serve.ts"]);
    const route = readFileSync("src/app/api/widget/feed/route.ts", "utf8");
    expect(route).not.toMatch(/viewerFor|cookies|export async function (POST|PUT|PATCH|DELETE)/);
    // The key travels in the Authorization header only, never the address.
    expect(route).not.toMatch(/searchParams/);
  });
});

describe("what the feed contains", () => {
  it("events from calendars shown in the app, the other adult's too, Busy ones without details", async () => {
    const home = await busyHome();
    const feed = await feedOf(await createWidgetKey(db, adult(home, "amal"), NOW));
    const [today, tomorrow] = feed.days;
    expect(today).toMatchObject({ label: "Today", date: "2026-12-21" });
    // Today's: only what is still to come at 5 pm.
    expect(today.events.map((e) => e.title)).toEqual(["Amal dentist"]);
    expect(today.events[0]).toMatchObject({ time: "6:00 to 7:00 pm", who: { badge: "A", colour: WIDGET_PEOPLE_COLOURS.members[0] } });
    expect(tomorrow.events.map((e) => e.title)).toEqual(["Busy", "Bilal swimming"]);
    expect(tomorrow.events[1].who).toEqual({ badge: "B", colour: WIDGET_PEOPLE_COLOURS.members[1] });
    const text = JSON.stringify(feed);
    expect(text).not.toContain("Hidden calendar thing");
    expect(text).not.toContain("Bilal private appointment");
    expect(text).not.toContain("Amal morning meeting");
  });

  it("never the other adult's private tasks, and the adult's own only when the switch is on", async () => {
    const home = await busyHome();
    const key = await createWidgetKey(db, adult(home, "amal"), NOW);
    let feed = await feedOf(key);
    expect(feed.tasks.today.map((t) => t.title)).toEqual(["Shared plumber call", "Amal renews rego"]);
    expect(feed.tasks.includesPrivate).toBe(false);
    expect(JSON.stringify(feed)).not.toMatch(/secret gift|hidden surprise/i);

    await setWidgetPrivate(db, home.amal.id, true);
    feed = await feedOf(key);
    expect(feed.tasks.today.map((t) => t.title)).toEqual(["Shared plumber call", "Amal renews rego", "Amal secret gift"]);
    expect(feed.tasks.today[2].private).toBe(true);
    expect(JSON.stringify(feed)).not.toMatch(/hidden surprise/i);

    // Bilal's feed, with his own switch on: his private task, never Amal's.
    await createWidgetKey(db, adult(home, "bilal"), NOW);
    await setWidgetPrivate(db, home.bilal.id, true);
    const bilalKey = await createWidgetKey(db, adult(home, "bilal"), NOW + 1);
    const his = await feedOf(bilalKey);
    expect(his.tasks.today.map((t) => t.title)).toEqual(["Shared plumber call", "Bilal shared chore", "Bilal hidden surprise"]);
    expect(JSON.stringify(his)).not.toMatch(/secret gift|Amal renews rego/i);
  });

  it("tasks are the adult's and shared ones due today, soonest first, with overdue counted", async () => {
    const home = await busyHome();
    const feed = await feedOf(await createWidgetKey(db, adult(home, "amal"), NOW));
    expect(feed.tasks.today[0]).toMatchObject({ due: "6:30 pm", overdue: false, who: { badge: "Us" } });
    expect(feed.tasks.overdue).toBe(1);
    expect(JSON.stringify(feed)).not.toMatch(/Amal next week|Bilal shared chore/);
  });

  it("groceries, prayers, bins, the person, and when to ask again", async () => {
    const home = await busyHome();
    const feed = await feedOf(await createWidgetKey(db, adult(home, "amal"), NOW));
    expect(feed).toMatchObject({ v: 1, app: APP, generatedAt: NOW, person: { name: "Amal", badge: "A" } });
    expect(feed.groceries).toEqual({ count: 4, first: ["Milk", "Eggs", "Bread"] });
    expect(feed.prayers?.map((p) => p.key)).toEqual(["asr", "maghrib", "isha", "fajr"]);
    expect(feed.prayers?.every((p) => p.at > NOW)).toBe(true);
    expect(feed.prayers?.[0].time).toMatch(/^\d{1,2}:\d{2} pm$/);
    expect(feed.bins).toEqual({ when: "tonight", text: "Rubbish out tonight" });
    expect(feed.refreshAfter).toBeGreaterThanOrEqual(NOW + 5 * 60_000);
    expect(feed.refreshAfter).toBeLessThanOrEqual(NOW + 30 * 60_000);
  });

  it("no prayers before a home location is set, and no bins outside bin time", async () => {
    const home = await newHome();
    const feed = await feedOf(await createWidgetKey(db, adult(home, "amal"), NOW));
    expect(feed.prayers).toBeNull();
    expect(feed.bins).toBeNull();
    expect(feed.days.map((d) => d.events.length)).toEqual([0, 0]);
  });

  it("one household's key never reaches another household", async () => {
    const mine = await busyHome();
    const theirs = await newHome();
    const feed = await feedOf(await createWidgetKey(db, adult(theirs, "amal"), NOW));
    const text = JSON.stringify(feed);
    for (const title of ["Milk", "Shared plumber call", "Amal dentist", "Bilal swimming"]) expect(text).not.toContain(title);
    expect(mine.householdId).not.toBe(theirs.householdId);
  });

  it("people colours match the app's tokens", () => {
    const css = readFileSync("src/theme/tokens.css", "utf8");
    const token = (name: string) => new RegExp(`--colour-${name}:\\s*(#[0-9a-f]{6})`, "i").exec(css)?.[1]?.toLowerCase();
    expect(WIDGET_PEOPLE_COLOURS.members[0].light).toBe(token("member-1"));
    expect(WIDGET_PEOPLE_COLOURS.members[1].light).toBe(token("member-2"));
    expect(WIDGET_PEOPLE_COLOURS.ours.light).toBe(token("ours"));
  });
});

describe("rate limits", () => {
  it(`allow ${LIMITS.widgetPerKey.max} reads an hour per key, then 429 with Retry-After`, async () => {
    const home = await newHome();
    const key = await createWidgetKey(db, adult(home, "amal"), NOW);
    await db.execute(sql`delete from rate_limit`);
    for (let i = 0; i < LIMITS.widgetPerKey.max; i++) expect((await fetchFeed(key)).res.status).toBe(200);
    const { res, json } = await fetchFeed(key);
    expect(res.status).toBe(429);
    expect(json).toEqual({ error: "rate_limited" });
    expect(res.headers.get("retry-after")).toBe("3600");
    // A new hour starts afresh.
    expect((await fetchFeed(key, { now: NOW + 61 * 60_000 })).res.status).toBe(200);
  });

  it(`allow ${LIMITS.widgetBadKeyPerIp.max} bad keys an hour from one address`, async () => {
    const from = "192.0.2.7";
    for (let i = 0; i < LIMITS.widgetBadKeyPerIp.max; i++) {
      expect((await fetchFeed(`hosw_${randomUUID().replace(/-/g, "")}${"x".repeat(11)}`, { ip: from })).res.status).toBe(401);
    }
    const { res } = await fetchFeed(`hosw_${"y".repeat(43)}`, { ip: from });
    expect(res.status).toBe(429);
    // Another address is unaffected.
    expect((await fetchFeed(`hosw_${"z".repeat(43)}`, { ip: "192.0.2.8" })).res.status).toBe(401);
  });
});

describe("caching", () => {
  it("serves the same feed for a minute while nothing changes, and a fresh one after a change", async () => {
    const home = await busyHome();
    const owner = (await widgetKeyOwner(db, await createWidgetKey(db, adult(home, "amal"), NOW), NOW))!;
    const build = vi.fn(() => buildWidgetFeed(db, owner, APP, NOW));
    const first = await cachedFeed(db, owner, build, NOW);
    const second = await cachedFeed(db, owner, build, NOW + 30_000);
    expect(build).toHaveBeenCalledTimes(1);
    expect(second).toMatchObject({ cached: true, etag: first.etag });

    await push(home, home.amal.id, { type: "grocery.add", itemId: randomUUID(), name: "Butter", quantity: null });
    const third = await cachedFeed(db, owner, build, NOW + 31_000);
    expect(third.cached).toBe(false);
    expect(JSON.parse(third.body).groceries.count).toBe(5);

    expect((await cachedFeed(db, owner, build, NOW + 31_000 + FEED_TTL_MS)).cached).toBe(false);
    expect(build).toHaveBeenCalledTimes(3);
  });

  it("answers 304 to a matching ETag, and is never kept by shared caches", async () => {
    const home = await newHome();
    const key = await createWidgetKey(db, adult(home, "amal"), NOW);
    const { res } = await fetchFeed(key);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const etag = res.headers.get("etag")!;
    expect(etag).toMatch(/^".+"$/);
    const again = await fetchFeed(key, { ifNoneMatch: etag });
    expect(again.res.status).toBe(304);
    expect(again.text).toBe("");
  });

  it("logs nothing while serving", async () => {
    const home = await busyHome();
    const key = await createWidgetKey(db, adult(home, "amal"), NOW);
    const spies = (["log", "info", "warn", "error"] as const).map((k) => vi.spyOn(console, k));
    await fetchFeed(key);
    await fetchFeed("hosw_" + "q".repeat(43));
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
