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

/** How long an item added by the other adult counts as "just added". */
export const JUST_ADDED_MS = 10 * 60_000;

/**
 * Open grocery items the other adult added in the last few minutes, newest
 * first. Items added from the kitchen screen (no person) are left out.
 */
export function justAddedByOthers(state: SyncState, viewer: Viewer | null, now: number): Grocery[] {
  const me = viewer?.kind === "user" ? viewer.userId : null;
  if (!me || !now) return [];
  return Object.values(state.groceries)
    .filter(
      (g) =>
        g.deletedAt === null &&
        !g.checked &&
        g.addedBy !== null &&
        g.addedBy !== me &&
        now - g.createdAt < JUST_ADDED_MS &&
        g.createdAt <= now + 60_000,
    )
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** "Just now", "4 min ago". */
export function agoLabel(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  return min < 1 ? "Just now" : `${min} min ago`;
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

/** Task filters: everything, mine alone, the other adult's alone, or shared. */
export type TaskView = "all" | "mine" | "yours" | "ours";

export const TASK_VIEWS: TaskView[] = ["all", "mine", "yours", "ours"];

export function inTaskView(task: Task, viewer: Viewer | null, view: TaskView): boolean {
  const me = viewer?.kind === "user" ? viewer.userId : null;
  // The server never sends someone else's private task; this is a second guard.
  if (task.private === true && (me === null || task.createdBy !== me)) return false;
  switch (view) {
    case "all":
      return true;
    case "mine":
      return task.owner === me;
    case "ours":
      return task.owner === "both";
    case "yours":
      return task.owner !== "both" && task.owner !== me;
  }
}

/** Open tasks first by due date (undated last), then done ones, most recent first. */
export function sortedTasks(state: SyncState, viewer: Viewer | null, view: TaskView): Task[] {
  return Object.values(state.tasks)
    .filter((t) => t.deletedAt === null && inTaskView(t, viewer, view))
    .sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (a.done && b.done) return (b.doneAt ?? 0) - (a.doneAt ?? 0);
      const ad = a.dueOn ?? "9999-12-31";
      const bd = b.dueOn ?? "9999-12-31";
      return ad.localeCompare(bd) || a.createdAt - b.createdAt;
    });
}

/** Open tasks in each filter, for the chips. */
export function openTaskCounts(state: SyncState, viewer: Viewer | null): Record<TaskView, number> {
  const open = Object.values(state.tasks).filter((t) => t.deletedAt === null && !t.done);
  return Object.fromEntries(
    TASK_VIEWS.map((v) => [v, open.filter((t) => inTaskView(t, viewer, v)).length]),
  ) as Record<TaskView, number>;
}

export type TaskSection = { key: "today" | "week" | "later" | "anytime"; title: string; tasks: Task[] };

/**
 * Open tasks grouped by when they are due: today (and anything overdue), the
 * rest of the coming week, later, and any time (no date). Empty groups are left out.
 */
export function taskSections(openTasks: Task[], now = Date.now()): TaskSection[] {
  const today = homeDate(now);
  const weekEnd = homeDate(now + 6 * 86_400_000);
  const sections: TaskSection[] = [
    { key: "today", title: "Today", tasks: [] },
    { key: "week", title: "This week", tasks: [] },
    { key: "later", title: "Later", tasks: [] },
    { key: "anytime", title: "Any time", tasks: [] },
  ];
  for (const t of openTasks) {
    const i = t.dueOn === null ? 3 : t.dueOn <= today ? 0 : t.dueOn <= weekEnd ? 1 : 2;
    sections[i].tasks.push(t);
  }
  return sections.filter((s) => s.tasks.length > 0);
}

/** For the dashboard: open tasks due today or earlier, then undated ones. Never private ones. */
export function todaysTasks(state: SyncState, now = Date.now()): Task[] {
  const today = homeDate(now);
  return Object.values(state.tasks)
    .filter((t) => t.deletedAt === null && !t.done && t.private !== true && (t.dueOn === null || t.dueOn <= today))
    .sort((a, b) => (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") || a.createdAt - b.createdAt);
}

/** "Mine", the other adult's name, or "Ours". */
export function ownerLabel(owner: string, viewer: Viewer | null): string {
  if (owner === "both") return "Ours";
  if (viewer?.kind === "user" && owner === viewer.userId) return "Mine";
  const member = viewer?.members.find((m) => m.id === owner);
  return member ? member.name : "Someone";
}

/** "Today", "Tomorrow", "Overdue · Mon 14 Dec", or a short date. */
export function dueLabel(dueOn: string, now = Date.now()): { text: string; overdue: boolean; today: boolean } {
  const today = homeDate(now);
  const tomorrow = homeDate(now + 86_400_000);
  if (dueOn === today) return { text: "Due today", overdue: false, today: true };
  if (dueOn === tomorrow) return { text: "Tomorrow", overdue: false, today: false };
  const [y, m, d] = dueOn.split("-").map(Number);
  const text = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-NZ", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return dueOn < today ? { text: `Overdue · ${text}`, overdue: true, today: false } : { text, overdue: false, today: false };
}
