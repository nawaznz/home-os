import { createHash } from "node:crypto";
import { and, eq, gt, isNull, lt, ne, or } from "drizzle-orm";
import { ARRIVAL_KEY_PREFIX } from "@/shared/arrive";
import { hashToken, newToken } from "../auth/crypto";
import type { Db } from "../db/client";
import { appUser, arrivalKey, device } from "../db/schema";
import { householdSettings } from "../settings";
import { endTrip } from "./index";

/**
 * Arriving by home Wi-Fi. Each adult can make an arrival key (shown once,
 * stored only as a SHA-256 hash, one live key each). A phone automation calls
 * POST /api/arrive with it when the phone joins the home Wi-Fi. The key can do
 * one thing: end that adult's own trip as home, and only while a trip is out.
 *
 * The network check: the call must come from the public network the kitchen
 * screen was last seen on (the same IPv4 address, or the same IPv6 /64). The
 * kitchen screen's network is kept only as a hash, and only for its device
 * row; a phone's address is never kept. A household can turn the check off.
 */

/** How recently the kitchen screen must have been seen on a network for it to count as home. */
const KITCHEN_SEEN_MS = 6 * 60 * 60_000;
/** How often a device's network is written when it hasn't changed. */
const NETWORK_TOUCH_MS = 10 * 60_000;
const TOUCH_EVERY_MS = 10 * 60_000;

export const looksLikeArrivalKey = (key: string) => key.startsWith(ARRIVAL_KEY_PREFIX) && /^[A-Za-z0-9_-]{40,80}$/.test(key);

/**
 * The network an address belongs to, for comparing a phone with the kitchen
 * screen: the whole address for IPv4, the first 64 bits for IPv6 (devices on
 * one home network share that prefix but not their full addresses). Null if
 * it isn't an address.
 */
export function networkOf(ip: string): string | null {
  const s = ip.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const v4 = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (v4) return v4.slice(1).every((n) => Number(n) <= 255) ? `v4:${v4.slice(1).map(Number).join(".")}` : null;
  if (!/^[0-9a-f:]+$/.test(s) || !s.includes(":") || (s.match(/::/g)?.length ?? 0) > 1) return null;
  const [head, tail] = s.includes("::") ? s.split("::") : [s, null];
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  const groups = tail === null ? a : [...a, ...Array(8 - a.length - b.length).fill("0"), ...b];
  if (groups.length !== 8 || groups.some((g) => g.length === 0 || g.length > 4)) return null;
  return `v6:${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}`;
}

export const networkHash = (network: string) => createHash("sha256").update(`home-os network\n${network}`).digest("hex");

/** Notes the network a paired screen is on (from its own requests), at most every ten minutes when unchanged. */
export async function recordDeviceNetwork(db: Db, deviceId: string, ip: string, now = Date.now()): Promise<void> {
  const network = networkOf(ip);
  if (!network) return;
  const hash = networkHash(network);
  await db
    .update(device)
    .set({ networkHash: hash, networkSeenAt: new Date(now) })
    .where(
      and(
        eq(device.id, deviceId),
        or(isNull(device.networkHash), ne(device.networkHash, hash), isNull(device.networkSeenAt), lt(device.networkSeenAt, new Date(now - NETWORK_TOUCH_MS))),
      ),
    );
}

/** Whether `ip` is on the network a paired screen of this household was seen on lately. */
export async function onHomeNetwork(db: Db, householdId: string, ip: string, now = Date.now()): Promise<boolean> {
  const network = networkOf(ip);
  if (!network) return false;
  const [row] = await db
    .select({ id: device.id })
    .from(device)
    .where(
      and(
        eq(device.householdId, householdId),
        isNull(device.revokedAt),
        eq(device.networkHash, networkHash(network)),
        gt(device.networkSeenAt, new Date(now - KITCHEN_SEEN_MS)),
      ),
    );
  return !!row;
}

export type ArrivalKeyStatus = { key: { createdAt: string; lastUsedAt: string | null } | null };

/** Makes a new key for this adult, turning off any old one. Returns the key itself, the only time it exists. */
export async function createArrivalKey(db: Db, adult: { userId: string; householdId: string }, now = Date.now()): Promise<string> {
  const key = ARRIVAL_KEY_PREFIX + newToken();
  await db.transaction(async (tx) => {
    await tx
      .update(arrivalKey)
      .set({ revokedAt: new Date(now) })
      .where(and(eq(arrivalKey.userId, adult.userId), isNull(arrivalKey.revokedAt)));
    await tx.insert(arrivalKey).values({ householdId: adult.householdId, userId: adult.userId, tokenHash: hashToken(key), createdAt: new Date(now) });
  });
  return key;
}

export async function arrivalKeyStatus(db: Db, userId: string): Promise<ArrivalKeyStatus> {
  const [row] = await db
    .select()
    .from(arrivalKey)
    .where(and(eq(arrivalKey.userId, userId), isNull(arrivalKey.revokedAt)));
  return row ? { key: { createdAt: row.createdAt.toISOString(), lastUsedAt: row.lastUsedAt?.toISOString() ?? null } } : { key: null };
}

export async function revokeArrivalKey(db: Db, userId: string, now = Date.now()): Promise<void> {
  await db
    .update(arrivalKey)
    .set({ revokedAt: new Date(now) })
    .where(and(eq(arrivalKey.userId, userId), isNull(arrivalKey.revokedAt)));
}

/** Who a key belongs to, or null if it is unknown or turned off. Only /api/arrive calls this. */
export async function arrivalKeyOwner(db: Db, key: string, now = Date.now()): Promise<{ userId: string; householdId: string } | null> {
  if (!looksLikeArrivalKey(key)) return null;
  const [row] = await db
    .select({ id: arrivalKey.id, userId: arrivalKey.userId, householdId: appUser.householdId, lastUsedAt: arrivalKey.lastUsedAt })
    .from(arrivalKey)
    .innerJoin(appUser, eq(appUser.id, arrivalKey.userId))
    .where(and(eq(arrivalKey.tokenHash, hashToken(key)), isNull(arrivalKey.revokedAt)));
  if (!row || row.householdId === null) return null;
  if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
    await db.update(arrivalKey).set({ lastUsedAt: new Date(now) }).where(eq(arrivalKey.id, row.id));
  }
  return { userId: row.userId, householdId: row.householdId };
}

export type ArriveResult = "arrived" | "no_trip" | "not_home_network" | "bad_key";

/**
 * The phone joined a Wi-Fi network and called with its key. Ends the adult's
 * trip as home if one is out and the call came from home; otherwise changes nothing.
 */
export async function arriveByKey(db: Db, key: string, ip: string, now = Date.now()): Promise<ArriveResult> {
  const owner = await arrivalKeyOwner(db, key, now);
  if (!owner) return "bad_key";
  if ((await householdSettings(db, owner.householdId))["arrive.sameNetwork"] && !(await onHomeNetwork(db, owner.householdId, ip, now))) {
    return "not_home_network";
  }
  return (await endTrip(db, owner, "home", now)) ? "arrived" : "no_trip";
}
