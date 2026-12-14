/**
 * Task due times: an optional time on the due date, kept in sync like every
 * other field, sorted by when due, overdue once the time passes, and shown in
 * the kitchen screen's Coming up (shared tasks only, never private ones).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { comingUpTasks, dueKey, dueLabel, isOverdue, sortedTasks, timeOfDayText, todaysTasks } from "@/client/lists";
import type { Db } from "@/server/db/client";
import { pullChanges } from "@/server/sync/pull";
import { pushMutations } from "@/server/sync/push";
import { SHARED } from "@/server/sync/visibility";
import { applyAll } from "@/shared/sync/apply";
import { mutationSchema, type Mutation, type MutationInput } from "@/shared/sync/mutations";
import { emptyState, type Task, type Viewer } from "@/shared/sync/types";
import { homeInstant } from "@/shared/time";
import { freshDb, seedHousehold } from "./setup/db";

const at = (iso: string) => homeInstant(iso.slice(0, 10), iso.slice(11, 16)).getTime();
const NOON_MON = at("2026-12-21T12:00");
const TASK = "33333333-3333-4333-8333-333333333333";
let n = 0;
const mid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const ctx = { actorId: null, now: 1_000 };

const task = (over: Partial<Task>): Task => ({
  id: `t${++n}`,
  title: "Task",
  note: null,
  owner: "both",
  dueOn: null,
  dueAt: null,
  recurrence: null,
  recurrenceAnchor: null,
  private: false,
  done: false,
  doneAt: null,
  lastCompletedAt: null,
  createdBy: null,
  createdAt: n,
  updatedAt: n,
  deletedAt: null,
  clock: {},
  ...over,
});

describe("the due time in sync", () => {
  const add = (over: Partial<Extract<Mutation, { type: "task.add" }>> = {}): Mutation => ({
    type: "task.add",
    mid: mid(),
    at: 10,
    taskId: TASK,
    title: "Call the plumber",
    owner: "both",
    ...over,
  });
  const update = (time: number, patch: Extract<Mutation, { type: "task.update" }>["patch"]): Mutation => ({
    type: "task.update",
    mid: mid(),
    at: time,
    taskId: TASK,
    patch,
  });

  it("is kept with a date, and dropped without one", () => {
    expect(applyAll(emptyState(), [add({ dueOn: "2026-12-21", dueAt: "15:30" })], ctx).tasks[TASK].dueAt).toBe("15:30");
    expect(applyAll(emptyState(), [add({ dueAt: "15:30" })], ctx).tasks[TASK].dueAt).toBeNull();
  });

  it("can be set, changed and cleared, last writer wins", () => {
    let s = applyAll(emptyState(), [add({ dueOn: "2026-12-21" })], ctx);
    s = applyAll(s, [update(20, { dueAt: "09:00" }), update(15, { dueAt: "18:00" })], ctx);
    expect(s.tasks[TASK].dueAt).toBe("09:00");
    s = applyAll(s, [update(30, { dueAt: null })], ctx);
    expect(s.tasks[TASK].dueAt).toBeNull();
  });

  it("goes when the date is cleared", () => {
    let s = applyAll(emptyState(), [add({ dueOn: "2026-12-21", dueAt: "15:30" })], ctx);
    s = applyAll(s, [update(20, { dueOn: null })], ctx);
    expect(s.tasks[TASK]).toMatchObject({ dueOn: null, dueAt: null });
  });

  it("stays when a recurring task moves to its next date", () => {
    let s = applyAll(emptyState(), [add({ dueOn: "2026-12-21", dueAt: "07:30", recurrence: "weekly" })], ctx);
    s = applyAll(s, [{ type: "task.complete", mid: mid(), at: NOON_MON, taskId: TASK, dueOn: "2026-12-21" }], ctx);
    expect(s.tasks[TASK]).toMatchObject({ dueOn: "2026-12-28", dueAt: "07:30" });
  });

  it("must be a real time of day", () => {
    const base = { type: "task.add", mid: mid(), at: 1, taskId: TASK, title: "x", owner: "both", dueOn: "2026-12-21" };
    expect(mutationSchema.safeParse({ ...base, dueAt: "15:30" }).success).toBe(true);
    for (const bad of ["24:00", "9:00", "15:60", "3pm", "15:30:00"]) {
      expect(mutationSchema.safeParse({ ...base, dueAt: bad }).success).toBe(false);
    }
  });

  it("is read as none on tasks saved before times existed", () => {
    const old = task({ dueOn: "2026-12-21" });
    delete (old as Partial<Task>).dueAt;
    const s = applyAll({ ...emptyState(), tasks: { [TASK]: { ...old, id: TASK } } }, [update(5, { title: "Renamed" })], ctx);
    expect(s.tasks[TASK].dueAt).toBeNull();
  });
});

describe("when a task is due", () => {
  it("reads times as people say them", () => {
    expect(timeOfDayText("00:05")).toBe("12:05 am");
    expect(timeOfDayText("09:00")).toBe("9:00 am");
    expect(timeOfDayText("12:00")).toBe("12:00 pm");
    expect(timeOfDayText("15:30")).toBe("3:30 pm");
  });

  it("is overdue once the time passes, and a dateless-time task only from the next day", () => {
    expect(isOverdue({ dueOn: "2026-12-21", dueAt: "09:00" }, NOON_MON)).toBe(true);
    expect(isOverdue({ dueOn: "2026-12-21", dueAt: "15:30" }, NOON_MON)).toBe(false);
    expect(isOverdue({ dueOn: "2026-12-21", dueAt: null }, NOON_MON)).toBe(false);
    expect(isOverdue({ dueOn: "2026-12-20", dueAt: null }, NOON_MON)).toBe(true);
    expect(isOverdue({ dueOn: null, dueAt: null }, NOON_MON)).toBe(false);
  });

  it("says the date and time", () => {
    expect(dueLabel("2026-12-21", "15:30", NOON_MON)).toEqual({ text: "Today 3:30 pm", overdue: false, today: true });
    expect(dueLabel("2026-12-21", null, NOON_MON).text).toBe("Due today");
    expect(dueLabel("2026-12-21", "09:00", NOON_MON)).toEqual({ text: "Overdue · Today 9:00 am", overdue: true, today: true });
    expect(dueLabel("2026-12-22", "12:00", NOON_MON).text).toBe("Tomorrow 12:00 pm");
    expect(dueLabel("2026-12-18", null, NOON_MON).text).toMatch(/^Overdue · Fri,? 18 Dec$/);
    expect(dueLabel("2026-12-24", "19:30", NOON_MON).text).toMatch(/^Thu,? 24 Dec 7:30 pm$/);
  });

  it("sorts by date then time, a day's untimed tasks after its timed ones, undated last", () => {
    const tasks = [
      task({ title: "undated" }),
      task({ title: "mon, no time", dueOn: "2026-12-21" }),
      task({ title: "mon 3:30", dueOn: "2026-12-21", dueAt: "15:30" }),
      task({ title: "fri", dueOn: "2026-12-18" }),
      task({ title: "mon 9:00", dueOn: "2026-12-21", dueAt: "09:00" }),
      task({ title: "tue 8:00", dueOn: "2026-12-22", dueAt: "08:00" }),
    ];
    const order = ["fri", "mon 9:00", "mon 3:30", "mon, no time", "tue 8:00", "undated"];
    expect([...tasks].sort((a, b) => dueKey(a).localeCompare(dueKey(b))).map((t) => t.title)).toEqual(order);
    const state = { ...emptyState(), tasks: Object.fromEntries(tasks.map((t) => [t.id, t])) };
    const viewer: Viewer = { kind: "device", deviceId: "d", householdId: "h", name: "Kitchen", members: [] };
    expect(sortedTasks(state, viewer, "all").map((t) => t.title)).toEqual(order);
    expect(todaysTasks(state, NOON_MON).map((t) => t.title)).toEqual(["fri", "mon 9:00", "mon 3:30", "mon, no time", "undated"]);
  });
});

describe("tasks in Coming up", () => {
  const all = [
    task({ title: "later today", dueOn: "2026-12-21", dueAt: "15:30" }),
    task({ title: "earlier today", dueOn: "2026-12-21", dueAt: "09:00" }),
    task({ title: "tomorrow", dueOn: "2026-12-22", dueAt: "12:00" }),
    task({ title: "no time", dueOn: "2026-12-22" }),
    task({ title: "private", dueOn: "2026-12-21", dueAt: "16:00", private: true, owner: "u1", createdBy: "u1" }),
    task({ title: "done", dueOn: "2026-12-21", dueAt: "17:00", done: true }),
    task({ title: "deleted", dueOn: "2026-12-21", dueAt: "17:00", deletedAt: 5 }),
    task({ title: "next month", dueOn: "2027-01-21", dueAt: "17:00" }),
  ];

  it("are shared, open, timed, in range and, today, still to come", () => {
    expect(comingUpTasks(all, "2026-12-21", "2026-12-28", NOON_MON).map((t) => t.title).sort()).toEqual(["later today", "tomorrow"]);
  });

  it("never include a private task", () => {
    for (const now of [NOON_MON - 86_400_000, NOON_MON]) {
      expect(comingUpTasks(all, "2026-12-20", "2027-12-31", now).some((t) => t.private)).toBe(false);
    }
  });
});

describe("the due time in the database", () => {
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await freshDb());
  });
  afterAll(() => close());

  it("is saved and sent to the kitchen screen", async () => {
    const home = await seedHousehold(db, "time");
    const taskId = randomUUID();
    const input: MutationInput = { type: "task.add", taskId, title: "Call the plumber", owner: "both", dueOn: "2026-12-21", dueAt: "15:30" };
    await pushMutations(db, home.householdId, home.amal.id, [{ ...input, mid: randomUUID(), at: Date.now() } as Mutation]);
    const pulled = await pullChanges(db, home.householdId, 0, SHARED);
    expect(pulled.tasks.find((t) => t.id === taskId)).toMatchObject({ dueOn: "2026-12-21", dueAt: "15:30" });
  });

  it("refuses a time with no date, or a time that isn't one", async () => {
    const home = await seedHousehold(db, "time2");
    const insert = (dueOn: string | null, dueAt: string) =>
      db.execute(sql`insert into task (id, household_id, title, owner, due_on, due_at, created_at, updated_at, version)
        values (${randomUUID()}, ${home.householdId}, 'x', 'both', ${dueOn}, ${dueAt}, now(), now(), 1)`);
    await expect(insert(null, "15:30")).rejects.toThrow();
    await expect(insert("2026-12-21", "25:00")).rejects.toThrow();
    await expect(insert("2026-12-21", "15:30")).resolves.toBeDefined();
  });
});
