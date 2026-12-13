import type { NextRequest, NextResponse } from "next/server";
import { getDb } from "./db/client";
import { DEVICE_COOKIE, resolveViewer, SESSION_COOKIE, type ResolvedViewer } from "./auth/viewer";

const secure = process.env.NODE_ENV === "production";

/** httpOnly, Secure in production, same-site lax. Never readable by page scripts. */
export function setAuthCookie(res: NextResponse, name: string, token: string, expires: Date) {
  res.cookies.set(name, token, { httpOnly: true, secure, sameSite: "lax", path: "/", expires });
}

export function clearAuthCookie(res: NextResponse, name: string) {
  res.cookies.set(name, "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
}

/** The caller's network address. Railway's proxy puts the original first in x-forwarded-for. */
export function clientIp(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

export async function viewerFor(req: NextRequest): Promise<ResolvedViewer | null> {
  // Reading cookies first also tells Next.js this handler runs per request, not at build time.
  const cookies = {
    session: req.cookies.get(SESSION_COOKIE)?.value,
    device: req.cookies.get(DEVICE_COOKIE)?.value,
  };
  if (!cookies.session && !cookies.device) return null;
  return resolveViewer(getDb(), cookies);
}

export const unauthorised = () => Response.json({ error: "signed_out" }, { status: 401 });
export const badRequest = (error = "bad_request") => Response.json({ error }, { status: 400 });
/** A device asked for or sent personal data while guest mode is on. */
export const guestModeOn = () => Response.json({ error: "guest_mode" }, { status: 409 });

/**
 * Rejects cross-site POSTs. Cookies are same-site lax already; this is a second check.
 *
 * Compares host names only. Behind Railway's proxy the app itself is reached over
 * plain http, so its own URL says http:// while the browser's Origin says https://.
 * APP_URL is read leniently (a trailing slash or path is ignored).
 */
export function sameOrigin(req: NextRequest, appUrl = process.env.APP_URL): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const originHost = hostOf(origin);
  if (!originHost) return false;
  const allowed = [
    req.headers.get("x-forwarded-host")?.split(",")[0],
    req.headers.get("host"),
    req.nextUrl.host,
    appUrl && hostOf(appUrl.includes("://") ? appUrl : `https://${appUrl}`),
  ];
  return allowed.some((h) => h && h.trim().toLowerCase() === originHost);
}

function hostOf(url: string): string | null {
  try {
    return new URL(url.trim()).host.toLowerCase();
  } catch {
    return null;
  }
}
