import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

function secret(): string {
  const value = process.env.AUTH_SECRET;
  if (!value || value.length < 32) throw new Error("AUTH_SECRET must be set to at least 32 characters");
  return value;
}

/** A six-digit code, uniformly random. */
export function newCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/**
 * HMAC of a short code with the server secret. A six-digit code has only a
 * million values, so a plain hash could be reversed from a database copy; the
 * secret means it cannot be without the server's configuration too.
 */
export function hashCode(purpose: "login" | "pair", subject: string, code: string): string {
  return createHmac("sha256", secret()).update(`${purpose}:${subject}:${code}`).digest("base64url");
}

/** A long random token for a session or device cookie. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Tokens are long and random, so a plain SHA-256 is enough to store them safely. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
