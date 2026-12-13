import { eq } from "drizzle-orm";
import { normaliseUsername } from "./auth/login";
import { hashPassword, passwordProblem } from "./auth/passwords";
import type { Db } from "./db/client";
import { appUser, household } from "./db/schema";

export type MemberSpec = { name: string; username: string; password: string };

const MAX_MEMBERS = 2;

/**
 * Reads MEMBER_1_NAME, MEMBER_1_USERNAME, MEMBER_1_PASSWORD and the same for
 * MEMBER_2. Separate variables, so a password can contain any character.
 */
export function membersFromEnv(env: Record<string, string | undefined> = process.env): MemberSpec[] {
  const members: MemberSpec[] = [];
  for (let i = 1; i <= MAX_MEMBERS; i++) {
    const name = env[`MEMBER_${i}_NAME`]?.trim();
    const username = env[`MEMBER_${i}_USERNAME`]?.trim();
    const password = env[`MEMBER_${i}_PASSWORD`] ?? "";
    if (!name && !username) continue;
    if (!name || !username) throw new Error(`MEMBER_${i}_NAME and MEMBER_${i}_USERNAME must both be set`);
    if (!/^[a-z0-9._-]{2,40}$/i.test(username)) {
      throw new Error(`MEMBER_${i}_USERNAME may use letters, digits, dot, dash and underscore (2 to 40)`);
    }
    members.push({ name, username: normaliseUsername(username), password });
  }
  return members;
}

const COLOURS = ["#2f6f62", "#b0573a"];

/**
 * Makes sure the one household and its members exist. Safe on every deploy:
 * a new member is created with their initial password; an existing member keeps
 * the password they have (so a reset is never undone by a redeploy), and only
 * their display name is updated. Nobody is deleted.
 */
export async function ensureHousehold(db: Db, name: string, members: MemberSpec[]) {
  let [home] = await db.select().from(household).limit(1);
  if (!home) [home] = await db.insert(household).values({ name }).returning();
  else if (home.name !== name) await db.update(household).set({ name }).where(eq(household.id, home.id));

  const created: string[] = [];
  for (const [i, m] of members.entries()) {
    const [existing] = await db.select({ id: appUser.id }).from(appUser).where(eq(appUser.username, m.username));
    if (existing) {
      await db.update(appUser).set({ name: m.name }).where(eq(appUser.id, existing.id));
      continue;
    }
    const problem = passwordProblem(m.password);
    if (problem) throw new Error(`MEMBER_${i + 1}_PASSWORD ${problem}`);
    await db.insert(appUser).values({
      householdId: home.id,
      name: m.name,
      username: m.username,
      passwordHash: await hashPassword(m.password),
      colour: COLOURS[i] ?? null,
    });
    created.push(m.username);
  }
  return { householdId: home.id, created };
}
