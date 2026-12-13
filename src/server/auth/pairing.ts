import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { device, pairingCode } from "../db/schema";
import { hashCode, hashToken, newCode, newToken } from "./crypto";
import { hit, LIMITS } from "./rate-limit";
import { DEVICE_TTL_MS } from "./viewer";

export const PAIRING_TTL_MS = 10 * 60_000;

/** A signed-in adult makes a code to type into the dashboard. Earlier unused codes stop working. */
export async function createPairingCode(db: Db, householdId: string, userId: string, now = Date.now()) {
  const code = newCode();
  await db.transaction(async (tx) => {
    await tx
      .update(pairingCode)
      .set({ usedAt: new Date(now) })
      .where(and(eq(pairingCode.householdId, householdId), isNull(pairingCode.usedAt)));
    await tx.insert(pairingCode).values({
      householdId,
      createdBy: userId,
      codeHash: hashCode("pair", "", code),
      expiresAt: new Date(now + PAIRING_TTL_MS),
    });
  });
  return { code, expiresAt: new Date(now + PAIRING_TTL_MS) };
}

export type ClaimResult =
  | { status: "ok"; token: string; expiresAt: Date }
  | { status: "invalid" }
  | { status: "rate_limited" };

/** The dashboard exchanges a code for a long-lived device token. Codes are single use. */
export async function claimPairingCode(
  db: Db,
  code: string,
  deviceName: string,
  ip: string,
  now = Date.now(),
): Promise<ClaimResult> {
  if (!(await hit(db, `pair-ip:${ip}`, LIMITS.pairPerIp, now))) return { status: "rate_limited" };
  if (!/^\d{6}$/.test(code)) return { status: "invalid" };
  const [claimed] = await db
    .update(pairingCode)
    .set({ usedAt: new Date(now) })
    .where(
      and(
        eq(pairingCode.codeHash, hashCode("pair", "", code)),
        isNull(pairingCode.usedAt),
        gt(pairingCode.expiresAt, new Date(now)),
      ),
    )
    .returning({ householdId: pairingCode.householdId });
  if (!claimed) return { status: "invalid" };

  const token = newToken();
  await db.insert(device).values({
    householdId: claimed.householdId,
    kind: "dashboard",
    name: deviceName.trim().slice(0, 60) || "Dashboard",
    tokenHash: hashToken(token),
  });
  return { status: "ok", token, expiresAt: new Date(now + DEVICE_TTL_MS) };
}

export async function listDevices(db: Db, householdId: string) {
  return db
    .select({ id: device.id, name: device.name, kind: device.kind, lastSeenAt: device.lastSeenAt, createdAt: device.createdAt })
    .from(device)
    .where(and(eq(device.householdId, householdId), isNull(device.revokedAt)))
    .orderBy(desc(device.createdAt));
}

export async function revokeDevice(db: Db, householdId: string, deviceId: string, now = Date.now()) {
  await db
    .update(device)
    .set({ revokedAt: new Date(now) })
    .where(and(eq(device.id, deviceId), eq(device.householdId, householdId)));
}
