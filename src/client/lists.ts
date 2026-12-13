import { nameKey } from "@/shared/sync/apply";
import type { Grocery, HistoryEntry, SyncState, Task, Viewer } from "@/shared/sync/types";
import { homeDate } from "@/shared/time";

/** Unticked first in the order added, then ticked, most recently ticked first. */
export function sortedGroceries(state: SyncState): Grocery[] {
  const all = Object.values(state.groceries).filter((g) => g.deletedAt === null);
  const open = all.filter((g) => !g.checked).sort((a, b) => a.createdAt - b.createdAt);
  const ticked = all.filter((g) => g.checked).sort((a, b) => (b.checkedAt ?? 0) - (a.checkedAt ?? 0));
  return [...open, ...ticked];
}

/** Past items that start with or contain what is typed, most used first, leaving out what is already on the list. */
export function grocerySuggestions(
  typed: string,
  history: Record<string, HistoryEntry>,
  state: SyncState,
  limit = 5,
): HistoryEntry[] {
  const q = nameKey(typed);
  if (q.length < 2) return [];
  const onList = new Set(
    Object.values(state.groceries)
      .filter((g) => g.deletedAt === null && !g.checked)
      .map((g) => nameKey(g.name)),
  );
  return Object.values(history)
    .filter((h) => h.nameKey !== q && h.nameKey.includes(q) && !onList.has(h.nameKey))
    .sort((a, b) => {
      const ap = a.nameKey.startsWith(q) ? 0 : 1;
      const bp = b.nameKey.startsWith(q) ? 0 : 1;
      return ap - bp || b.useCount - a.useCount || b.lastUsedAt - a.lastUsedAt;
    })
    .slice(0, limit);
}

/** An item with this name already on the list, if any. */
export function findOnList(state: SyncState, name: string): Grocery | undefined {
  const key = nameKey(name);
  return Object.values(state.groceries).find((g) => g.deletedAt === null && nameKey(g.name) === key);
}

export type TaskView = "mine" | "all";

/** Open tasks first by due date (undated last), then done ones. "Mine" is tasks for me or for both. */
export function sortedTasks(state: SyncState, viewer: Viewer | null, view: TaskView): Task[] {
  const me = viewer?.kind === "user" ? viewer.userId : null;
  return Object.values(state.tasks)
    .filter((t) => t.deletedAt === null)
    .filter((t) => view === "all" || t.owner === "both" || t.owner === me)
    .sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (a.done && b.done) return (b.doneAt ?? 0) - (a.doneAt ?? 0);
      const ad = a.dueOn ?? "9999-12-31";
      const bd = b.dueOn ?? "9999-12-31";
      return ad.localeCompare(bd) || a.createdAt - b.createdAt;
    });
}

/** For the dashboard: open tasks due today or earlier, then undated ones. */
export function todaysTasks(state: SyncState, now = Date.now()): Task[] {
  const today = homeDate(now);
  return Object.values(state.tasks)
    .filter((t) => t.deletedAt === null && !t.done && (t.dueOn === null || t.dueOn <= today))
    .sort((a, b) => (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") || a.createdAt - b.createdAt);
}

export function ownerLabel(owner: string, viewer: Viewer | null): string {
  if (owner === "both") return "Ours";
  if (viewer?.kind === "user" && owner === viewer.userId) return "Mine";
  const member = viewer?.members.find((m) => m.id === owner);
  return member ? member.name : "Someone";
}

/** "Today", "Tomorrow", "Overdue · Mon 14 Dec", or a short date. */
export function dueLabel(dueOn: string, now = Date.now()): { text: string; overdue: boolean } {
  const today = homeDate(now);
  const tomorrow = homeDate(now + 86_400_000);
  if (dueOn === today) return { text: "Today", overdue: false };
  if (dueOn === tomorrow) return { text: "Tomorrow", overdue: false };
  const [y, m, d] = dueOn.split("-").map(Number);
  const text = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-NZ", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return dueOn < today ? { text: `Overdue · ${text}`, overdue: true } : { text, overdue: false };
}
