import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/server/auth/viewer";
import { setAuthCookie, unauthorised, viewerFor } from "@/server/http";

/** Who is signed in on this device, and the household's members. Also renews a session in use. */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  const { renewSession, ...rest } = viewer;
  const res = NextResponse.json(rest);
  if (renewSession) setAuthCookie(res, SESSION_COOKIE, renewSession.token, renewSession.expiresAt);
  return res;
}
