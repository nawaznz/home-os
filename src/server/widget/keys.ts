import { and, eq, isNull, lt, or } from "drizzle-orm";
import { WIDGET_KEY_PREFIX } from "@/shared/widget";
import { hashToken, newToken } from "../auth/crypto";
import type { Db } from "../db/client";
import { appUser, widgetToken } from "../db/schema";

/**
 * Personal widget keys. A key is shown once, stored only as a SHA-256 hash, and
 * is good for one thing: reading that adult's widget feed. Nothing else in the
 * app looks keys up (a test checks only the feed route imports `widgetKeyOwner`),
 * so a key can't sign in, sync or change anything. One live key per adult:
 * making a new one turns the old one off.
 */

export type WidgetKeyStatus = {
  key: { createdAt: string; lastUsedAt: string | null; includePrivate: boolean } | null;
};

export type WidgetKeyOwner = {
  keyId: string;
  userId: string;
  householdId: string;
  includePrivate: boolean;
};

/** How often "last used" is written: widgets refresh often, and the date only needs to be roughly right. */
const TOUCH_EVERY_MS = 10 * 60_000;

export const looksLikeWidgetKey = (key: string) => key.startsWith(WIDGET_KEY_PREFIX) && /^[A-Za-z0-9_-]{40,80}$/.test(key);

/** Makes a new key for this adult, turning off any old one. Returns the key itself, the only time it exists. */
export async function createWidgetKey(
  db: Db,
  adult: { userId: string; householdId: string },
  now = Date.now(),
): Promise<string> {
  const key = WIDGET_KEY_PREFIX + newToken();
  await db.transaction(async (tx) => {
    const [live] = await tx
      .select({ includePrivate: widgetToken.includePrivate })
      .from(widgetToken)
      .where(and(eq(widgetToken.userId, adult.userId), isNull(widgetToken.revokedAt)));
    await tx
      .update(widgetToken)
      .set({ revokedAt: new Date(now) })
      .where(and(eq(widgetToken.userId, adult.userId), isNull(widgetToken.revokedAt)));
    await tx.insert(widgetToken).values({
      householdId: adult.householdId,
      userId: adult.userId,
      tokenHash: hashToken(key),
      // A replacement keeps the choice made for the old key.
      includePrivate: live?.includePrivate ?? false,
      createdAt: new Date(now),
    });
  });
  return key;
}

export async function widgetKeyStatus(db: Db, userId: string): Promise<WidgetKeyStatus> {
  const [row] = await db
    .select()
    .from(widgetToken)
    .where(and(eq(widgetToken.userId, userId), isNull(widgetToken.revokedAt)));
  if (!row) return { key: null };
  return {
    key: {
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      includePrivate: row.includePrivate,
    },
  };
}

/** Turns this adult's key off at once. */
export async function revokeWidgetKey(db: Db, userId: string, now = Date.now()): Promise<void> {
  await db
    .update(widgetToken)
    .set({ revokedAt: new Date(now) })
    .where(and(eq(widgetToken.userId, userId), isNull(widgetToken.revokedAt)));
}

/** Whether the live key shows the adult's own private tasks. False when there is no live key. */
export async function setWidgetPrivate(db: Db, userId: string, includePrivate: boolean): Promise<boolean> {
  const rows = await db
    .update(widgetToken)
    .set({ includePrivate })
    .where(and(eq(widgetToken.userId, userId), isNull(widgetToken.revokedAt)))
    .returning({ id: widgetToken.id });
  return rows.length > 0;
}

/**
 * Who a key belongs to, or null if it is unknown or turned off. Only the feed
 * route calls this. "Last used" is written at most every ten minutes.
 */
export async function widgetKeyOwner(db: Db, key: string, now = Date.now()): Promise<WidgetKeyOwner | null> {
  if (!looksLikeWidgetKey(key)) return null;
  const [row] = await db
    .select({
      keyId: widgetToken.id,
      userId: widgetToken.userId,
      householdId: appUser.householdId,
      includePrivate: widgetToken.includePrivate,
      lastUsedAt: widgetToken.lastUsedAt,
    })
    .from(widgetToken)
    .innerJoin(appUser, eq(appUser.id, widgetToken.userId))
    .where(and(eq(widgetToken.tokenHash, hashToken(key)), isNull(widgetToken.revokedAt)));
  if (!row || row.householdId === null) return null;
  if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
    await db
      .update(widgetToken)
      .set({ lastUsedAt: new Date(now) })
      .where(
        and(
          eq(widgetToken.id, row.keyId),
          or(isNull(widgetToken.lastUsedAt), lt(widgetToken.lastUsedAt, new Date(now - TOUCH_EVERY_MS))),
        ),
      );
  }
  return { keyId: row.keyId, userId: row.userId, householdId: row.householdId, includePrivate: row.includePrivate };
}
