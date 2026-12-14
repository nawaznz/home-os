import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { household } from "../db/schema";
import { SYNC_CHANNEL } from "./push";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Moves the household's version on and tells every device, so they pull. For
 * changes outside the lists (trips, people's cars and photos) that ride along
 * with every pull. Call inside the transaction that makes the change.
 */
export async function bumpHousehold(tx: Tx | Db, householdId: string): Promise<number> {
  const [bumped] = await tx
    .update(household)
    .set({ syncVersion: sql`${household.syncVersion} + 1` })
    .where(eq(household.id, householdId))
    .returning({ version: household.syncVersion });
  await tx.execute(
    sql`select pg_notify(${SYNC_CHANNEL}, ${JSON.stringify({ householdId, version: bumped.version, onlyUser: null })})`,
  );
  return bumped.version;
}
