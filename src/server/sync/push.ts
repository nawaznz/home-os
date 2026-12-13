import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { applyMutation, nameKey, newTouched } from "@/shared/sync/apply";
import type { Mutation } from "@/shared/sync/mutations";
import { touchedIds } from "@/shared/sync/mutations";
import { emptyState, type SyncState } from "@/shared/sync/types";
import { resolveSettings, type Settings } from "@/shared/settings";
import { knownAisle, rememberAisle, rememberedAisles } from "../aisles";
import type { Db } from "../db/client";
import {
  appliedMutation,
  appUser,
  groceryHistory,
  groceryItem,
  groceryPurchase,
  household,
  suggestion,
  task,
} from "../db/schema";
import {
  groceryFromRow,
  groceryToRow,
  suggestionFromRow,
  suggestionToRow,
  taskFromRow,
  taskToRow,
} from "./rows";

export const SYNC_CHANNEL = "household_changes";

/** Unticking an item within this long of ticking it removes the purchase, as a mis-tap. */
export const PURCHASE_UNDO_MS = 5 * 60_000;

/** A device clock more than this far ahead is treated as now, so a wrong clock cannot win every edit. */
const MAX_CLOCK_AHEAD_MS = 60_000;

export type PushOptions = {
  now?: number;
  /** Test hook: runs inside the transaction after the version is taken, before commit. */
  beforeCommit?: (version: number) => Promise<void>;
};

export type PushResult = { version: number; applied: number; skipped: number };

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Applies a batch of mutations for one household in one transaction.
 *
 * Ordering: the first statement increments household.sync_version with UPDATE,
 * which locks the household row until this transaction commits. A second writer
 * for the same household waits on that lock, so it can only take the next
 * version after this one is committed and visible. Versions therefore become
 * visible strictly in order, and a device that has seen version N has seen every
 * change numbered N or lower. (A plain sequence would not give this: two
 * transactions can take 5 and 6 and commit 6 first.)
 */
export async function pushMutations(
  db: Db,
  householdId: string,
  actorId: string | null,
  mutations: Mutation[],
  options: PushOptions = {},
): Promise<PushResult> {
  const now = options.now ?? Date.now();
  return db.transaction(async (tx) => {
    const [bumped] = await tx
      .update(household)
      .set({ syncVersion: sql`${household.syncVersion} + 1` })
      .where(eq(household.id, householdId))
      .returning({ version: household.syncVersion });
    if (!bumped) throw new Error("unknown household");
    const version = bumped.version;

    // Skip mutations this household has already applied (a device resending after a lost reply).
    const mids = mutations.map((m) => m.mid);
    const seen = new Set(
      (
        await tx
          .select({ id: appliedMutation.id })
          .from(appliedMutation)
          .where(inArray(appliedMutation.id, mids))
      ).map((r) => r.id),
    );
    const fresh = dedupe(mutations).filter((m) => !seen.has(m.mid));

    const owners = await validOwners(tx, householdId);
    const toApply = fresh
      .map((m) => ({ ...m, at: Math.min(m.at, now + MAX_CLOCK_AHEAD_MS) }))
      .filter((m) => ownerIsValid(m, owners));

    const loaded = await loadState(tx, householdId, toApply);
    const { foreign, unsharedAt } = loaded;
    const state = toApply.some((m) => m.type === "settings.update")
      ? { ...loaded.state, settings: await loadSettings(tx, householdId) }
      : loaded.state;

    const touched = newTouched();
    let next = state;
    const addedNames: string[] = [];
    const purchases: PurchaseChange[] = [];
    for (const m of toApply) {
      if (touchesForeign(m, foreign)) continue;
      const before = next;
      next = applyMutation(next, m, { actorId, now }, touched);
      if (m.type === "grocery.add" && next !== before) addedNames.push(m.name);
      if (m.type === "grocery.check" && next !== before) {
        const change = purchaseChange(before, next, m.itemId, m.at);
        if (change) purchases.push(change);
      }
    }

    next = await fillKnownAisles(tx, householdId, next, touched, toApply, now);
    await writeTouched(tx, householdId, version, state, next, touched, unsharedAt);
    await recordHistory(tx, householdId, version, addedNames, now);
    await recordPurchases(tx, householdId, actorId, purchases);
    if (touched.settings) await saveSettings(tx, householdId, next.settings, version);
    const onlyUser = privateAudience(actorId, state, next, touched, addedNames.length > 0);

    if (fresh.length > 0) {
      await tx
        .insert(appliedMutation)
        .values(fresh.map((m) => ({ id: m.mid, householdId })))
        .onConflictDoNothing();
    }

    // Delivered to listeners only when this transaction commits.
    await tx.execute(
      sql`select pg_notify(${SYNC_CHANNEL}, ${JSON.stringify({ householdId, version, onlyUser })})`,
    );

    if (options.beforeCommit) await options.beforeCommit(version);
    return { version, applied: toApply.length, skipped: mutations.length - toApply.length };
  });
}

function dedupe(mutations: Mutation[]): Mutation[] {
  const seen = new Set<string>();
  return mutations.filter((m) => (seen.has(m.mid) ? false : (seen.add(m.mid), true)));
}

async function validOwners(tx: Tx, householdId: string): Promise<Set<string>> {
  const users = await tx
    .select({ id: appUser.id })
    .from(appUser)
    .where(eq(appUser.householdId, householdId));
  return new Set(["both", ...users.map((u) => u.id)]);
}

function ownerIsValid(m: Mutation, owners: Set<string>): boolean {
  if (m.type === "task.add") return owners.has(m.owner);
  if (m.type === "task.update" && m.patch.owner !== undefined) return owners.has(m.patch.owner);
  return true;
}

type Foreign = { groceries: Set<string>; tasks: Set<string>; suggestions: Set<string> };

/**
 * Who should hear about this change. When it touched nothing but the actor's
 * own private tasks (and no task went from shared to private, which the others
 * must hear about to remove it), only the actor's devices are told. Otherwise
 * everyone is (null). A batch that changed nothing tells only the actor.
 */
function privateAudience(
  actorId: string | null,
  before: SyncState,
  after: SyncState,
  touched: ReturnType<typeof newTouched>,
  historyChanged: boolean,
): string | null {
  if (!actorId) return null;
  if (touched.groceries.size || touched.suggestions.size || touched.settings || historyChanged) return null;
  for (const id of touched.tasks) {
    const was = before.tasks[id];
    const now = after.tasks[id];
    if (!now.private || now.createdBy !== actorId) return null;
    if (was && !was.private) return null;
  }
  return actorId;
}

/**
 * Loads the rows the batch refers to, locked for update. Ids are looked up across
 * all households: an id that belongs to another household is recorded as foreign
 * and any mutation naming it is skipped, so one household can never write over
 * another's row.
 */
async function loadState(
  tx: Tx,
  householdId: string,
  mutations: Mutation[],
): Promise<{ state: SyncState; foreign: Foreign; unsharedAt: Map<string, number | null> }> {
  const ids = { groceries: new Set<string>(), tasks: new Set<string>(), suggestions: new Set<string>() };
  for (const m of mutations) {
    const t = touchedIds(m);
    t.groceries.forEach((i) => ids.groceries.add(i));
    t.tasks.forEach((i) => ids.tasks.add(i));
    t.suggestions.forEach((i) => ids.suggestions.add(i));
  }
  const state = emptyState();
  const foreign: Foreign = { groceries: new Set(), tasks: new Set(), suggestions: new Set() };
  const unsharedAt = new Map<string, number | null>();

  if (ids.groceries.size) {
    const rows = await tx
      .select()
      .from(groceryItem)
      .where(inArray(groceryItem.id, [...ids.groceries]))
      .for("update");
    for (const r of rows) {
      if (r.householdId === householdId) state.groceries[r.id] = groceryFromRow(r);
      else foreign.groceries.add(r.id);
    }
  }
  if (ids.tasks.size) {
    const rows = await tx.select().from(task).where(inArray(task.id, [...ids.tasks])).for("update");
    for (const r of rows) {
      if (r.householdId === householdId) {
        state.tasks[r.id] = taskFromRow(r);
        unsharedAt.set(r.id, r.unsharedAtVersion);
      } else foreign.tasks.add(r.id);
    }
  }
  if (ids.suggestions.size) {
    const rows = await tx
      .select()
      .from(suggestion)
      .where(inArray(suggestion.id, [...ids.suggestions]))
      .for("update");
    for (const r of rows) {
      if (r.householdId === householdId) state.suggestions[r.id] = suggestionFromRow(r);
      else foreign.suggestions.add(r.id);
    }
  }
  return { state, foreign, unsharedAt };
}

function touchesForeign(m: Mutation, foreign: Foreign): boolean {
  const t = touchedIds(m);
  return (
    t.groceries.some((i) => foreign.groceries.has(i)) ||
    t.tasks.some((i) => foreign.tasks.has(i)) ||
    t.suggestions.some((i) => foreign.suggestions.has(i))
  );
}

async function writeTouched(
  tx: Tx,
  householdId: string,
  version: number,
  before: SyncState,
  state: SyncState,
  touched: ReturnType<typeof newTouched>,
  unsharedAt: Map<string, number | null>,
) {
  for (const id of touched.groceries) {
    const row = groceryToRow(state.groceries[id], householdId, version);
    await tx
      .insert(groceryItem)
      .values(row)
      .onConflictDoUpdate({
        target: groceryItem.id,
        set: row,
        setWhere: eq(groceryItem.householdId, householdId),
      });
  }
  for (const id of touched.tasks) {
    const was = before.tasks[id];
    const wentPrivate = was !== undefined && !was.private && state.tasks[id].private;
    const row = taskToRow(state.tasks[id], householdId, version, wentPrivate ? version : (unsharedAt.get(id) ?? null));
    await tx
      .insert(task)
      .values(row)
      .onConflictDoUpdate({ target: task.id, set: row, setWhere: eq(task.householdId, householdId) });
  }
  for (const id of touched.suggestions) {
    const row = suggestionToRow(state.suggestions[id], householdId, version);
    await tx
      .insert(suggestion)
      .values(row)
      .onConflictDoUpdate({
        target: suggestion.id,
        set: row,
        setWhere: eq(suggestion.householdId, householdId),
      });
  }
}

/** Household settings live in household.settings as { values, clock, version }. */
type StoredSettings = { values?: Settings["values"]; clock?: Settings["clock"]; version?: number };

export function storedSettings(raw: unknown): { settings: Settings; version: number } {
  const s = (raw ?? {}) as StoredSettings;
  return { settings: { values: s.values ?? {}, clock: s.clock ?? {} }, version: s.version ?? 0 };
}

async function loadSettings(tx: Tx, householdId: string): Promise<Settings> {
  const [row] = await tx.select({ settings: household.settings }).from(household).where(eq(household.id, householdId));
  return storedSettings(row?.settings).settings;
}

async function saveSettings(tx: Tx, householdId: string, settings: Settings, version: number) {
  const stored: StoredSettings = { values: settings.values, clock: settings.clock, version };
  await tx.update(household).set({ settings: stored }).where(eq(household.id, householdId));
}

type PurchaseChange =
  | { kind: "bought"; itemId: string; name: string; at: number }
  | { kind: "unticked"; itemId: string; at: number };

/** Ticked: a purchase. Unticked: maybe a mis-tap to take back. Anything else: nothing. */
function purchaseChange(before: SyncState, after: SyncState, itemId: string, at: number): PurchaseChange | null {
  const was = before.groceries[itemId];
  const now = after.groceries[itemId];
  if (!was || !now) return null;
  if (!was.checked && now.checked) return { kind: "bought", itemId, name: now.name, at };
  if (was.checked && !now.checked) return { kind: "unticked", itemId, at };
  return null;
}

/** Applied in order, so a tick and an untick in one batch cancel out. */
async function recordPurchases(tx: Tx, householdId: string, actorId: string | null, changes: PurchaseChange[]) {
  for (const c of changes) {
    if (c.kind === "bought") {
      const name = c.name.trim().replace(/\s+/g, " ");
      await tx.insert(groceryPurchase).values({
        householdId,
        itemId: c.itemId,
        nameKey: nameKey(name),
        name,
        boughtBy: actorId,
        boughtAt: new Date(c.at),
      });
    } else {
      await tx
        .delete(groceryPurchase)
        .where(
          and(
            eq(groceryPurchase.householdId, householdId),
            eq(groceryPurchase.itemId, c.itemId),
            gte(groceryPurchase.boughtAt, new Date(c.at - PURCHASE_UNDO_MS)),
          ),
        );
    }
  }
}

/**
 * Aisles that are known without the model (the household's memory or the list
 * of common items) are filled in as the item is saved, so most items arrive
 * already in their aisle. A person choosing an aisle is remembered for that
 * name. The rest are sorted in the background (sortUnsorted).
 */
async function fillKnownAisles(
  tx: Tx,
  householdId: string,
  state: SyncState,
  touched: ReturnType<typeof newTouched>,
  applied: Mutation[],
  now: number,
): Promise<SyncState> {
  for (const m of applied) {
    if (m.type !== "grocery.update" || !m.patch.category) continue;
    const item = state.groceries[m.itemId];
    if (item && touched.groceries.has(item.id) && item.category === m.patch.category) {
      await rememberAisle(tx, householdId, item.name, m.patch.category, "person", now);
    }
  }
  const unsorted = [...touched.groceries]
    .map((id) => state.groceries[id])
    .filter((g) => g && g.category === null && g.deletedAt === null);
  if (unsorted.length === 0) return state;
  if (!resolveSettings(await loadSettings(tx, householdId))["groceries.aisles"]) return state;
  const memory = await rememberedAisles(tx, householdId, unsorted.map((g) => nameKey(g.name)));
  let groceries = state.groceries;
  for (const g of unsorted) {
    const aisle = knownAisle(g.name, memory);
    if (aisle) groceries = { ...groceries, [g.id]: { ...g, category: aisle } };
  }
  return groceries === state.groceries ? state : { ...state, groceries };
}

async function recordHistory(tx: Tx, householdId: string, version: number, names: string[], now: number) {
  for (const name of names) {
    const key = nameKey(name);
    await tx
      .insert(groceryHistory)
      .values({ householdId, nameKey: key, name: name.trim(), useCount: 1, lastUsedAt: new Date(now), version })
      .onConflictDoUpdate({
        target: [groceryHistory.householdId, groceryHistory.nameKey],
        set: {
          name: name.trim(),
          useCount: sql`${groceryHistory.useCount} + 1`,
          lastUsedAt: new Date(now),
          version,
        },
        setWhere: and(eq(groceryHistory.householdId, householdId)),
      });
  }
}
