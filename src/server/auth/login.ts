import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { appUser, session } from "../db/schema";
import { hashToken, newToken } from "./crypto";
import { hashPassword, passwordProblem, verifyPassword } from "./passwords";
import { hit, LIMITS, reset } from "./rate-limit";

export const SESSION_TTL_MS = 365 * 24 * 60 * 60_000;

export const normaliseUsername = (username: string) => username.trim().toLowerCase();

export type LoginResult =
  | { status: "ok"; token: string; userId: string; expiresAt: Date }
  | { status: "invalid" }
  | { status: "rate_limited" };

/**
 * Checks a username and password. Attempts are limited per username and per
 * network address. An unknown username takes as long as a wrong password and
 * gets the same answer. On success it returns a new session token; only the
 * token's hash is stored.
 */
export async function login(
  db: Db,
  rawUsername: string,
  password: string,
  ip: string,
  now = Date.now(),
): Promise<LoginResult> {
  const username = normaliseUsername(rawUsername);
  if (!(await hit(db, `login-ip:${ip}`, LIMITS.loginPerIp, now))) return { status: "rate_limited" };
  if (!(await hit(db, `login-user:${username}`, LIMITS.loginPerUsername, now))) return { status: "rate_limited" };

  const [user] = await db
    .select({ id: appUser.id, passwordHash: appUser.passwordHash })
    .from(appUser)
    .where(eq(appUser.username, username));
  const ok = await verifyPassword(user?.passwordHash ?? null, password);
  if (!user || !ok) return { status: "invalid" };

  await reset(db, `login-user:${username}`);
  const token = newToken();
  const expiresAt = new Date(now + SESSION_TTL_MS);
  await db.insert(session).values({ userId: user.id, tokenHash: hashToken(token), expiresAt });
  return { status: "ok", token, userId: user.id, expiresAt };
}

export type SetPasswordResult = { status: "ok"; sessionsEnded: number } | { status: "unknown_user" } | { status: "weak"; problem: string };

/** Sets a new password and signs that person out everywhere. Used by the admin script. */
export async function setPassword(db: Db, rawUsername: string, password: string): Promise<SetPasswordResult> {
  const problem = passwordProblem(password);
  if (problem) return { status: "weak", problem };
  const username = normaliseUsername(rawUsername);
  const passwordHash = await hashPassword(password);
  return db.transaction(async (tx) => {
    const [user] = await tx
      .update(appUser)
      .set({ passwordHash, passwordChangedAt: new Date() })
      .where(eq(appUser.username, username))
      .returning({ id: appUser.id });
    if (!user) return { status: "unknown_user" } as const;
    const ended = await tx.delete(session).where(eq(session.userId, user.id)).returning({ id: session.id });
    return { status: "ok", sessionsEnded: ended.length } as const;
  });
}
