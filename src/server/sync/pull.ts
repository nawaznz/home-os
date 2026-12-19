import { and, eq, gt, isNull } from "drizzle-orm";
import type { PullResult } from "@/shared/sync/types";
import type { Db } from "../db/client";
import { groceryHistory, groceryItem, household, suggestion, task } from "../db/schema";
import { groceryFromRow, historyFromRow, suggestionFromRow, taskFromRow } from "./rows";
import { guestFromRow } from "../guest";
import { storedSettings } from "./push";
import { membersOf } from "../people";
import { renewalsOf } from "../renewals";
import { currentTrips } from "../trips";
import { resolveSettings } from "@/shared/settings";
import { type Audience, unsharedSince, visibleTasks } from "./visibility";

/**
 * Everything that changed after version `since`, read in one repeatable-read
 * snapshot so the version returned matches the rows returned. With since = 0 it
 * is a full copy without deleted rows.
 *
 * Private tasks, their edits and their deletion go only to their creator. The
 * other adult and the dashboard get only the ids of tasks they once saw that
 * have since gone private, so they can remove them.
 */
export async function pullChanges(
  db: Db,
  householdId: string,
  since: number,
  audience: Audience,
  now = Date.now(),
): Promise<PullResult> {
  return db.transaction(
    async (tx) => {
      const [home] = await tx
        .select({
          version: household.syncVersion,
          settings: household.settings,
          since: household.guestSince,
          pinHash: household.guestPinHash,
        })
        .from(household)
        .where(eq(household.id, householdId));
      if (!home) throw new Error("unknown household");
      const full = since <= 0;
      const stored = storedSettings(home.settings);
      const guest = guestFromRow(home, now);
      const members = await membersOf(tx, householdId);
      const trips = await currentTrips(tx, householdId, now);
      if (guest.on && audience.kind === "shared") {
        // Guest mode: no cars on the kitchen screen. Trips come only if the household lets it
        // announce them to guests (they are said, never shown).
        const s = resolveSettings(stored.settings);
        const speak = s["announce.enabled"] && !s["announce.silentInGuest"];
        return {
          members,
          trips: speak ? trips : [],
          renewals: [],
          version: home.version,
          full: true,
          groceries: [],
          tasks: [],
          suggestions: [],
          history: [],
          removedTaskIds: [],
          settings: stored.settings,
          guest,
        };
      }

      const groceryRows = await tx
        .select()
        .from(groceryItem)
        .where(
          and(
            eq(groceryItem.householdId, householdId),
            full ? isNull(groceryItem.deletedAt) : gt(groceryItem.version, since),
          ),
        );
      const taskRows = await tx
        .select()
        .from(task)
        .where(
          and(
            eq(task.householdId, householdId),
            visibleTasks(audience),
            full ? isNull(task.deletedAt) : gt(task.version, since),
          ),
        );
      const removedRows = full
        ? []
        : await tx
            .select({ id: task.id })
            .from(task)
            .where(and(eq(task.householdId, householdId), unsharedSince(audience, since)));
      const suggestionRows = await tx
        .select()
        .from(suggestion)
        .where(
          and(
            eq(suggestion.householdId, householdId),
            full ? isNull(suggestion.deletedAt) : gt(suggestion.version, since),
          ),
        );
      const historyRows = await tx
        .select()
        .from(groceryHistory)
        .where(
          and(
            eq(groceryHistory.householdId, householdId),
            full ? undefined : gt(groceryHistory.version, since),
          ),
        );

      return {
        version: home.version,
        full,
        groceries: groceryRows.map(groceryFromRow),
        tasks: taskRows.map(taskFromRow),
        suggestions: suggestionRows.map(suggestionFromRow),
        history: historyRows.map(historyFromRow),
        removedTaskIds: removedRows.map((r) => r.id),
        settings: full || stored.version > since ? stored.settings : null,
        guest,
        members,
        trips,
        renewals: await renewalsOf(tx, householdId),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
