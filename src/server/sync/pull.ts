import { and, eq, gt, isNull } from "drizzle-orm";
import type { PullResult } from "@/shared/sync/types";
import type { Db } from "../db/client";
import { groceryHistory, groceryItem, household, suggestion, task } from "../db/schema";
import { groceryFromRow, historyFromRow, suggestionFromRow, taskFromRow } from "./rows";

/**
 * Everything that changed after version `since`, read in one repeatable-read
 * snapshot so the version returned matches the rows returned. With since = 0 it
 * is a full copy without deleted rows.
 */
export async function pullChanges(db: Db, householdId: string, since: number): Promise<PullResult> {
  return db.transaction(
    async (tx) => {
      const [home] = await tx
        .select({ version: household.syncVersion })
        .from(household)
        .where(eq(household.id, householdId));
      if (!home) throw new Error("unknown household");
      const full = since <= 0;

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
        .where(and(eq(task.householdId, householdId), full ? isNull(task.deletedAt) : gt(task.version, since)));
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
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
