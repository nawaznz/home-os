import type { NextRequest } from "next/server";
import { getDb } from "@/server/db/client";
import { mayReceivePersonal } from "@/server/guest";
import { unauthorised, viewerFor } from "@/server/http";
import { leaveFor } from "@/server/leave";
import { logSafely } from "@/server/log";
import type { LeaveResponse } from "@/shared/leave";

/**
 * Leave now: drive times with traffic from home to the next events that have a
 * place, and when to leave by. Personal: the kitchen screen gets nothing in
 * guest mode (checked here, and again inside leaveFor).
 */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  const db = getDb();
  try {
    if (!(await mayReceivePersonal(db, viewer))) {
      const hidden: LeaveResponse = { leave: [], hidden: true };
      return Response.json(hidden, { headers: { "cache-control": "no-store" } });
    }
    const body: LeaveResponse = await leaveFor(db, viewer, Date.now());
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    logSafely("leave now failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
