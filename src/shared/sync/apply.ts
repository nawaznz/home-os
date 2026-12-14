import { nextDueDate } from "../recurrence";
import { homeDate } from "../time";
import type { Mutation } from "./mutations";
import type { Clock, Grocery, SyncState, Suggestion, Task } from "./types";

/**
 * How a change is applied, shared by the server (the record) and the devices
 * (optimistic updates). Rules:
 *
 * - Adds are idempotent: adding an id that already exists does nothing.
 * - Each field is last-writer-wins by the time the person made the change (`at`),
 *   so two people editing different fields of one item both keep their edit.
 * - A delete wins over any edit, earlier or later, so a deleted item never comes back.
 * - "Clear ticked" only removes an item if nobody unticked it after the clear was made.
 * - Completing a recurring task advances it only if it is still on the due date
 *   the person saw, so two people completing it at once advance it once.
 * - A private task belongs to its creator alone: any change to it from anyone
 *   else is ignored, only the creator can switch it between private and shared,
 *   and while it is private its owner stays the creator.
 *
 * Applying a mutation twice gives the same result as applying it once, which is
 * what lets a device replay its unsent changes over fresh server state.
 */

export type ApplyContext = { actorId: string | null; now: number };

export type Touched = { groceries: Set<string>; tasks: Set<string>; suggestions: Set<string>; settings: boolean };

export const newTouched = (): Touched => ({
  groceries: new Set(),
  tasks: new Set(),
  suggestions: new Set(),
  settings: false,
});

/** Writes `value` to `field` if this change is at least as new as the last one to set it. */
function lww<T extends { clock: Clock }, K extends keyof T & string>(
  row: T,
  field: K,
  value: T[K],
  at: number,
): boolean {
  const prev = row.clock[field] ?? 0;
  if (at < prev) return false;
  if (row[field] === value && prev === at) return false;
  row[field] = value;
  row.clock = { ...row.clock, [field]: at };
  return true;
}

const clockFor = (fields: string[], at: number): Clock =>
  Object.fromEntries(fields.map((f) => [f, at]));

export function applyMutation(
  state: SyncState,
  m: Mutation,
  ctx: ApplyContext,
  touched: Touched = newTouched(),
): SyncState {
  const at = m.at;
  switch (m.type) {
    case "grocery.add": {
      if (state.groceries[m.itemId]) return state;
      const row: Grocery = {
        id: m.itemId,
        name: m.name,
        quantity: m.quantity ?? null,
        note: m.note ?? null,
        category: null,
        checked: false,
        checkedAt: null,
        addedBy: ctx.actorId,
        createdAt: at,
        updatedAt: ctx.now,
        deletedAt: null,
        clock: clockFor(["name", "quantity", "note", "checked"], at),
      };
      touched.groceries.add(row.id);
      return { ...state, groceries: { ...state.groceries, [row.id]: row } };
    }
    case "grocery.update":
    case "grocery.check":
    case "grocery.delete": {
      const current = state.groceries[m.itemId];
      if (!current || current.deletedAt !== null) return state;
      const row: Grocery = { ...current };
      let changed = false;
      if (m.type === "grocery.update") {
        const p = m.patch;
        if (p.name !== undefined) changed = lww(row, "name", p.name, at) || changed;
        if (p.quantity !== undefined) changed = lww(row, "quantity", p.quantity ?? null, at) || changed;
        if (p.note !== undefined) changed = lww(row, "note", p.note ?? null, at) || changed;
        if (p.category !== undefined) changed = lww(row, "category", p.category ?? null, at) || changed;
      } else if (m.type === "grocery.check") {
        if (lww(row, "checked", m.checked, at)) {
          row.checkedAt = m.checked ? at : null;
          changed = true;
        }
      } else {
        row.deletedAt = at;
        changed = true;
      }
      if (!changed) return state;
      row.updatedAt = ctx.now;
      touched.groceries.add(row.id);
      return { ...state, groceries: { ...state.groceries, [row.id]: row } };
    }
    case "grocery.clearChecked": {
      let groceries = state.groceries;
      for (const itemId of m.itemIds) {
        const current = groceries[itemId];
        if (!current || current.deletedAt !== null || !current.checked) continue;
        if ((current.clock.checked ?? 0) > at) continue;
        if (groceries === state.groceries) groceries = { ...groceries };
        groceries[itemId] = { ...current, deletedAt: at, updatedAt: ctx.now };
        touched.groceries.add(itemId);
      }
      return groceries === state.groceries ? state : { ...state, groceries };
    }
    case "task.add": {
      if (state.tasks[m.taskId]) return state;
      const isPrivate = m.private === true;
      // Only a person can own a private task, and it is always theirs.
      if (isPrivate && !ctx.actorId) return state;
      const today = homeDate(at);
      const recurrence = m.recurrence ?? null;
      // A recurring task needs a due date to count from.
      const dueOn = m.dueOn ?? (recurrence ? today : null);
      const row: Task = {
        id: m.taskId,
        title: m.title,
        note: m.note ?? null,
        owner: isPrivate ? ctx.actorId! : m.owner,
        dueOn,
        // A time means nothing without a date.
        dueAt: dueOn ? (m.dueAt ?? null) : null,
        recurrence,
        recurrenceAnchor: recurrence ? dueOn : null,
        private: isPrivate,
        done: false,
        doneAt: null,
        lastCompletedAt: null,
        createdBy: ctx.actorId,
        createdAt: at,
        updatedAt: ctx.now,
        deletedAt: null,
        clock: clockFor(["title", "note", "owner", "dueOn", "dueAt", "recurrence", "private", "done"], at),
      };
      touched.tasks.add(row.id);
      return { ...state, tasks: { ...state.tasks, [row.id]: row } };
    }
    case "task.update":
    case "task.complete":
    case "task.reopen":
    case "task.delete": {
      const current = state.tasks[m.taskId];
      if (!current || current.deletedAt !== null) return state;
      const isCreator = current.createdBy !== null && current.createdBy === ctx.actorId;
      if (current.private === true && !isCreator) return state;
      const row: Task = { ...current, dueAt: current.dueAt ?? null, private: current.private === true };
      let changed = false;
      if (m.type === "task.update") {
        const p = m.patch;
        if (p.private !== undefined && isCreator && lww(row, "private", p.private, at)) {
          changed = true;
          if (row.private) {
            row.owner = row.createdBy!;
            row.clock = { ...row.clock, owner: at };
          }
        }
        if (p.title !== undefined) changed = lww(row, "title", p.title, at) || changed;
        if (p.note !== undefined) changed = lww(row, "note", p.note ?? null, at) || changed;
        // A private task cannot be given to the other person or shared as "both".
        if (p.owner !== undefined && !(row.private && p.owner !== row.createdBy)) {
          changed = lww(row, "owner", p.owner, at) || changed;
        }
        const dateChanged = m.patch.dueOn !== undefined && lww(row, "dueOn", m.patch.dueOn ?? null, at);
        const timeChanged = m.patch.dueAt !== undefined && lww(row, "dueAt", m.patch.dueAt ?? null, at);
        // A time needs a date: clearing the date clears the time.
        if (!row.dueOn && row.dueAt) {
          row.dueAt = null;
          row.clock = { ...row.clock, dueAt: at };
        }
        const scheduleChanged = dateChanged || timeChanged;
        const recurrenceChanged =
          (m.patch.recurrence !== undefined && lww(row, "recurrence", m.patch.recurrence ?? null, at)) ||
          false;
        if (scheduleChanged || recurrenceChanged) {
          changed = true;
          if (row.recurrence && !row.dueOn) {
            row.dueOn = homeDate(at);
            row.clock = { ...row.clock, dueOn: at };
          }
          // The pattern counts from the due date the person last chose.
          row.recurrenceAnchor = row.recurrence ? row.dueOn : null;
        }
      } else if (m.type === "task.complete") {
        if (row.recurrence && row.dueOn && row.recurrenceAnchor) {
          if (m.dueOn === row.dueOn) {
            row.dueOn = nextDueDate(row.recurrenceAnchor, row.recurrence, row.dueOn, homeDate(at));
            row.clock = { ...row.clock, dueOn: at };
            row.lastCompletedAt = Math.max(row.lastCompletedAt ?? 0, at);
            changed = true;
          }
        } else if (lww(row, "done", true, at)) {
          row.doneAt = at;
          row.lastCompletedAt = Math.max(row.lastCompletedAt ?? 0, at);
          changed = true;
        }
      } else if (m.type === "task.reopen") {
        if (lww(row, "done", false, at)) {
          row.doneAt = null;
          changed = true;
        }
      } else {
        row.deletedAt = at;
        changed = true;
      }
      if (!changed) return state;
      row.updatedAt = ctx.now;
      touched.tasks.add(row.id);
      return { ...state, tasks: { ...state.tasks, [row.id]: row } };
    }
    case "settings.update": {
      // The kitchen screen can't change settings.
      if (!ctx.actorId) return state;
      const values = { ...state.settings.values } as Record<string, unknown>;
      const clock = { ...state.settings.clock };
      let changed = false;
      for (const [key, value] of Object.entries(m.patch)) {
        if (value === undefined) continue;
        const prev = clock[key] ?? 0;
        if (at < prev) continue;
        if (prev === at && JSON.stringify(values[key]) === JSON.stringify(value)) continue;
        values[key] = value;
        clock[key] = at;
        changed = true;
      }
      if (!changed) return state;
      touched.settings = true;
      return { ...state, settings: { values, clock } };
    }
    case "suggestion.add": {
      if (state.suggestions[m.suggestionId]) return state;
      const row: Suggestion = {
        id: m.suggestionId,
        source: m.source,
        kind: m.kind,
        payload: m.payload,
        status: "pending",
        createdBy: ctx.actorId,
        createdAt: at,
        updatedAt: ctx.now,
        deletedAt: null,
        clock: clockFor(["status"], at),
      };
      touched.suggestions.add(row.id);
      return { ...state, suggestions: { ...state.suggestions, [row.id]: row } };
    }
    case "suggestion.dismiss":
    case "suggestion.accept":
    case "suggestion.delete": {
      const current = state.suggestions[m.suggestionId];
      if (!current || current.deletedAt !== null) return state;
      const row: Suggestion = { ...current };
      if (m.type === "suggestion.delete") {
        row.deletedAt = at;
      } else if (!lww(row, "status", m.type === "suggestion.accept" ? "accepted" : "dismissed", at)) {
        return state;
      }
      row.updatedAt = ctx.now;
      touched.suggestions.add(row.id);
      return { ...state, suggestions: { ...state.suggestions, [row.id]: row } };
    }
  }
}

export function applyAll(state: SyncState, mutations: Mutation[], ctx: ApplyContext, touched = newTouched()) {
  return mutations.reduce((s, m) => applyMutation(s, m, ctx, touched), state);
}

/** Lower-cased, single-spaced name used to match groceries and history. */
export function nameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}
