import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { SyncEngine } from "@/client/sync/engine";
import { memoryStore } from "@/client/sync/storage";
import type { Mutation } from "@/shared/sync/mutations";
import type { Db } from "@/server/db/client";
import { pullChanges } from "@/server/sync/pull";
import { pushMutations, SYNC_CHANNEL } from "@/server/sync/push";
import { SHARED } from "@/server/sync/visibility";
import { freshDb, seedHousehold } from "./setup/db";

let db: Db;
let url: string;
let close: () => Promise<void>;
let home: Awaited<ReturnType<typeof seedHousehold>>;
let other: Awaited<ReturnType<typeof seedHousehold>>;

beforeAll(async () => {
  ({ db, url, close } = await freshDb());
  home = await seedHousehold(db, "home");
  other = await seedHousehold(db, "other");
});
afterAll(() => close());

const addItem = (name: string, at = Date.now()): Extract<Mutation, { type: "grocery.add" }> => ({
  type: "grocery.add",
  mid: randomUUID(),
  at,
  itemId: randomUUID(),
  name,
});

describe("versions never become visible out of order", () => {
  it("a device pulling 'after version N' never misses a change, even when writes overlap", async () => {
    // Writer A takes a version and then stalls before committing. Writer B starts
    // while A is open. Meanwhile a device keeps pulling. If B could commit a
    // higher version first, the device would record B's version and skip A's row.
    let releaseA!: () => void;
    const aStalled = new Promise<void>((resolve) => (releaseA = resolve));
    let aHasVersion!: () => void;
    const aStarted = new Promise<void>((resolve) => (aHasVersion = resolve));

    const a = addItem("from A");
    const b = addItem("from B");
    const pushA = pushMutations(db, home.householdId, home.amal.id, [a], {
      beforeCommit: async () => {
        aHasVersion();
        await aStalled;
      },
    });
    await aStarted;
    const pushB = pushMutations(db, home.householdId, home.bilal.id, [b]);

    // B must wait behind A: give it time to (wrongly) commit if it could.
    await new Promise((r) => setTimeout(r, 300));
    const during = await pullChanges(db, home.householdId, 0, SHARED);
    expect(during.groceries.map((g) => g.name)).not.toContain("from B");

    let seen = during.version;
    const names = new Set(during.groceries.map((g) => g.name));
    releaseA();
    const [ra, rb] = await Promise.all([pushA, pushB]);
    expect(rb.version).toBe(ra.version + 1);

    const after = await pullChanges(db, home.householdId, seen, SHARED);
    after.groceries.forEach((g) => names.add(g.name));
    seen = after.version;
    expect(names).toContain("from A");
    expect(names).toContain("from B");
    expect(seen).toBe(rb.version);
  });

  it("many concurrent writers: incremental pulls see exactly what a full pull sees", async () => {
    const pulled = new Map<string, string>();
    let since = (await pullChanges(db, home.householdId, 0, SHARED)).version;
    let writing = true;
    const poller = (async () => {
      while (writing) {
        const r = await pullChanges(db, home.householdId, since, SHARED);
        r.groceries.forEach((g) => pulled.set(g.id, g.name));
        since = r.version;
      }
    })();
    await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        pushMutations(db, home.householdId, home.amal.id, [addItem(`concurrent ${i}`)]),
      ),
    );
    writing = false;
    await poller;
    const last = await pullChanges(db, home.householdId, since, SHARED);
    last.groceries.forEach((g) => pulled.set(g.id, g.name));

    const full = await pullChanges(db, home.householdId, 0, SHARED);
    const concurrent = full.groceries.filter((g) => g.name.startsWith("concurrent"));
    expect(concurrent).toHaveLength(40);
    for (const g of concurrent) expect(pulled.get(g.id)).toBe(g.name);
  });
});

describe("push and pull", () => {
  it("a resent batch is applied once", async () => {
    const m = addItem("Bread");
    const first = await pushMutations(db, home.householdId, home.amal.id, [m]);
    const again = await pushMutations(db, home.householdId, home.amal.id, [m]);
    expect(first.applied).toBe(1);
    expect(again.applied).toBe(0);
    const full = await pullChanges(db, home.householdId, 0, SHARED);
    expect(full.groceries.filter((g) => g.name === "Bread")).toHaveLength(1);
  });

  it("deletes travel as tombstones in a delta and are left out of a full pull", async () => {
    const m = addItem("Old item");
    await pushMutations(db, home.householdId, home.amal.id, [m]);
    const before = (await pullChanges(db, home.householdId, 0, SHARED)).version;
    await pushMutations(db, home.householdId, home.amal.id, [
      { type: "grocery.delete", mid: randomUUID(), at: Date.now(), itemId: m.itemId },
    ]);
    const delta = await pullChanges(db, home.householdId, before, SHARED);
    expect(delta.groceries.find((g) => g.id === m.itemId)?.deletedAt).not.toBeNull();
    const full = await pullChanges(db, home.householdId, 0, SHARED);
    expect(full.groceries.find((g) => g.id === m.itemId)).toBeUndefined();
  });

  it("remembers added names for suggestions", async () => {
    await pushMutations(db, home.householdId, home.amal.id, [addItem("Hummus"), addItem("hummus")]);
    const { history } = await pullChanges(db, home.householdId, 0, SHARED);
    expect(history.find((h) => h.nameKey === "hummus")?.useCount).toBe(2);
  });

  it("one household cannot change or see another's rows", async () => {
    const theirs = addItem("Their milk");
    await pushMutations(db, other.householdId, other.amal.id, [theirs]);
    // Our household tries to rename and delete their item by id, and to add over it.
    await pushMutations(db, home.householdId, home.amal.id, [
      { type: "grocery.update", mid: randomUUID(), at: Date.now(), itemId: theirs.itemId, patch: { name: "Hacked" } },
      { type: "grocery.delete", mid: randomUUID(), at: Date.now(), itemId: theirs.itemId },
      { ...addItem("Overwrite"), itemId: theirs.itemId },
    ]);
    const them = await pullChanges(db, other.householdId, 0, SHARED);
    expect(them.groceries.find((g) => g.id === theirs.itemId)).toMatchObject({ name: "Their milk", deletedAt: null });
    const us = await pullChanges(db, home.householdId, 0, SHARED);
    expect(us.groceries.find((g) => g.id === theirs.itemId)).toBeUndefined();
  });

  it("rejects a task owner from outside the household", async () => {
    const taskId = randomUUID();
    await pushMutations(db, home.householdId, home.amal.id, [
      { type: "task.add", mid: randomUUID(), at: Date.now(), taskId, title: "Sneaky", owner: other.amal.id },
    ]);
    const full = await pullChanges(db, home.householdId, 0, SHARED);
    expect(full.tasks.find((t) => t.id === taskId)).toBeUndefined();
  });

  it("a device clock far in the future cannot win every edit", async () => {
    const m = addItem("Cheese");
    await pushMutations(db, home.householdId, home.amal.id, [m]);
    const now = Date.now();
    await pushMutations(db, home.householdId, home.bilal.id, [
      { type: "grocery.update", mid: randomUUID(), at: now + 365 * 86_400_000, itemId: m.itemId, patch: { note: "future" } },
    ], { now });
    await pushMutations(db, home.householdId, home.amal.id, [
      { type: "grocery.update", mid: randomUUID(), at: now + 120_000, itemId: m.itemId, patch: { note: "later" } },
    ], { now: now + 120_000 });
    const full = await pullChanges(db, home.householdId, 0, SHARED);
    expect(full.groceries.find((g) => g.id === m.itemId)?.note).toBe("later");
  });

  it("notifies listeners only after the change is committed", async () => {
    const listener = new Client({ connectionString: url });
    await listener.connect();
    await listener.query(`LISTEN ${SYNC_CHANNEL}`);
    const got: number[] = [];
    listener.on("notification", (msg) => got.push(JSON.parse(msg.payload!).version));
    const r = await pushMutations(db, home.householdId, home.amal.id, [addItem("Notified")]);
    await new Promise((res) => setTimeout(res, 200));
    await listener.end();
    expect(got).toContain(r.version);
  });
});

/** Two phones as real sync engines talking to the real push and pull. */
function serverHttp(householdId: string, userId: string, online: { value: boolean }): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!online.value) throw new TypeError("Failed to fetch");
    const u = new URL(String(input), "http://x");
    if (u.pathname === "/api/me") {
      return Response.json({ kind: "user", userId, householdId, name: "x", members: [] });
    }
    if (u.pathname === "/api/sync" && init?.method === "POST") {
      const { mutations } = JSON.parse(init.body as string);
      return Response.json(await pushMutations(db, householdId, userId, mutations));
    }
    return Response.json(
      await pullChanges(db, householdId, Number(u.searchParams.get("since")), { kind: "person", userId }),
    );
  }) as typeof fetch;
}

function phone(householdId: string, userId: string, online: { value: boolean }) {
  return new SyncEngine(memoryStore(), serverHttp(householdId, userId, online));
}

describe("two phones on one list", () => {
  it("edits made at the same time, and offline, never lose an item", async () => {
    const fam = await seedHousehold(db, "phones");
    const netA = { value: true };
    const netB = { value: true };
    const a = phone(fam.householdId, fam.amal.id, netA);
    const b = phone(fam.householdId, fam.bilal.id, netB);
    await Promise.all([a.start(), b.start()]);

    // Both add at once.
    a.mutate({ type: "grocery.add", itemId: randomUUID(), name: "Milk" });
    b.mutate({ type: "grocery.add", itemId: randomUUID(), name: "Eggs" });

    // Phone A goes into flight mode and keeps editing.
    netA.value = false;
    const rice = a.mutate({ type: "grocery.add", itemId: randomUUID(), name: "Rice" }) as Extract<Mutation, { type: "grocery.add" }>;
    a.mutate({ type: "grocery.add", itemId: randomUUID(), name: "Dates" });
    b.mutate({ type: "grocery.add", itemId: randomUUID(), name: "Bread" });
    a.mutate({ type: "grocery.check", itemId: rice.itemId, checked: true });

    // Offline, A still shows everything it has.
    const namesA = () => Object.values(a.view.groceries).map((g) => g.name).sort();
    expect(namesA()).toEqual(expect.arrayContaining(["Rice", "Dates"]));
    expect(a.status.unsent).toBeGreaterThan(0);

    // Back online.
    netA.value = true;
    a.setOnline(true);
    await waitFor(() => a.status.unsent === 0);
    await b.pull();
    await a.pull();

    const expected = ["Bread", "Dates", "Eggs", "Milk", "Rice"];
    expect(namesA()).toEqual(expected);
    expect(Object.values(b.view.groceries).map((g) => g.name).sort()).toEqual(expected);
    expect(Object.values(b.view.groceries).find((g) => g.name === "Rice")?.checked).toBe(true);
  });

  it("queued changes survive the app being closed", async () => {
    const fam = await seedHousehold(db, "restart");
    const net = { value: false };
    const store = memoryStore();
    const http = (async () => {
      throw new TypeError("offline");
    }) as typeof fetch;
    const first = new SyncEngine(store, http);
    await first.start();
    first.mutate({ type: "grocery.add", itemId: randomUUID(), name: "Saffron" });
    await first.saved();

    const reopened = new SyncEngine(store, serverHttp(fam.householdId, fam.amal.id, net));
    net.value = true;
    await reopened.start();
    await waitFor(() => reopened.status.unsent === 0);
    const full = await pullChanges(db, fam.householdId, 0, SHARED);
    expect(full.groceries.map((g) => g.name)).toContain("Saffron");
  });
});

async function waitFor(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
}

it("the database is real Postgres", async () => {
  const r = await db.execute(sql`select 1 as one`);
  expect(r.rows[0]).toEqual({ one: 1 });
});

describe("text in any script", () => {
  it("the database is UTF-8, so emoji and Arabic names are stored as typed", async () => {
    const enc = await db.execute<{ server_encoding: string }>(sql`show server_encoding`);
    expect(enc.rows[0].server_encoding).toBe("UTF8");
    const fam = await seedHousehold(db, "utf8");
    await pushMutations(db, fam.householdId, fam.amal.id, [
      addItem("خبز 🍞"),
      { type: "settings.update", mid: randomUUID(), at: Date.now(), patch: { "guest.mark": { kind: "emoji", text: "👨‍👩‍👧" } } },
    ]);
    const pulled = await pullChanges(db, fam.householdId, 0, SHARED);
    expect(pulled.groceries.map((g) => g.name)).toEqual(["خبز 🍞"]);
    expect(pulled.settings?.values["guest.mark"]).toEqual({ kind: "emoji", text: "👨‍👩‍👧" });
  });
});
