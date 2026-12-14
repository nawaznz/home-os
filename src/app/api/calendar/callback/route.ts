import { after, NextResponse, type NextRequest } from "next/server";
import { appAddress } from "@/server/app-url";
import { getDb } from "@/server/db/client";
import { exchangeCode, GOOGLE_SCOPES, googleConfig, listCalendars } from "@/server/calendar/google";
import { checkState, STATE_COOKIE } from "@/server/calendar/oauth-state";
import { saveGoogleAccount } from "@/server/calendar/store";
import { syncHousehold } from "@/server/calendar/sync";
import { unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";

/**
 * Google sends the adult back here. The state must match the signed cookie
 * made for this same adult. The account and its calendars are saved, its
 * events fetched straight after, and the adult returned to Settings.
 */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
  const back = (result: string) => {
    const res = NextResponse.redirect(appAddress(`/settings?calendar=${result}#calendars`, req));
    res.cookies.set(STATE_COOKIE, "", { path: "/api/calendar", maxAge: 0 });
    return res;
  };
  const q = req.nextUrl.searchParams;
  if (q.get("error")) return back(q.get("error") === "access_denied" ? "cancelled" : "refused");
  const verifier = checkState(req.cookies.get(STATE_COOKIE)?.value, q.get("state"), viewer.userId);
  const code = q.get("code");
  const cfg = googleConfig();
  if (!verifier || !code || !cfg) return back("expired");
  try {
    const connected = await exchangeCode(cfg, code, verifier);
    // Google lets people untick permissions; without both calendar ones there's nothing to show.
    const needed = GOOGLE_SCOPES.filter((s) => s.includes("calendar"));
    if (!needed.every((s) => connected.scopes.includes(s))) return back("missing_permission");
    const calendars = await listCalendars(cfg, connected.accessToken);
    const db = getDb();
    await saveGoogleAccount(db, viewer, connected, calendars);
    after(() => syncHousehold(db, viewer.householdId, { google: cfg }, true).catch((err) => logSafely("calendar first sync failed", err)));
    return back("connected");
  } catch (err) {
    logSafely("calendar connect failed", err);
    return back("failed");
  }
}
