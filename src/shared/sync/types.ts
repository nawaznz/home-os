import type { GuestState } from "../guest";
import type { Car } from "../cars";
import { emptySettings, type Settings } from "../settings";
import type { Renewal } from "../renewals";
import type { Trip } from "../trips";

/** Rows as both the server and the devices see them. Times are epoch milliseconds. */

export type Clock = Record<string, number>;

export type Grocery = {
  id: string;
  name: string;
  quantity: string | null;
  note: string | null;
  category: string | null;
  checked: boolean;
  checkedAt: number | null;
  addedBy: string | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  clock: Clock;
};

export type Recurrence = "daily" | "weekly" | "monthly";

export type Task = {
  id: string;
  title: string;
  note: string | null;
  /** A user id, or "both". */
  owner: string;
  /** Local (Pacific/Auckland) date, YYYY-MM-DD. */
  dueOn: string | null;
  /**
   * Optional local time on the due date, "HH:MM" (24-hour). Only set with a due
   * date. Unset on rows saved before this field existed: read it as `dueAt ?? null`.
   */
  dueAt?: string | null;
  recurrence: Recurrence | null;
  recurrenceAnchor: string | null;
  /**
   * Seen only by its creator: the server never sends it, its changes or its
   * deletion to the other adult or the dashboard. A private task's owner is
   * always its creator. Rows saved before this field existed have it unset.
   */
  private: boolean;
  done: boolean;
  doneAt: number | null;
  lastCompletedAt: number | null;
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  clock: Clock;
};

export type EventSuggestionPayload = {
  title: string;
  /** ISO instant, UTC. */
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  location: string | null;
  /** The text it came from, for review. */
  sourceText: string | null;
};

export type Suggestion = {
  id: string;
  source: "quick_add" | "email" | "photo" | "newsletter";
  kind: "event" | "task" | "grocery";
  payload: EventSuggestionPayload;
  status: "pending" | "accepted" | "dismissed";
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  clock: Clock;
};

export type HistoryEntry = { nameKey: string; name: string; useCount: number; lastUsedAt: number };

export type SyncState = {
  groceries: Record<string, Grocery>;
  tasks: Record<string, Task>;
  suggestions: Record<string, Suggestion>;
  /** Household settings (prayer, azan, location, night look). */
  settings: Settings;
};

export const emptyState = (): SyncState => ({ groceries: {}, tasks: {}, suggestions: {}, settings: emptySettings() });

/** What GET /api/sync returns. Rows include tombstones (deletedAt set) except on a full pull. */
export type PullResult = {
  version: number;
  full: boolean;
  groceries: Grocery[];
  tasks: Task[];
  suggestions: Suggestion[];
  history: HistoryEntry[];
  /**
   * Tasks this device saw while they were shared and that their creator has
   * since made private: remove them. Never lists a task that was always private.
   */
  removedTaskIds: string[];
  /** The household's settings, when they changed after `since` (always on a full pull). */
  settings: Settings | null;
  /**
   * Guest mode as the server sees it now. While it is on, a device gets an
   * empty full copy (no lists) and should pull from scratch afterwards.
   */
  guest?: GuestState;
  /**
   * Trips home on the way now or just ended (see src/shared/trips.ts), sent
   * whole with every pull. In guest mode the kitchen screen gets none, unless
   * announcements are allowed in guest mode; then only to speak them.
   */
  trips?: Trip[];
  /** The household's adults, with their cars and photo versions, sent with every pull. */
  members?: Member[];
  /** Renewals (rego, WOF), sent whole with every pull. None to the kitchen screen in guest mode. */
  renewals?: Renewal[];
};

export type Member = {
  id: string;
  name: string;
  colour: string | null;
  /** Their car on the kitchen screen (their choice, or the default for their place). Unset from older servers. */
  car?: Car;
  /** Their face photo's version (fetch /api/people/<id>/photo?v=<n>), or null for none. */
  photo?: number | null;
};

export type Viewer =
  | { kind: "user"; userId: string; householdId: string; name: string; members: Member[] }
  | { kind: "device"; deviceId: string; householdId: string; name: string; members: Member[] };
