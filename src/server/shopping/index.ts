import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { itemKey } from "@/shared/item-name";
import { resolveSettings, type SettingValues } from "@/shared/settings";
import {
  CATCH_UP_MS,
  comingWeek,
  missingFrom,
  nextReminder,
  reminderDue,
  reminderMessage,
  shopHappened,
  usualNow,
  weekOf,
  type Purchase,
  type ReminderKind,
  type Usual,
  type UsualResponse,
} from "@/shared/shopping";
import type { Viewer } from "@/shared/sync/types";
import { homeDate } from "@/shared/time";
import type { Db } from "../db/client";
import { appUser, groceryChoice, groceryItem, groceryPurchase, household, personProfile, pushSubscription, shopReminder } from "../db/schema";
import { logSafely } from "../log";
import { pushTo, vapidConfig, type PushOptions } from "../push";
import { SYNC_CHANNEL, storedSettings } from "../sync/push";
import { timerCheckedAt } from "./heartbeat";

/**
 * Smart groceries on the server: the usual items for the coming shop (the
 * rules are in src/shared/shopping.ts), the household's "Not this week" and
 * "Stop suggesting", and sending the reminders. Nothing here logs an item.
 */

/** How far back the buying rhythm is learned from. */
const HISTORY_MS = 400 * 86_400_000;

type Loaded = { settings: SettingValues; purchases: Purchase[]; usual: Usual[]; stopped: { key: string; name: string }[]; shopped: boolean };

async function load(db: Db, householdId: string, now: number): Promise<Loaded> {
  const [home] = await db.select({ settings: household.settings }).from(household).where(eq(household.id, householdId));
  const settings = resolveSettings(storedSettings(home?.settings).settings);
  const rows = await db
    .select({ name: groceryPurchase.name, at: groceryPurchase.boughtAt })
    .from(groceryPurchase)
    .where(and(eq(groceryPurchase.householdId, householdId), gte(groceryPurchase.boughtAt, new Date(now - HISTORY_MS))))
    .orderBy(asc(groceryPurchase.boughtAt));
  const purchases = rows.map((r) => ({ name: r.name, at: r.at.getTime() }));
  const choices = await db.select().from(groceryChoice).where(eq(groceryChoice.householdId, householdId)).orderBy(asc(groceryChoice.name));
  const coming = comingWeek(purchases, now);
  const hidden = new Set(choices.filter((c) => c.stopped || c.skipWeek === coming).map((c) => c.itemKey));
  return {
    settings,
    purchases,
    usual: usualNow(purchases, settings["shop.day"], now).filter((u) => !hidden.has(u.key)),
    stopped: choices.filter((c) => c.stopped).map((c) => ({ key: c.itemKey, name: c.name })),
    shopped: shopHappened(purchases, weekOf(homeDate(now))) !== null,
  };
}

async function openNames(db: Db, householdId: string): Promise<string[]> {
  const rows = await db
    .select({ name: groceryItem.name })
    .from(groceryItem)
    .where(and(eq(groceryItem.householdId, householdId), eq(groceryItem.checked, false), isNull(groceryItem.deletedAt)));
  return rows.map((r) => r.name);
}

export async function usualFor(db: Db, viewer: Viewer, now = Date.now()): Promise<UsualResponse> {
  const { settings, usual, stopped, shopped } = await load(db, viewer.householdId, now);
  if (viewer.kind !== "user") return { usual, stopped: [], shopped };
  const sent = await db
    .select()
    .from(shopReminder)
    .where(eq(shopReminder.householdId, viewer.householdId))
    .orderBy(desc(shopReminder.sentAt))
    .limit(4);
  const next = nextReminder(now, settings, shopped, sent.map((r) => `${r.kind}|${r.day}`));
  const wanting = await adultsWanting(db, viewer.householdId);
  const to = vapidConfig() ? wanting.filter((a) => a.phones > 0).map((a) => a.name) : [];
  return {
    usual,
    stopped,
    shopped,
    reminders: {
      next: next && { kind: next.kind, at: next.at },
      mine: wanting.some((a) => a.id === viewer.userId),
      to,
      checkedAt: timerCheckedAt(),
      last: sent[0] ? { kind: sent[0].kind as ReminderKind, at: sent[0].sentAt.getTime() } : null,
    },
  };
}

/** The adults who want shopping reminders, with how many browsers each has notifications on in. */
async function adultsWanting(db: Db, householdId: string) {
  const adults = await db
    .select({ id: appUser.id, name: appUser.name, wants: personProfile.pushShopping })
    .from(appUser)
    .leftJoin(personProfile, eq(personProfile.userId, appUser.id))
    .where(eq(appUser.householdId, householdId))
    .orderBy(appUser.createdAt, appUser.username);
  const wanting = adults.filter((a) => a.wants !== false);
  if (wanting.length === 0) return [];
  const subs = await db
    .select({ userId: pushSubscription.userId })
    .from(pushSubscription)
    .where(inArray(pushSubscription.userId, wanting.map((a) => a.id)));
  return wanting.map((a) => ({ id: a.id, name: a.name, phones: subs.filter((s) => s.userId === a.id).length }));
}

/** "Not this week", "Stop suggesting", or suggest again. For the whole household; every device is told. */
export async function choose(db: Db, householdId: string, action: "skip" | "stop" | "resume", name: string, now = Date.now()) {
  const key = itemKey(name);
  await db.transaction(async (tx) => {
    if (action === "resume") {
      await tx.delete(groceryChoice).where(and(eq(groceryChoice.householdId, householdId), eq(groceryChoice.itemKey, key)));
    } else {
      const set =
        action === "stop"
          ? { name, stopped: true, updatedAt: new Date(now) }
          : { name, skipWeek: comingWeek((await load(db, householdId, now)).purchases, now), updatedAt: new Date(now) };
      await tx
        .insert(groceryChoice)
        .values({ householdId, itemKey: key, ...set })
        .onConflictDoUpdate({ target: [groceryChoice.householdId, groceryChoice.itemKey], set });
    }
    // Version -1: something outside the sync engine changed (as for calendars).
    await tx.execute(sql`select pg_notify(${SYNC_CHANNEL}, ${JSON.stringify({ householdId, version: -1, onlyUser: null })})`);
  });
}

/** Where a tap on a reminder goes. */
const URL = "/?tab=groceries";

/**
 * Sends the reminder that is due, if any, for every household. Run each
 * minute (timer.ts). The row in shop_reminder is claimed first, so a restart,
 * or two servers during a deploy, can't send twice. If no push got through and
 * some failed, the claim is given back and the next minute tries again, until
 * the catch-up window closes.
 */
export async function sendDueReminders(db: Db, now = Date.now(), opts: PushOptions = {}): Promise<number> {
  let total = 0;
  for (const { id } of await db.select({ id: household.id }).from(household)) {
    try {
      total += await sendForHousehold(db, id, now, opts);
    } catch (err) {
      logSafely("shopping reminder failed", err);
    }
  }
  return total;
}

async function sendForHousehold(db: Db, householdId: string, now: number, opts: PushOptions): Promise<number> {
  const { settings, usual, shopped } = await load(db, householdId, now);
  const open = await openNames(db, householdId);
  const missing = missingFrom(usual, open).length;
  const due = reminderDue(now, settings, { shopped, open: open.length, missing });
  if (!due) return 0;
  const to = (await adultsWanting(db, householdId)).filter((a) => a.phones > 0).map((a) => a.id);
  if (to.length === 0) return 0;
  const row = { householdId, kind: due.kind, day: due.day };
  const claimed = await db.insert(shopReminder).values({ ...row, sentAt: new Date(now) }).onConflictDoNothing().returning({ day: shopReminder.day });
  if (claimed.length === 0) return 0;
  const message = { ...reminderMessage(due.kind, settings["shop.day"], open.length, missing), url: URL, tag: "shopping" };
  const { sent, failed } = await pushTo(db, to, message, CATCH_UP_MS / 1000, opts);
  if (sent === 0) {
    await db.delete(shopReminder).where(and(eq(shopReminder.householdId, householdId), eq(shopReminder.kind, due.kind), eq(shopReminder.day, due.day)));
  }
  console.log(`shopping reminder ${due.kind}: ${sent} sent, ${failed} failed`);
  return sent;
}

/** Sends this adult the Thursday message as it would read now, marked as a test. Returns how many phones it reached. */
export async function sendTestReminder(db: Db, viewer: { userId: string; householdId: string }, now = Date.now(), opts: PushOptions = {}) {
  const { settings, usual } = await load(db, viewer.householdId, now);
  const open = await openNames(db, viewer.householdId);
  const m = reminderMessage("thursday", settings["shop.day"], open.length, missingFrom(usual, open).length);
  return (await pushTo(db, [viewer.userId], { title: `Test: ${m.title}`, body: m.body, url: URL, tag: "shopping-test" }, 60, opts)).sent;
}
