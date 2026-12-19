import { and, asc, eq } from "drizzle-orm";
import { dueStage, MAX_RENEWALS, noticeText, RENEWALS_URL, type Renewal } from "@/shared/renewals";
import { homeDate } from "@/shared/time";
import type { Db } from "./db/client";
import { appUser, household, personProfile, renewal, renewalNotice } from "./db/schema";
import { logSafely } from "./log";
import { pushTo, type PushOptions } from "./push";
import { householdSettings } from "./settings";
import { bumpHousehold } from "./sync/bump";

/**
 * Renewals for one household: saved by the adults' phones through
 * /api/renewals, sent whole with every pull (never to the kitchen screen in
 * guest mode), and reminded by the minute timer.
 */

type Reader = Pick<Db, "select">;
type Who = { userId: string; householdId: string };

export type RenewalInput = Omit<Renewal, "id">;
export type ChangeResult = "ok" | "not_found" | "moved" | "full" | "bad_owner";

function fromRow(r: typeof renewal.$inferSelect): Renewal {
  return { id: r.id, name: r.name, dueOn: r.dueOn, repeatMonths: r.repeatMonths, owner: r.owner, note: r.note };
}

export async function renewalsOf(db: Reader, householdId: string): Promise<Renewal[]> {
  const rows = await db.select().from(renewal).where(eq(renewal.householdId, householdId)).orderBy(asc(renewal.dueOn), asc(renewal.name));
  return rows.map(fromRow);
}

/** "both", or one of this household's adults. */
async function ownerOk(db: Reader, householdId: string, owner: string): Promise<boolean> {
  if (owner === "both") return true;
  const [u] = await db.select({ id: appUser.id }).from(appUser).where(and(eq(appUser.id, owner), eq(appUser.householdId, householdId)));
  return !!u;
}

const mine = (who: Who, id: string) => and(eq(renewal.id, id), eq(renewal.householdId, who.householdId));

export async function addRenewal(db: Db, who: Who, input: RenewalInput, now = Date.now()): Promise<{ result: ChangeResult; id?: string }> {
  if (!(await ownerOk(db, who.householdId, input.owner))) return { result: "bad_owner" };
  return db.transaction(async (tx) => {
    // Locks the household row, so two adds at once can't pass the limit together.
    await bumpHousehold(tx, who.householdId);
    const count = (await tx.select({ id: renewal.id }).from(renewal).where(eq(renewal.householdId, who.householdId))).length;
    if (count >= MAX_RENEWALS) return { result: "full" as const };
    const [row] = await tx
      .insert(renewal)
      .values({ householdId: who.householdId, ...input, createdBy: who.userId, createdAt: new Date(now), updatedAt: new Date(now) })
      .returning({ id: renewal.id });
    return { result: "ok" as const, id: row.id };
  });
}

export async function editRenewal(db: Db, who: Who, id: string, input: RenewalInput, now = Date.now()): Promise<ChangeResult> {
  if (!(await ownerOk(db, who.householdId, input.owner))) return "bad_owner";
  return db.transaction(async (tx) => {
    const done = await tx.update(renewal).set({ ...input, updatedAt: new Date(now) }).where(mine(who, id)).returning({ id: renewal.id });
    if (done.length === 0) return "not_found";
    await bumpHousehold(tx, who.householdId);
    return "ok";
  });
}

/**
 * "Renewed" (and its Undo): moves the due date from `from` to `to`, only if it
 * is still `from`, so two adults tapping Renewed at once move it once.
 */
export async function moveRenewal(db: Db, who: Who, id: string, from: string, to: string, now = Date.now()): Promise<ChangeResult> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ dueOn: renewal.dueOn }).from(renewal).where(mine(who, id)).for("update");
    if (!row) return "not_found";
    if (row.dueOn !== from) return "moved";
    await tx.update(renewal).set({ dueOn: to, updatedAt: new Date(now) }).where(mine(who, id));
    await bumpHousehold(tx, who.householdId);
    return "ok";
  });
}

export async function deleteRenewal(db: Db, who: Who, id: string): Promise<ChangeResult> {
  return db.transaction(async (tx) => {
    const done = await tx.delete(renewal).where(mine(who, id)).returning({ id: renewal.id });
    if (done.length === 0) return "not_found";
    await bumpHousehold(tx, who.householdId);
    return "ok";
  });
}

/** Whether this adult wants renewal reminders (on unless they turned them off). */
export async function pushRenewalsWanted(db: Reader, userId: string): Promise<boolean> {
  const [row] = await db.select({ on: personProfile.pushRenewals }).from(personProfile).where(eq(personProfile.userId, userId));
  return row?.on ?? true;
}

export async function setPushRenewals(db: Db, who: Who, on: boolean) {
  await db
    .insert(personProfile)
    .values({ userId: who.userId, householdId: who.householdId, pushRenewals: on })
    .onConflictDoUpdate({ target: personProfile.userId, set: { pushRenewals: on, updatedAt: new Date() } });
}

/** A reminder may wait until the end of its day, so it lives that long. */
const TTL_SECONDS = 12 * 60 * 60;

/**
 * Sends every renewal reminder that is due now: a week before, the day before,
 * on the day, and once three days after (src/shared/renewals.ts), at 9 am or
 * when quiet hours end. Each goes to the owner, or both adults for "both",
 * unless they turned renewal reminders off. Run each minute (timer.ts).
 */
export async function sendRenewalNotices(db: Db, now = Date.now(), opts: PushOptions = {}): Promise<number> {
  let total = 0;
  for (const { id } of await db.select({ id: household.id }).from(household)) {
    try {
      total += await noticesFor(db, id, now, opts);
    } catch (err) {
      logSafely("renewal notice failed", err);
    }
  }
  return total;
}

async function noticesFor(db: Db, householdId: string, now: number, opts: PushOptions): Promise<number> {
  const list = await renewalsOf(db, householdId);
  if (list.length === 0) return 0;
  const s = await householdSettings(db, householdId);
  const due = list.flatMap((r) => {
    const stage = dueStage(r, now, s["announce.quietStart"], s["announce.quietEnd"]);
    return stage ? [{ r, stage }] : [];
  });
  if (due.length === 0) return 0;
  const adults = await db
    .select({ id: appUser.id, wants: personProfile.pushRenewals })
    .from(appUser)
    .leftJoin(personProfile, eq(personProfile.userId, appUser.id))
    .where(eq(appUser.householdId, householdId));
  const wanting = new Set(adults.filter((a) => a.wants !== false).map((a) => a.id));
  let sent = 0;
  for (const { r, stage } of due) {
    const to = (r.owner === "both" ? [...wanting] : [r.owner]).filter((u) => wanting.has(u));
    if (to.length === 0) continue;
    const claimed = await db
      .insert(renewalNotice)
      .values({ renewalId: r.id, dueOn: r.dueOn, stage, sentAt: new Date(now) })
      .onConflictDoNothing()
      .returning({ stage: renewalNotice.stage });
    if (claimed.length === 0) continue;
    const words = noticeText(r, stage, homeDate(now));
    const result = await pushTo(db, to, { ...words, url: RENEWALS_URL, tag: `renewal-${r.id}` }, TTL_SECONDS, opts);
    // Nothing got through: give the claim back, so the next minute tries again (until the day ends).
    if (result.sent === 0) {
      await db
        .delete(renewalNotice)
        .where(and(eq(renewalNotice.renewalId, r.id), eq(renewalNotice.dueOn, r.dueOn), eq(renewalNotice.stage, stage)));
    }
    sent += result.sent;
  }
  if (sent > 0) console.log(`renewal notices: ${sent} sent`);
  return sent;
}
