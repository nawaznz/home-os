import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { badRequest, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { pushTripsWanted, setPushShopping, setPushTrips, setPushWeekend } from "@/server/people";
import { pushRenewalsWanted, setPushRenewals } from "@/server/renewals";
import { pushFlightsWanted, setPushFlights } from "@/server/flights";
import { hasSubscription, removeSubscription, saveSubscription, subscriptionSchema, vapidConfig } from "@/server/push";

/**
 * Web Push for the adults' phones. GET: the server's public key (null when
 * push isn't set up), the adult's trip-push choice, and whether this browser
 * (?endpoint=) is subscribed. POST: subscribe this browser. DELETE: forget it.
 * PATCH: turn trip pushes, shopping reminders, This weekend, renewal reminders or flight news on or off for this adult.
 */
async function adult(req: NextRequest) {
  const viewer = await viewerFor(req);
  return viewer?.kind === "user" ? { userId: viewer.userId, householdId: viewer.householdId } : null;
}

export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
  const db = getDb();
  const endpoint = req.nextUrl.searchParams.get("endpoint");
  return Response.json({
    publicKey: vapidConfig()?.publicKey ?? null,
    trips: await pushTripsWanted(db, viewer.userId),
    renewals: await pushRenewalsWanted(db, viewer.userId),
    flights: await pushFlightsWanted(db, viewer.userId),
    subscribed: endpoint ? await hasSubscription(db, viewer.userId, endpoint) : false,
  });
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const who = await adult(req);
  if (!who) return unauthorised();
  const parsed = subscriptionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  try {
    await saveSubscription(getDb(), who, parsed.data);
    return Response.json({ ok: true });
  } catch (err) {
    logSafely("push subscribe failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const who = await adult(req);
  if (!who) return unauthorised();
  const parsed = z.object({ endpoint: z.string().max(1000) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  await removeSubscription(getDb(), who, parsed.data.endpoint);
  return Response.json({ ok: true });
}

export async function PATCH(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const who = await adult(req);
  if (!who) return unauthorised();
  const parsed = z.object({ trips: z.boolean().optional(), shopping: z.boolean().optional(), weekend: z.boolean().optional(), renewals: z.boolean().optional(), flights: z.boolean().optional() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const { trips, shopping, weekend, renewals, flights } = parsed.data;
  if (trips !== undefined) await setPushTrips(getDb(), who, trips);
  if (shopping !== undefined) await setPushShopping(getDb(), who, shopping);
  if (weekend !== undefined) await setPushWeekend(getDb(), who, weekend);
  if (renewals !== undefined) await setPushRenewals(getDb(), who, renewals);
  if (flights !== undefined) await setPushFlights(getDb(), who, flights);
  return Response.json({ ok: true });
}
