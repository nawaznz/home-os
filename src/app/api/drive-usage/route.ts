import type { NextRequest } from "next/server";
import { getDb } from "@/server/db/client";
import { driveProvider } from "@/server/drive";
import { routesUsageToday } from "@/server/drive/usage";
import { unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";

/** Today's Google Routes calls against the daily budget, for Settings. Numbers only. Adults only. */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
  try {
    const usage = await routesUsageToday(getDb());
    return Response.json({ provider: driveProvider(), ...usage }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    logSafely("drive usage failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
