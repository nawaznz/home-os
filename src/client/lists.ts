import { itemKey } from "@/shared/item-name";
import { nameKey } from "@/shared/sync/apply";
import type { Grocery, HistoryEntry, SyncState, Task, Viewer } from "@/shared/sync/types";
import { homeDate, homeInstant } from "@/shared/time";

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

/** An item with this name already on the list, if any, near-duplicates included ("Almond milk 1L" is "almond milks"). */
export function findOnList(state: SyncState, name: string): Grocery | undefined {
  const key = itemKey(name);
  const same = Object.values(state.groceries).filter((g) => g.deletedAt === null && itemKey(g.name) === key);
  // One still to buy before one already ticked.
  return same.find((g) => !g.checked) ?? same[0];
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

/** "15:00" as "3:00 pm". */
export function timeOfDayText(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

/**
 * Orders tasks by when they are due: by date, then time. A task with a date and
 * no time counts as due at the end of that day; undated tasks come last.
 */
export function dueKey(t: Pick<Task, "dueOn" | "dueAt">): string {
  return t.dueOn ? `${t.dueOn}T${t.dueAt ?? "24:00"}` : "9999-12-31T99:99";
}

/** Due before today, or today at a time that has passed. A task with no time is overdue only from the next day. */
export function isOverdue(t: Pick<Task, "dueOn" | "dueAt">, now = Date.now()): boolean {
  if (!t.dueOn) return false;
  const today = homeDate(now);
  if (t.dueOn < today) return true;
  return t.dueOn === today && !!t.dueAt && homeInstant(t.dueOn, t.dueAt).getTime() <= now;
}

/** Open tasks first by when they are due (undated last), then done ones, most recent first. */
export function sortedTasks(state: SyncState, viewer: Viewer | null, view: TaskView): Task[] {
  return Object.values(state.tasks)
    .filter((t) => t.deletedAt === null && inTaskView(t, viewer, view))
    .sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (a.done && b.done) return (b.doneAt ?? 0) - (a.doneAt ?? 0);
      return dueKey(a).localeCompare(dueKey(b)) || a.createdAt - b.createdAt;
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
    .sort((a, b) => dueKey(a).localeCompare(dueKey(b)) || a.createdAt - b.createdAt);
}

/**
 * Timed tasks for Coming up: shared, open, with a date and time from `day` to
 * `last`, and today's only while still to come. Private tasks never appear
 * (the server doesn't send them to the kitchen screen either).
 */
export function comingUpTasks(tasks: Task[], day: string, last: string, now: number): Task[] {
  return tasks.filter(
    (t) =>
      t.deletedAt === null &&
      !t.done &&
      t.private !== true &&
      !!t.dueOn &&
      !!t.dueAt &&
      t.dueOn >= day &&
      t.dueOn <= last &&
      (t.dueOn !== day || homeInstant(t.dueOn, t.dueAt).getTime() >= now),
  );
}

/** "Mine", the other adult's name, or "Ours". */
export function ownerLabel(owner: string, viewer: Viewer | null): string {
  if (owner === "both") return "Ours";
  if (viewer?.kind === "user" && owner === viewer.userId) return "Mine";
  const member = viewer?.members.find((m) => m.id === owner);
  return member ? member.name : "Someone";
}

/**
 * When a task is due, in words: "Due today", "Today 3:00 pm", "Tomorrow",
 * "Fri 18 Dec 9:30 am", or with "Overdue · " in front once it has passed.
 */
export function dueLabel(
  dueOn: string,
  dueAt: string | null | undefined,
  now = Date.now(),
): { text: string; overdue: boolean; today: boolean } {
  const today = homeDate(now);
  const tomorrow = homeDate(now + 86_400_000);
  const time = dueAt ? timeOfDayText(dueAt) : null;
  const overdue = isOverdue({ dueOn, dueAt: dueAt ?? null }, now);
  let day: string;
  if (dueOn === today) day = "Today";
  else if (dueOn === tomorrow) day = "Tomorrow";
  else {
    const [y, m, d] = dueOn.split("-").map(Number);
    day = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-NZ", {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
  }
  const when = time ? `${day} ${time}` : day;
  if (overdue) return { text: `Overdue · ${when}`, overdue: true, today: dueOn === today };
  if (dueOn === today) return { text: time ? when : "Due today", overdue: false, today: true };
  return { text: when, overdue: false, today: false };
}
