import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { mayReceivePersonal } from "@/server/guest";
import { badRequest, guestModeOn, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { addToCalendar, voteOn, weekendFor } from "@/server/news";

/**
 * This weekend. GET: the list (a phone) or the card's picks (the kitchen
 * screen; in guest mode only if the household turned that on). POST: "add" a
 * listed event to the family calendar, from a phone or the kitchen screen but
 * never in guest mode; or "vote" on one (an adult).
 */
const id = z.string().regex(/^[0-9a-f]{24}$/);
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), id }),
  z.object({ action: z.literal("vote"), id, vote: z.union([z.literal(-1), z.literal(0), z.literal(1)]) }),
]);

const failed = (err: unknown) => {
  logSafely("this weekend failed", err);
  return Response.json({ error: "server" }, { status: 500 });
};

export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  const db = getDb();
  try {
    return Response.json(await weekendFor(db, viewer, await mayReceivePersonal(db, viewer)), { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return failed(err);
  }
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const db = getDb();
  try {
    if (!(await mayReceivePersonal(db, viewer))) return guestModeOn();
    if (parsed.data.action === "vote") {
      if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
      const ok = await voteOn(db, viewer.householdId, parsed.data.id, parsed.data.vote);
      return Response.json({ ok }, { status: ok ? 200 : 404 });
    }
    const r = await addToCalendar(db, viewer.householdId, viewer.kind === "user" ? viewer.userId : null, parsed.data.id);
    return Response.json(r.ok ? { ok: true } : r, { status: r.ok ? 200 : r.error === "not_found" ? 404 : 409 });
  } catch (err) {
    return failed(err);
  }
}
