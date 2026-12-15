import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { mayReceivePersonal } from "@/server/guest";
import { badRequest, guestModeOn, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { choose, sendTestReminder, usualFor } from "@/server/shopping";
import type { UsualResponse } from "@/shared/shopping";

/**
 * Smart groceries. GET: what the household usually buys around the coming
 * shop, and for an adult the reminders' state. POST: "skip" (not this week),
 * "stop" or "resume" an item, or "test" (an adult: send me a reminder now).
 * Personal: the kitchen screen gets nothing, and can change nothing, in guest mode.
 */
const bodySchema = z.union([
  z.object({ action: z.enum(["skip", "stop", "resume"]), name: z.string().trim().min(1).max(200) }),
  z.object({ action: z.literal("test") }),
]);

const failed = (err: unknown) => {
  logSafely("usual groceries failed", err);
  return Response.json({ error: "server" }, { status: 500 });
};

export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  const db = getDb();
  try {
    const hidden: UsualResponse = { usual: [], stopped: [], shopped: false, hidden: true };
    const body = (await mayReceivePersonal(db, viewer)) ? await usualFor(db, viewer) : hidden;
    return Response.json(body, { headers: { "cache-control": "no-store" } });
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
    if (parsed.data.action === "test") {
      if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
      return Response.json({ sent: await sendTestReminder(db, viewer) });
    }
    await choose(db, viewer.householdId, parsed.data.action, parsed.data.name);
    return Response.json({ ok: true });
  } catch (err) {
    return failed(err);
  }
}
