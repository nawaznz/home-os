import { eq } from "drizzle-orm";
import { resolveSettings, type SettingValues } from "@/shared/settings";
import type { Db } from "./db/client";
import { household } from "./db/schema";
import { storedSettings } from "./sync/push";

/** The household's settings with defaults filled in. */
export async function householdSettings(db: Db, householdId: string): Promise<SettingValues> {
  const [row] = await db.select({ settings: household.settings }).from(household).where(eq(household.id, householdId));
  return resolveSettings(storedSettings(row?.settings).settings);
}
