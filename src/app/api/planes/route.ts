import type { NextRequest } from "next/server";
import { getDb } from "@/server/db/client";
import { unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { planesFor } from "@/server/planes";
import { householdSettings } from "@/server/settings";
import type { PlanesResponse } from "@/shared/planes";

/**
 * Planes near home right now, and today's tally. Counts as personal for the
 * guest rule (it reveals where home is): a kitchen screen in guest mode gets
 * nothing unless the household turned on "Show planes to guests". The check is
 * mayReceivePersonal inside planesFor.
 */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  try {
    const db = getDb();
    const body: PlanesResponse = await planesFor(db, viewer, await householdSettings(db, viewer.householdId));
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    logSafely("planes failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
