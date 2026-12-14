import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Encrypts what lets Home OS read someone's calendar (a Google refresh token,
 * or a private ICS link) with AES-256-GCM and CALENDAR_TOKEN_KEY, a 32-byte key
 * in base64 that lives only in Railway and .env.local. Stored as
 * "v1.<iv>.<tag>.<ciphertext>", base64url. A database copy alone reveals nothing.
 */
function key(): Buffer {
  const raw = process.env.CALENDAR_TOKEN_KEY;
  const k = raw ? Buffer.from(raw, "base64") : Buffer.alloc(0);
  if (k.length !== 32) throw new Error("CALENDAR_TOKEN_KEY must be 32 bytes, base64");
  return k;
}

export function calendarKeyConfigured(): boolean {
  try {
    key();
    return true;
  } catch {
    return false;
  }
}

export function sealSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function openSecret(sealed: string): string {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || body === undefined) throw new Error("not a sealed secret");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
}
