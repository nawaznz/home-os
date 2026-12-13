import { describe, expect, it } from "vitest";
import { applyAll, applyMutation } from "@/shared/sync/apply";
import type { Mutation } from "@/shared/sync/mutations";
import { emptyState } from "@/shared/sync/types";

const ctx = { actorId: null, now: 1_000 };
let n = 0;
const mid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const ITEM = "11111111-1111-4111-8111-111111111111";
const ITEM2 = "22222222-2222-4222-8222-222222222222";
const TASK = "33333333-3333-4333-8333-333333333333";

const add = (at: number, name = "Milk", itemId = ITEM): Mutation => ({
  type: "grocery.add",
  mid: mid(),
  at,
  itemId,
  name,
});

describe("grocery conflicts", () => {
  it("adding the same item twice keeps one copy", () => {
    const m = add(10);
    const once = applyAll(emptyState(), [m], ctx);
    const twice = applyAll(once, [m], ctx);
    expect(twice).toBe(once);
    expect(Object.keys(twice.groceries)).toEqual([ITEM]);
  });

  it("two phones adding different items both keep theirs, in either order", () => {
    const a = add(10, "Milk", ITEM);
    const b = add(11, "Eggs", ITEM2);
    const ab = applyAll(emptyState(), [a, b], ctx);
    const ba = applyAll(emptyState(), [b, a], ctx);
    expect(Object.keys(ab.groceries).sort()).toEqual([ITEM, ITEM2].sort());
    expect(ab.groceries).toEqual(ba.groceries);
  });

  it("edits to different fields both survive", () => {
    let s = applyAll(emptyState(), [add(10)], ctx);
    s = applyMutation(s, { type: "grocery.update", mid: mid(), at: 20, itemId: ITEM, patch: { quantity: "2" } }, ctx);
    s = applyMutation(s, { type: "grocery.update", mid: mid(), at: 15, itemId: ITEM, patch: { note: "lite" } }, ctx);
    expect(s.groceries[ITEM]).toMatchObject({ quantity: "2", note: "lite" });
  });

  it("the later edit to the same field wins, whichever arrives last", () => {
    const base = applyAll(emptyState(), [add(10)], ctx);
    const early: Mutation = { type: "grocery.update", mid: mid(), at: 20, itemId: ITEM, patch: { name: "Milk 2L" } };
    const late: Mutation = { type: "grocery.update", mid: mid(), at: 30, itemId: ITEM, patch: { name: "Oat milk" } };
    expect(applyAll(base, [early, late], ctx).groceries[ITEM].name).toBe("Oat milk");
    expect(applyAll(base, [late, early], ctx).groceries[ITEM].name).toBe("Oat milk");
  });

  it("a delete wins over an edit made later", () => {
    const base = applyAll(emptyState(), [add(10)], ctx);
    const del: Mutation = { type: "grocery.delete", mid: mid(), at: 20, itemId: ITEM };
    const edit: Mutation = { type: "grocery.update", mid: mid(), at: 30, itemId: ITEM, patch: { name: "x" } };
    expect(applyAll(base, [del, edit], ctx).groceries[ITEM].deletedAt).toBe(20);
    expect(applyAll(base, [edit, del], ctx).groceries[ITEM].deletedAt).toBe(20);
  });

  it("ticking records when, and the later tick or untick wins", () => {
    const base = applyAll(emptyState(), [add(10)], ctx);
    const tick: Mutation = { type: "grocery.check", mid: mid(), at: 20, itemId: ITEM, checked: true };
    const untick: Mutation = { type: "grocery.check", mid: mid(), at: 25, itemId: ITEM, checked: false };
    const s1 = applyAll(base, [tick], ctx);
    expect(s1.groceries[ITEM]).toMatchObject({ checked: true, checkedAt: 20 });
    expect(applyAll(base, [untick, tick], ctx).groceries[ITEM].checked).toBe(false);
  });

  it("clear ticked spares an item someone unticked after the clear was made", () => {
    let s = applyAll(emptyState(), [add(10, "Milk", ITEM), add(10, "Eggs", ITEM2)], ctx);
    s = applyAll(
      s,
      [
        { type: "grocery.check", mid: mid(), at: 20, itemId: ITEM, checked: true },
        { type: "grocery.check", mid: mid(), at: 20, itemId: ITEM2, checked: true },
        // Bilal unticks eggs at 40; Amal's clear, made at 30, arrives after.
        { type: "grocery.check", mid: mid(), at: 40, itemId: ITEM2, checked: false },
      ],
      ctx,
    );
    s = applyMutation(s, { type: "grocery.clearChecked", mid: mid(), at: 30, itemIds: [ITEM, ITEM2] }, ctx);
    expect(s.groceries[ITEM].deletedAt).toBe(30);
    expect(s.groceries[ITEM2].deletedAt).toBeNull();
  });

  it("replaying a queue over state that already has it changes nothing", () => {
    const queue: Mutation[] = [
      add(10),
      { type: "grocery.update", mid: mid(), at: 11, itemId: ITEM, patch: { quantity: "3" } },
      { type: "grocery.check", mid: mid(), at: 12, itemId: ITEM, checked: true },
    ];
    const once = applyAll(emptyState(), queue, ctx);
    expect(applyAll(once, queue, ctx)).toEqual(once);
  });
});

describe("tasks", () => {
  const addTask = (extra: Partial<Extract<Mutation, { type: "task.add" }>> = {}): Mutation => ({
    type: "task.add",
    mid: mid(),
    at: Date.parse("2026-12-14T09:00:00+13:00"),
    taskId: TASK,
    title: "Put the bins out",
    owner: "both",
    ...extra,
  });

  it("completing a one-off task marks it done and records when", () => {
    const at = Date.parse("2026-12-15T09:00:00+13:00");
    const s = applyAll(emptyState(), [addTask(), { type: "task.complete", mid: mid(), at, taskId: TASK, dueOn: null }], ctx);
    expect(s.tasks[TASK]).toMatchObject({ done: true, doneAt: at, lastCompletedAt: at });
  });

  it("completing a recurring task moves its due date on and records when it was last completed", () => {
    const at = Date.parse("2026-12-14T19:00:00+13:00"); // Monday evening
    const s = applyAll(
      emptyState(),
      [
        addTask({ dueOn: "2026-12-14", recurrence: "weekly" }),
        { type: "task.complete", mid: mid(), at, taskId: TASK, dueOn: "2026-12-14" },
      ],
      ctx,
    );
    expect(s.tasks[TASK]).toMatchObject({ done: false, dueOn: "2026-12-21", lastCompletedAt: at });
  });

  it("two people completing the same recurring task at once advance it once", () => {
    const at = Date.parse("2026-12-14T19:00:00+13:00");
    const s = applyAll(
      emptyState(),
      [
        addTask({ dueOn: "2026-12-14", recurrence: "weekly" }),
        { type: "task.complete", mid: mid(), at, taskId: TASK, dueOn: "2026-12-14" },
        { type: "task.complete", mid: mid(), at: at + 5, taskId: TASK, dueOn: "2026-12-14" },
      ],
      ctx,
    );
    expect(s.tasks[TASK].dueOn).toBe("2026-12-21");
  });

  it("a recurring task with no date starts today, in Auckland", () => {
    // 11:30pm UTC on the 13th is the 14th in Auckland.
    const s = applyAll(
      emptyState(),
      [addTask({ at: Date.parse("2026-12-13T23:30:00Z"), recurrence: "daily" } as never)],
      ctx,
    );
    expect(s.tasks[TASK]).toMatchObject({ dueOn: "2026-12-14", recurrenceAnchor: "2026-12-14" });
  });

  it("reopening a done task clears done", () => {
    const s = applyAll(
      emptyState(),
      [
        addTask(),
        { type: "task.complete", mid: mid(), at: 2e12, taskId: TASK, dueOn: null },
        { type: "task.reopen", mid: mid(), at: 2e12 + 1, taskId: TASK },
      ],
      ctx,
    );
    expect(s.tasks[TASK]).toMatchObject({ done: false, doneAt: null });
    expect(s.tasks[TASK].lastCompletedAt).toBe(2e12);
  });
});
