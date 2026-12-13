import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { sql } from "drizzle-orm";
import { SyncEngine } from "@/client/sync/engine";
import { memoryStore } from "@/client/sync/storage";
import { inTaskView, todaysTasks } from "@/client/lists";
import type { Mutation, MutationInput } from "@/shared/sync/mutations";
import type { PullResult } from "@/shared/sync/types";
import type { Db } from "@/server/db/client";
import { describeError } from "@/server/log";
import { pullChanges } from "@/server/sync/pull";
import { pushMutations, SYNC_CHANNEL } from "@/server/sync/push";
import { type Audience, hearsChange, SHARED } from "@/server/sync/visibility";
import { freshDb, seedHousehold } from "./setup/db";

/**
 * Private tasks: seen only by their creator. These tests read what the other
 * adult ("Bilal") and the kitchen screen (SHARED) actually receive from the
 * real pull, push and change notifications.
 */

let db: Db;
let url: string;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, url, close } = await freshDb());
});
afterAll(() => close());

type Home = Awaited<ReturnType<typeof seedHousehold>>;
let tag = 0;
const newHome = () => seedHousehold(db, `p${++tag}`);

const person = (userId: string): Audience => ({ kind: "person", userId });

let clock = Date.now();
const m = (input: MutationInput): Mutation => ({ ...input, mid: randomUUID(), at: ++clock }) as Mutation;

const push = (home: Home, actor: string | null, ...inputs: MutationInput[]) =>
  pushMutations(db, home.householdId, actor, inputs.map(m));

async function addPrivate(home: Home, title: string) {
  const taskId = randomUUID();
  await push(home, home.amal.id, { type: "task.add", taskId, title, owner: home.amal.id, private: true });
  return taskId;
}

/** Nothing about this task (id or title) appears anywhere in what was received. */
function expectNoTrace(result: PullResult, taskId: string, title: string) {
  const text = JSON.stringify(result);
  expect(text).not.toContain(taskId);
  expect(text).not.toContain(title);
}

describe("who receives a private task", () => {
  it("only its creator, in full and incremental pulls", async () => {
    const home = await newHome();
    const before = (await pullChanges(db, home.householdId, 0, SHARED)).version;
    const taskId = await addPrivate(home, "Secret gift for Bilal");

    for (const since of [0, before]) {
      const mine = await pullChanges(db, home.householdId, since, person(home.amal.id));
      expect(mine.tasks.find((t) => t.id === taskId)).toMatchObject({ private: true, owner: home.amal.id });
      expectNoTrace(await pullChanges(db, home.householdId, since, person(home.bilal.id)), taskId, "Secret gift");
      expectNoTrace(await pullChanges(db, home.householdId, since, SHARED), taskId, "Secret gift");
    }
  });

  it("its edits, completion and deletion marker never reach the other adult or the dashboard", async () => {
    const home = await newHome();
    const taskId = await addPrivate(home, "Book the surprise");
    const seen = (await pullChanges(db, home.householdId, 0, SHARED)).version;

    await push(home, home.amal.id, { type: "task.update", taskId, patch: { title: "Book the surprise dinner", note: "Tuesday" } });
    await push(home, home.amal.id, { type: "task.complete", taskId, dueOn: null });
    await push(home, home.amal.id, { type: "task.delete", taskId });

    const mine = await pullChanges(db, home.householdId, seen, person(home.amal.id));
    expect(mine.tasks.find((t) => t.id === taskId)?.deletedAt).not.toBeNull();

    for (const audience of [person(home.bilal.id), SHARED]) {
      const delta = await pullChanges(db, home.householdId, seen, audience);
      expectNoTrace(delta, taskId, "surprise");
      expect(delta.removedTaskIds).toEqual([]);
    }
  });

  it("a task that was always private is never in the removal list, even once deleted", async () => {
    const home = await newHome();
    const taskId = await addPrivate(home, "Quiet errand");
    await push(home, home.amal.id, { type: "task.update", taskId, patch: { private: false } });
    // Shared again, then private again: the others saw it, so they are told to remove it.
    await push(home, home.amal.id, { type: "task.update", taskId, patch: { private: true } });
    const other = await addPrivate(home, "Never shared");
    await push(home, home.amal.id, { type: "task.delete", taskId: other });
    const delta = await pullChanges(db, home.householdId, 1, person(home.bilal.id));
    expect(delta.removedTaskIds).toEqual([taskId]);
    expectNoTrace(delta, other, "Never shared");
  });
});

describe("switching between shared and private", () => {
  it("making a shared task private removes it from the other adult's devices and the dashboard", async () => {
    const home = await newHome();
    const taskId = randomUUID();
    await push(home, home.amal.id, { type: "task.add", taskId, title: "Fix the gate", owner: "both" });
    const seen = (await pullChanges(db, home.householdId, 0, person(home.bilal.id))).version;
    expect((await pullChanges(db, home.householdId, 0, SHARED)).tasks.map((t) => t.id)).toContain(taskId);

    await push(home, home.amal.id, { type: "task.update", taskId, patch: { private: true, title: "Fix the gate before Friday" } });

    for (const audience of [person(home.bilal.id), SHARED]) {
      const delta = await pullChanges(db, home.householdId, seen, audience);
      expect(delta.tasks).toEqual([]);
      expect(delta.removedTaskIds).toEqual([taskId]);
      expect(JSON.stringify(delta)).not.toContain("before Friday");
      // Told once: a later pull does not repeat it.
      expect((await pullChanges(db, home.householdId, delta.version, audience)).removedTaskIds).toEqual([]);
    }
    const mine = await pullChanges(db, home.householdId, seen, person(home.amal.id));
    expect(mine.tasks[0]).toMatchObject({ id: taskId, private: true, owner: home.amal.id });
    expect(mine.removedTaskIds).toEqual([]);
  });

  it("making a private task shared sends the whole task to the others", async () => {
    const home = await newHome();
    const taskId = await addPrivate(home, "Plan the weekend");
    const seen = (await pullChanges(db, home.householdId, 0, SHARED)).version;
    await push(home, home.amal.id, { type: "task.update", taskId, patch: { private: false } });
    for (const audience of [person(home.bilal.id), SHARED]) {
      const delta = await pullChanges(db, home.householdId, seen, audience);
      expect(delta.tasks).toEqual([expect.objectContaining({ id: taskId, title: "Plan the weekend", private: false })]);
    }
  });
});

describe("what the server accepts", () => {
  it("ignores every change the other adult or the dashboard sends to a private task", async () => {
    const home = await newHome();
    const taskId = await addPrivate(home, "Mine alone");
    for (const actor of [home.bilal.id, null]) {
      await push(
        home,
        actor,
        { type: "task.update", taskId, patch: { title: "Changed", owner: "both", private: false } },
        { type: "task.complete", taskId, dueOn: null },
        { type: "task.delete", taskId },
      );
    }
    const [row] = (await pullChanges(db, home.householdId, 0, person(home.amal.id))).tasks.filter((t) => t.id === taskId);
    expect(row).toMatchObject({ title: "Mine alone", private: true, owner: home.amal.id, done: false, deletedAt: null });
  });

  it("only the creator can make a task private", async () => {
    const home = await newHome();
    const taskId = randomUUID();
    await push(home, home.amal.id, { type: "task.add", taskId, title: "Shared job", owner: home.bilal.id });
    await push(home, home.bilal.id, { type: "task.update", taskId, patch: { private: true } });
    const full = await pullChanges(db, home.householdId, 0, SHARED);
    expect(full.tasks.find((t) => t.id === taskId)).toMatchObject({ private: false, owner: home.bilal.id });
  });

  it("a private task always belongs to its creator: never the other adult, never Ours", async () => {
    const home = await newHome();
    const a = randomUUID();
    await push(home, home.amal.id, { type: "task.add", taskId: a, title: "Added for Bilal", owner: home.bilal.id, private: true });
    const b = await addPrivate(home, "Kept mine");
    await push(home, home.amal.id, { type: "task.update", taskId: b, patch: { owner: "both" } });
    await push(home, home.amal.id, { type: "task.update", taskId: b, patch: { owner: home.bilal.id } });
    // Making a shared "Ours" task private makes it the creator's.
    const c = randomUUID();
    await push(home, home.amal.id, { type: "task.add", taskId: c, title: "Was ours", owner: "both" });
    await push(home, home.amal.id, { type: "task.update", taskId: c, patch: { private: true } });

    const tasks = (await pullChanges(db, home.householdId, 0, person(home.amal.id))).tasks;
    for (const id of [a, b, c]) expect(tasks.find((t) => t.id === id)?.owner).toBe(home.amal.id);
  });

  it("the dashboard cannot create a private task", async () => {
    const home = await newHome();
    const taskId = randomUUID();
    await push(home, null, { type: "task.add", taskId, title: "From the kitchen", owner: "both", private: true });
    const all = await pullChanges(db, home.householdId, 0, person(home.amal.id));
    expect(all.tasks.find((t) => t.id === taskId)).toBeUndefined();
  });

  it("the database refuses a private task owned by anyone but its creator", async () => {
    const home = await newHome();
    const insert = (owner: string, createdBy: string | null) =>
      db.execute(sql`insert into task (id, household_id, title, owner, private, created_by, created_at, updated_at, version)
        values (${randomUUID()}, ${home.householdId}, 'Constraint check', ${owner}, true, ${createdBy}, now(), now(), 1)`);
    await expect(insert("both", home.amal.id)).rejects.toThrow();
    await expect(insert(home.bilal.id, home.amal.id)).rejects.toThrow();
    await expect(insert(home.amal.id, null)).rejects.toThrow();
    await expect(insert(home.amal.id, home.amal.id)).resolves.toBeTruthy();
  });
});

describe("the live change signal", () => {
  async function notificationsDuring(run: () => Promise<unknown>) {
    const listener = new Client({ connectionString: url });
    await listener.connect();
    await listener.query(`LISTEN ${SYNC_CHANNEL}`);
    const got: { onlyUser: string | null }[] = [];
    listener.on("notification", (msg) => got.push(JSON.parse(msg.payload!)));
    await run();
    await new Promise((r) => setTimeout(r, 200));
    await listener.end();
    return got;
  }

  it("a change to private tasks only is announced to their creator alone", async () => {
    const home = await newHome();
    let taskId = "";
    const got = await notificationsDuring(async () => {
      taskId = await addPrivate(home, "Hidden");
      await push(home, home.amal.id, { type: "task.update", taskId, patch: { note: "still hidden" } });
      await push(home, home.amal.id, { type: "task.delete", taskId });
    });
    expect(got).toHaveLength(3);
    for (const n of got) {
      expect(n.onlyUser).toBe(home.amal.id);
      expect(hearsChange(person(home.amal.id), n.onlyUser)).toBe(true);
      expect(hearsChange(person(home.bilal.id), n.onlyUser)).toBe(false);
      expect(hearsChange(SHARED, n.onlyUser)).toBe(false);
    }
    expect(JSON.stringify(got)).not.toContain(taskId);
  });

  it("everyone hears shared changes and a task going private", async () => {
    const home = await newHome();
    const taskId = randomUUID();
    const got = await notificationsDuring(async () => {
      await push(home, home.amal.id, { type: "task.add", taskId, title: "Out loud", owner: "both" });
      await push(home, home.amal.id, { type: "task.update", taskId, patch: { private: true } });
      await push(home, home.amal.id, { type: "grocery.add", itemId: randomUUID(), name: "Milk" });
    });
    expect(got.map((n) => n.onlyUser ?? null)).toEqual([null, null, null]);
    for (const n of got) expect(hearsChange(person(home.bilal.id), n.onlyUser)).toBe(true);
  });
});

describe("on the other adult's phone", () => {
  function phone(home: Home, userId: string, online: { value: boolean }) {
    const http = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!online.value) throw new TypeError("Failed to fetch");
      const u = new URL(String(input), "http://x");
      if (u.pathname === "/api/me") {
        return Response.json({ kind: "user", userId, householdId: home.householdId, name: "x", members: [] });
      }
      if (u.pathname === "/api/sync" && init?.method === "POST") {
        const { mutations } = JSON.parse(init.body as string);
        return Response.json(await pushMutations(db, home.householdId, userId, mutations));
      }
      return Response.json(await pullChanges(db, home.householdId, Number(u.searchParams.get("since")), person(userId)));
    }) as typeof fetch;
    return new SyncEngine(memoryStore(), http);
  }

  it("a task made private disappears, and an offline edit to it is dropped", async () => {
    const home = await newHome();
    const netA = { value: true };
    const netB = { value: true };
    const a = phone(home, home.amal.id, netA);
    const b = phone(home, home.bilal.id, netB);
    await Promise.all([a.start(), b.start()]);

    const taskId = randomUUID();
    a.mutate({ type: "task.add", taskId, title: "Call the plumber", owner: "both" });
    await waitFor(() => a.status.unsent === 0);
    await b.pull();
    expect(b.view.tasks[taskId]).toBeDefined();

    // Bilal edits it offline while Amal makes it private.
    netB.value = false;
    b.mutate({ type: "task.update", taskId, patch: { note: "Bilal's note" } });
    a.mutate({ type: "task.update", taskId, patch: { private: true } });
    await waitFor(() => a.status.unsent === 0);

    netB.value = true;
    b.setOnline(true);
    await waitFor(() => b.status.unsent === 0);
    await b.pull();
    expect(b.view.tasks[taskId]).toBeUndefined();

    await a.pull();
    expect(a.view.tasks[taskId]).toMatchObject({ private: true, note: null });

    // Shared again: it comes back to Bilal's phone.
    a.mutate({ type: "task.update", taskId, patch: { private: false } });
    await waitFor(() => a.status.unsent === 0);
    await b.pull();
    expect(b.view.tasks[taskId]).toMatchObject({ title: "Call the plumber", private: false });
  });
});

describe("on screen", () => {
  const viewer = (userId: string) => ({
    kind: "user" as const,
    userId,
    householdId: "h",
    name: "x",
    members: [],
  });
  const base = {
    title: "T",
    note: null,
    dueOn: null,
    recurrence: null,
    recurrenceAnchor: null,
    done: false,
    doneAt: null,
    lastCompletedAt: null,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    clock: {},
  };

  it("a private task is under Mine and All for its owner, never Yours or Ours, and never on the dashboard", () => {
    const t = { ...base, id: "p", owner: "me", createdBy: "me", private: true };
    expect(inTaskView(t, viewer("me"), "mine")).toBe(true);
    expect(inTaskView(t, viewer("me"), "all")).toBe(true);
    expect(inTaskView(t, viewer("me"), "yours")).toBe(false);
    expect(inTaskView(t, viewer("me"), "ours")).toBe(false);
    // Should one ever arrive on another device, it is still not shown.
    for (const v of ["all", "mine", "yours", "ours"] as const) expect(inTaskView(t, viewer("other"), v)).toBe(false);
    const state = { groceries: {}, suggestions: {}, settings: { values: {}, clock: {} }, tasks: { p: t, s: { ...t, id: "s", private: false } } };
    expect(todaysTasks(state, Date.now()).map((x) => x.id)).toEqual(["s"]);
  });
});

describe("server logs", () => {
  it("a database error is logged without the task's title or note", async () => {
    const home = await newHome();
    const err = await db
      .execute(sql`insert into task (id, household_id, title, note, owner, private, created_by, created_at, updated_at, version)
        values (${randomUUID()}, ${home.householdId}, 'Very private title', 'private note', 'both', true, ${home.amal.id}, now(), now(), 1)`)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const logged = describeError(err);
    expect(logged).not.toContain("Very private title");
    expect(logged).not.toContain("private note");
    // The check-constraint code survives, so the log is still useful.
    expect(logged).toContain("23514");
  });
});

async function waitFor(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
}
