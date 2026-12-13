import { eq } from "drizzle-orm";
import type { Db } from "./db/client";
import { appUser, household } from "./db/schema";

export type MemberSpec = { name: string; email: string };

/** Parses "Name <email>, Name <email>". */
export function parseMembers(value: string): MemberSpec[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const match = /^(.+?)\s*<([^>]+)>$/.exec(part);
      if (!match) throw new Error(`HOUSEHOLD_MEMBERS entry is not "Name <email>": ${part}`);
      return { name: match[1].trim(), email: match[2].trim().toLowerCase() };
    });
}

const COLOURS = ["#2f6f62", "#b0573a"];

/**
 * Makes sure the one household and its members exist. Safe to run on every deploy:
 * it adds missing members and updates names, and never deletes anyone.
 */
export async function ensureHousehold(db: Db, name: string, members: MemberSpec[]) {
  let [home] = await db.select().from(household).limit(1);
  if (!home) [home] = await db.insert(household).values({ name }).returning();
  else if (home.name !== name) await db.update(household).set({ name }).where(eq(household.id, home.id));

  for (const [i, m] of members.entries()) {
    await db
      .insert(appUser)
      .values({ householdId: home.id, name: m.name, email: m.email, colour: COLOURS[i] ?? null })
      .onConflictDoUpdate({ target: appUser.email, set: { name: m.name } });
  }
  return home.id;
}
