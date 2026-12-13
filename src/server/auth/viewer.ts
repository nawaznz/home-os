import { and, eq, gt, isNull } from "drizzle-orm";
import type { Member, Viewer } from "@/shared/sync/types";
import type { Db } from "../db/client";
import { appUser, device, session } from "../db/schema";
import { hashToken } from "./crypto";
import { SESSION_TTL_MS } from "./login";

export const SESSION_COOKIE = "hos_session";
export const DEVICE_COOKIE = "hos_device";
export const DEVICE_TTL_MS = 400 * 24 * 60 * 60_000;

/** How old a last-seen time can get before it is written again, to avoid a write on every request. */
const TOUCH_AFTER_MS = 60 * 60_000;

export type ResolvedViewer = Viewer & { renewSession?: { token: string; expiresAt: Date } };

async function membersOf(db: Db, householdId: string): Promise<Member[]> {
  const rows = await db
    .select({ id: appUser.id, name: appUser.name, colour: appUser.colour })
    .from(appUser)
    .where(eq(appUser.householdId, householdId))
    .orderBy(appUser.createdAt);
  return rows;
}

/** The signed-in adult or paired dashboard for a request's cookies, or null. */
export async function resolveViewer(
  db: Db,
  cookies: { session?: string; device?: string },
  now = Date.now(),
): Promise<ResolvedViewer | null> {
  if (cookies.session) {
    const [row] = await db
      .select({
        sessionId: session.id,
        expiresAt: session.expiresAt,
        lastSeenAt: session.lastSeenAt,
        userId: appUser.id,
        name: appUser.name,
        householdId: appUser.householdId,
      })
      .from(session)
      .innerJoin(appUser, eq(appUser.id, session.userId))
      .where(and(eq(session.tokenHash, hashToken(cookies.session)), gt(session.expiresAt, new Date(now))));
    if (row) {
      let renewSession: ResolvedViewer["renewSession"];
      if (now - row.lastSeenAt.getTime() > TOUCH_AFTER_MS) {
        // Sliding expiry: a session in use keeps going.
        const expiresAt = new Date(now + SESSION_TTL_MS);
        await db.update(session).set({ lastSeenAt: new Date(now), expiresAt }).where(eq(session.id, row.sessionId));
        renewSession = { token: cookies.session, expiresAt };
      }
      return {
        kind: "user",
        userId: row.userId,
        householdId: row.householdId,
        name: row.name,
        members: await membersOf(db, row.householdId),
        renewSession,
      };
    }
  }
  if (cookies.device) {
    const [row] = await db
      .select()
      .from(device)
      .where(and(eq(device.tokenHash, hashToken(cookies.device)), isNull(device.revokedAt)));
    if (row) {
      if (now - row.lastSeenAt.getTime() > TOUCH_AFTER_MS) {
        await db.update(device).set({ lastSeenAt: new Date(now) }).where(eq(device.id, row.id));
      }
      return {
        kind: "device",
        deviceId: row.id,
        householdId: row.householdId,
        name: row.name,
        members: await membersOf(db, row.householdId),
      };
    }
  }
  return null;
}

export async function endSession(db: Db, token: string) {
  await db.delete(session).where(eq(session.tokenHash, hashToken(token)));
}
