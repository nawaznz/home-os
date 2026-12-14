import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * The Google sign-in's state, kept in a short-lived httpOnly cookie signed with
 * AUTH_SECRET: a random state value (checked against Google's reply), the PKCE
 * verifier, and the adult who started it, so the reply can only be saved to
 * that adult's account, within 10 minutes.
 */
export const STATE_COOKIE = "hos_gcal";
export const STATE_TTL_MS = 10 * 60_000;

type State = { state: string; verifier: string; userId: string; exp: number };

const sign = (body: string) => {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("AUTH_SECRET must be set");
  return createHmac("sha256", secret).update(`gcal:${body}`).digest("base64url");
};

export function newState(userId: string, verifier: string, now = Date.now()): { state: string; cookie: string } {
  const value: State = { state: randomBytes(24).toString("base64url"), verifier, userId, exp: now + STATE_TTL_MS };
  const body = Buffer.from(JSON.stringify(value)).toString("base64url");
  return { state: value.state, cookie: `${body}.${sign(body)}` };
}

/** The verifier, if the cookie is genuine, unexpired, for this adult, and matches Google's state. */
export function checkState(cookie: string | undefined, state: string | null, userId: string, now = Date.now()): string | null {
  if (!cookie || !state) return null;
  const [body, mac] = cookie.split(".");
  if (!body || !mac) return null;
  const want = Buffer.from(sign(body));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const v = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as State;
    if (v.exp < now || v.userId !== userId || v.state !== state) return null;
    return v.verifier;
  } catch {
    return null;
  }
}
