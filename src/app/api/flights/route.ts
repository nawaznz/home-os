import type { NextRequest } from "next/server";
import { z } from "zod";
import { hit, LIMITS } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { chooseFlight, flightUsageNow, setFlightNumbers } from "@/server/flights";
import { aeroLookup } from "@/server/flights/aeroapi";
import { badRequest, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";

const eventKey = z.string().min(3).max(1200);
const body = z.discriminatedUnion("action", [
  /** It's a flight with these numbers (one per leg). */
  z.object({ action: z.literal("set"), key: eventKey, idents: z.array(z.string().trim().min(2).max(10)).min(1).max(4) }),
  /** "Not a flight". */
  z.object({ action: z.literal("none"), key: eventKey }),
  /** Go back to what the event itself says. */
  z.object({ action: z.literal("clear"), key: eventKey }),
  /** Two flights with the number were equally near: this one. */
  z.object({ action: z.literal("choose"), key: eventKey, leg: z.number().int().min(0).max(3), faId: z.string().min(1).max(120) }),
]);

async function adult(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
  return { userId: viewer.userId, householdId: viewer.householdId };
}

/** This month's and today's FlightAware lookups, for Settings. Adults only. */
export async function GET(req: NextRequest) {
  const who = await adult(req);
  if (who instanceof Response) return who;
  const usage = await flightUsageNow(getDb(), who.householdId);
  return Response.json({ ...usage, configured: aeroLookup() !== null }, { headers: { "cache-control": "no-store" } });
}

/**
 * The phone's Flight field on an event: set the numbers, say it's not a
 * flight, go back to what the event says, or choose between two flights.
 * Kept in our database only; nothing is written to Google. Adults only.
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const who = await adult(req);
  if (who instanceof Response) return who;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const db = getDb();
  if (!(await hit(db, `flight:${who.userId}`, LIMITS.flightPerUser))) return Response.json({ error: "too_many" }, { status: 429 });
  try {
    const input = parsed.data;
    const result =
      input.action === "choose"
        ? await chooseFlight(db, who, input.key, input.leg, input.faId)
        : await setFlightNumbers(db, who, input.key, input.action === "set" ? input.idents : input.action === "none" ? [] : null);
    if (result === "ok") return Response.json({ ok: true });
    return Response.json({ error: result }, { status: result === "not_found" ? 404 : 400 });
  } catch (err) {
    logSafely("flight change failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
