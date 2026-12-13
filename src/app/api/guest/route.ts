import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { loadGuest, setGuest, setGuestPin, turnOffWithPin } from "@/server/guest";
import { badRequest, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("on") }),
  z.object({ action: z.literal("off"), pin: z.string().max(10).optional() }),
  z.object({ action: z.literal("pin"), pin: z.string().regex(/^\d{4}$/) }),
]);

/** Guest mode as the server sees it now. */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  return Response.json({ guest: await loadGuest(getDb(), viewer.householdId) });
}

/**
 * Turn guest mode on (a phone or the kitchen screen), off (a phone with no PIN,
 * the kitchen screen with the PIN), or set the PIN (a phone only). The PIN is
 * never logged or sent back.
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const db = getDb();
  const input = parsed.data;
  try {
    if (input.action === "on") return Response.json({ guest: await setGuest(db, viewer.householdId, true) });
    if (input.action === "pin") {
      if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
      await setGuestPin(db, viewer.householdId, input.pin);
      return Response.json({ guest: await loadGuest(db, viewer.householdId) });
    }
    if (viewer.kind === "user") return Response.json({ guest: await setGuest(db, viewer.householdId, false) });
    const result = await turnOffWithPin(db, viewer.householdId, input.pin);
    if (result.ok) return Response.json({ guest: result.guest });
    if (result.error === "locked") {
      console.error("guest PIN locked after too many wrong tries");
      return Response.json(result, { status: 429 });
    }
    return Response.json(result, { status: result.error === "wrong_pin" ? 403 : 409 });
  } catch (err) {
    logSafely("guest mode change failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
