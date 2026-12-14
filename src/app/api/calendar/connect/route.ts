import { NextResponse, type NextRequest } from "next/server";
import { appAddress } from "@/server/app-url";
import { authUrl, googleConfig, pkcePair } from "@/server/calendar/google";
import { calendarKeyConfigured } from "@/server/calendar/secret";
import { newState, STATE_COOKIE, STATE_TTL_MS } from "@/server/calendar/oauth-state";
import { unauthorised, viewerFor } from "@/server/http";

/**
 * Starts connecting a Google account: an adult only (never the kitchen
 * screen), sent to Google's consent page with a signed state cookie.
 */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
  const cfg = googleConfig();
  if (!cfg || !calendarKeyConfigured()) return NextResponse.redirect(appAddress("/settings?calendar=not_set_up#calendars", req));
  const { verifier, challenge } = pkcePair();
  const { state, cookie } = newState(viewer.userId, verifier);
  const res = NextResponse.redirect(authUrl(cfg, state, challenge));
  res.cookies.set(STATE_COOKIE, cookie, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/calendar",
    maxAge: STATE_TTL_MS / 1000,
  });
  return res;
}
