import type { Grocery, HistoryEntry, Suggestion, Task } from "@/shared/sync/types";
import { groceryHistory, groceryItem, suggestion, task } from "../db/schema";

type GroceryRow = typeof groceryItem.$inferSelect;
type TaskRow = typeof task.$inferSelect;
type SuggestionRow = typeof suggestion.$inferSelect;
type HistoryRow = typeof groceryHistory.$inferSelect;

const ms = (d: Date | null) => (d ? d.getTime() : null);
const date = (n: number | null) => (n === null ? null : new Date(n));

export function groceryFromRow(r: GroceryRow): Grocery {
  return {
    id: r.id,
    name: r.name,
    quantity: r.quantity,
    note: r.note,
    category: r.category,
    checked: r.checked,
    checkedAt: ms(r.checkedAt),
    addedBy: r.addedBy,
    createdAt: r.createdAt.getTime(),
    updatedAt: r.updatedAt.getTime(),
    deletedAt: ms(r.deletedAt),
    clock: r.clock as Grocery["clock"],
  };
}

export function groceryToRow(g: Grocery, householdId: string, version: number): GroceryRow {
  return {
    id: g.id,
    householdId,
    name: g.name,
    quantity: g.quantity,
    note: g.note,
    category: g.category,
    checked: g.checked,
    checkedAt: date(g.checkedAt),
    addedBy: g.addedBy,
    createdAt: new Date(g.createdAt),
    updatedAt: new Date(g.updatedAt),
    deletedAt: date(g.deletedAt),
    version,
    clock: g.clock,
  };
}

export function taskFromRow(r: TaskRow): Task {
  return {
    id: r.id,
    title: r.title,
    note: r.note,
    owner: r.owner,
    dueOn: r.dueOn,
    dueAt: r.dueAt,
    recurrence: r.recurrence as Task["recurrence"],
    recurrenceAnchor: r.recurrenceAnchor,
    private: r.private,
    done: r.done,
    doneAt: ms(r.doneAt),
    lastCompletedAt: ms(r.lastCompletedAt),
    createdBy: r.createdBy,
    createdAt: r.createdAt.getTime(),
    updatedAt: r.updatedAt.getTime(),
    deletedAt: ms(r.deletedAt),
    clock: r.clock as Task["clock"],
  };
}

/** `unsharedAtVersion` is kept by the server and never sent to a device. */
export function taskToRow(
  t: Task,
  householdId: string,
  version: number,
  unsharedAtVersion: number | null = null,
): TaskRow {
  return {
    id: t.id,
    householdId,
    title: t.title,
    note: t.note,
    owner: t.owner,
    dueOn: t.dueOn,
    dueAt: t.dueAt ?? null,
    recurrence: t.recurrence,
    recurrenceAnchor: t.recurrenceAnchor,
    private: t.private === true,
    unsharedAtVersion,
    done: t.done,
    doneAt: date(t.doneAt),
    lastCompletedAt: date(t.lastCompletedAt),
    createdBy: t.createdBy,
    createdAt: new Date(t.createdAt),
    updatedAt: new Date(t.updatedAt),
    deletedAt: date(t.deletedAt),
    version,
    clock: t.clock,
  };
}

export function suggestionFromRow(r: SuggestionRow): Suggestion {
  return {
    id: r.id,
    source: r.source as Suggestion["source"],
    kind: r.kind as Suggestion["kind"],
    payload: r.payload as Suggestion["payload"],
    status: r.status as Suggestion["status"],
    createdBy: r.createdBy,
    createdAt: r.createdAt.getTime(),
    updatedAt: r.updatedAt.getTime(),
    deletedAt: ms(r.deletedAt),
    clock: r.clock as Suggestion["clock"],
  };
}

export function suggestionToRow(s: Suggestion, householdId: string, version: number): SuggestionRow {
  return {
    id: s.id,
    householdId,
    source: s.source,
    kind: s.kind,
    payload: s.payload,
    status: s.status,
    createdBy: s.createdBy,
    createdAt: new Date(s.createdAt),
    updatedAt: new Date(s.updatedAt),
    deletedAt: date(s.deletedAt),
    version,
    clock: s.clock,
  };
}

export function historyFromRow(r: HistoryRow): HistoryEntry {
  return { nameKey: r.nameKey, name: r.name, useCount: r.useCount, lastUsedAt: r.lastUsedAt.getTime() };
}
