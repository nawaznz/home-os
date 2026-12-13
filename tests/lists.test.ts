import { describe, expect, it } from "vitest";
import {
  JUST_ADDED_MS,
  inTaskView,
  justAddedByOthers,
  openTaskCounts,
  taskSections,
} from "@/client/lists";
import { otherPerson, people } from "@/client/people";
import { homeInstant } from "@/shared/time";
import { emptyState, type Grocery, type SyncState, type Task, type Viewer } from "@/shared/sync/types";

const ME = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER = "aaaaaaaa-0000-4000-8000-000000000002";
const viewer: Viewer = {
  kind: "user",
  userId: ME,
  householdId: "h",
  name: "First",
  members: [
    { id: ME, name: "First", colour: null },
    { id: OTHER, name: "Second", colour: null },
  ],
};

let n = 0;
const task = (over: Partial<Task>): Task => ({
  id: `t${++n}`,
  title: "Task",
  note: null,
  owner: "both",
  dueOn: null,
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

const grocery = (over: Partial<Grocery>): Grocery => ({
  id: `g${++n}`,
  name: "Milk",
  quantity: null,
  note: null,
  category: null,
  checked: false,
  checkedAt: null,
  addedBy: null,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  clock: {},
  ...over,
});

const withTasks = (tasks: Task[]): SyncState => ({ ...emptyState(), tasks: Object.fromEntries(tasks.map((t) => [t.id, t])) });

describe("task filters", () => {
  const mine = task({ owner: ME });
  const theirs = task({ owner: OTHER });
  const ours = task({ owner: "both" });

  it("Mine, Yours and Ours each hold only their own tasks; All holds every task", () => {
    expect([mine, theirs, ours].filter((t) => inTaskView(t, viewer, "mine"))).toEqual([mine]);
    expect([mine, theirs, ours].filter((t) => inTaskView(t, viewer, "yours"))).toEqual([theirs]);
    expect([mine, theirs, ours].filter((t) => inTaskView(t, viewer, "ours"))).toEqual([ours]);
    expect([mine, theirs, ours].filter((t) => inTaskView(t, viewer, "all"))).toHaveLength(3);
  });

  it("counts only open, undeleted tasks", () => {
    const state = withTasks([mine, theirs, ours, task({ owner: ME, done: true }), task({ owner: ME, deletedAt: 5 })]);
    expect(openTaskCounts(state, viewer)).toEqual({ all: 3, mine: 1, yours: 1, ours: 1 });
  });
});

describe("task sections", () => {
  const now = homeInstant("2026-12-14", "09:00").getTime(); // a Monday in Auckland

  it("groups overdue and today, the coming week, later, and no date, leaving out empty groups", () => {
    const overdue = task({ dueOn: "2026-12-10" });
    const today = task({ dueOn: "2026-12-14" });
    const sunday = task({ dueOn: "2026-12-20" });
    const nextWeek = task({ dueOn: "2026-12-21" });
    const undated = task({});
    const sections = taskSections([overdue, today, sunday, nextWeek, undated], now);
    expect(sections.map((s) => [s.key, s.tasks.map((t) => t.id)])).toEqual([
      ["today", [overdue.id, today.id]],
      ["week", [sunday.id]],
      ["later", [nextWeek.id]],
      ["anytime", [undated.id]],
    ]);
    expect(taskSections([undated], now).map((s) => s.key)).toEqual(["anytime"]);
  });
});

describe("just added by the other adult", () => {
  const now = 10_000_000;
  const state = (items: Grocery[]): SyncState => ({ ...emptyState(), groceries: Object.fromEntries(items.map((g) => [g.id, g])) });

  it("shows the other adult's recent open items, newest first", () => {
    const older = grocery({ addedBy: OTHER, createdAt: now - 5 * 60_000 });
    const newer = grocery({ addedBy: OTHER, createdAt: now - 30_000 });
    expect(justAddedByOthers(state([older, newer]), viewer, now).map((g) => g.id)).toEqual([newer.id, older.id]);
  });

  it("leaves out my own items, the kitchen screen's, ticked ones, deleted ones and old ones", () => {
    const items = [
      grocery({ addedBy: ME, createdAt: now }),
      grocery({ addedBy: null, createdAt: now }),
      grocery({ addedBy: OTHER, createdAt: now, checked: true }),
      grocery({ addedBy: OTHER, createdAt: now, deletedAt: now }),
      grocery({ addedBy: OTHER, createdAt: now - JUST_ADDED_MS - 1 }),
    ];
    expect(justAddedByOthers(state(items), viewer, now)).toEqual([]);
  });

  it("shows nothing on the kitchen screen, which has no person", () => {
    const device: Viewer = { kind: "device", deviceId: "d", householdId: "h", name: "Kitchen", members: viewer.members };
    expect(justAddedByOthers(state([grocery({ addedBy: OTHER, createdAt: now })]), device, now)).toEqual([]);
  });
});

describe("people", () => {
  it("gives the first and second accounts fixed colours and knows who is signed in", () => {
    const [first, second] = people(viewer);
    expect(first).toMatchObject({ id: ME, initial: "F", colour: "var(--colour-member-1)", isMe: true });
    expect(second).toMatchObject({ id: OTHER, initial: "S", colour: "var(--colour-member-2)", isMe: false });
    expect(otherPerson(viewer)?.id).toBe(OTHER);
  });

  it("badges are one letter, or two when both names start the same", () => {
    expect(people(viewer).map((p) => p.badge)).toEqual(["F", "S"]);
    const same: Viewer = {
      ...viewer,
      members: [
        { id: ME, name: "Nadia", colour: null },
        { id: OTHER, name: "Nabil", colour: null },
      ],
    };
    expect(people(same).map((p) => p.badge)).toEqual(["Nd", "Nb"]);
  });
});
