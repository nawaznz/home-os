import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { appUser, loginCode, session } from "../db/schema";
import { hashCode, hashToken, newCode, newToken, sameHash } from "./crypto";
import { hit, LIMITS, MAX_ATTEMPTS_PER_CODE } from "./rate-limit";

export const CODE_TTL_MS = 10 * 60_000;
export const SESSION_TTL_MS = 180 * 24 * 60 * 60_000;

export const normaliseEmail = (email: string) => email.trim().toLowerCase();

export type RequestCodeResult =
  | { status: "sent"; code: string; email: string }
  | { status: "not_allowed" }
  | { status: "rate_limited" };

/**
 * Makes a sign-in code for an allowed address. The caller emails it. Earlier
 * unused codes for the address stop working. Only the code's HMAC is stored.
 */
export async function requestLoginCode(
  db: Db,
  rawEmail: string,
  ip: string,
  now = Date.now(),
): Promise<RequestCodeResult> {
  const email = normaliseEmail(rawEmail);
  if (!(await hit(db, `code-ip:${ip}`, LIMITS.codeRequestPerIp, now))) return { status: "rate_limited" };
  const [user] = await db.select({ id: appUser.id }).from(appUser).where(eq(appUser.email, email));
  if (!user) return { status: "not_allowed" };
  if (!(await hit(db, `code-email:${email}`, LIMITS.codeRequestPerEmail, now))) {
    return { status: "rate_limited" };
  }

  const code = newCode();
  await db.transaction(async (tx) => {
    await tx
      .update(loginCode)
      .set({ usedAt: new Date(now) })
      .where(and(eq(loginCode.email, email), isNull(loginCode.usedAt)));
    await tx.insert(loginCode).values({
      email,
      codeHash: hashCode("login", email, code),
      expiresAt: new Date(now + CODE_TTL_MS),
    });
  });
  return { status: "sent", code, email };
}

export type VerifyResult =
  | { status: "ok"; token: string; userId: string; expiresAt: Date }
  | { status: "invalid" }
  | { status: "rate_limited" };

/**
 * Checks a code. A code works once, within ten minutes, and stops working after
 * five wrong guesses. On success it returns a new session token; only the
 * token's hash is stored.
 */
export async function verifyLoginCode(
  db: Db,
  rawEmail: string,
  code: string,
  ip: string,
  now = Date.now(),
): Promise<VerifyResult> {
  const email = normaliseEmail(rawEmail);
  if (!(await hit(db, `verify-ip:${ip}`, LIMITS.verifyPerIp, now))) return { status: "rate_limited" };
  if (!(await hit(db, `verify-email:${email}`, LIMITS.verifyPerEmail, now))) return { status: "rate_limited" };
  if (!/^\d{6}$/.test(code)) return { status: "invalid" };

  const [current] = await db
    .select()
    .from(loginCode)
    .where(
      and(
        eq(loginCode.email, email),
        isNull(loginCode.usedAt),
        gt(loginCode.expiresAt, new Date(now)),
      ),
    )
    .orderBy(desc(loginCode.createdAt))
    .limit(1);
  if (!current || current.failedAttempts >= MAX_ATTEMPTS_PER_CODE) return { status: "invalid" };

  if (!sameHash(current.codeHash, hashCode("login", email, code))) {
    await db
      .update(loginCode)
      .set({ failedAttempts: sql`${loginCode.failedAttempts} + 1` })
      .where(eq(loginCode.id, current.id));
    return { status: "invalid" };
  }

  // Single use: only one request can mark it used.
  const [claimed] = await db
    .update(loginCode)
    .set({ usedAt: new Date(now) })
    .where(and(eq(loginCode.id, current.id), isNull(loginCode.usedAt)))
    .returning({ id: loginCode.id });
  if (!claimed) return { status: "invalid" };

  const [user] = await db.select({ id: appUser.id }).from(appUser).where(eq(appUser.email, email));
  if (!user) return { status: "invalid" };

  const token = newToken();
  const expiresAt = new Date(now + SESSION_TTL_MS);
  await db.insert(session).values({ userId: user.id, tokenHash: hashToken(token), expiresAt });
  return { status: "ok", token, userId: user.id, expiresAt };
}
