import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { hit, LIMITS } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { badRequest, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { notifyTripStart } from "@/server/push";
import { endTrip, recalcTrip, startTrip, stopTrip } from "@/server/trips";

/** The phone's position, read once. Used for the drive time and dropped; never stored or logged. */
const position = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }).nullable();

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), position }),
  z.object({ action: z.literal("home") }),
  z.object({ action: z.literal("cancel") }),
  /** Stopping somewhere: the car parks. */
  z.object({ action: z.literal("stop") }),
  /** Back on the road: a fresh arrival time, said once on the kitchen screen. */
  z.object({ action: z.literal("resume"), position }),
  /** Running late (from "Home yet?"): a fresh arrival time. */
  z.object({ action: z.literal("late"), position }),
  /** The app opened during a trip: a fresh arrival time, quietly. */
  z.object({ action: z.literal("refresh"), position }),
]);

/**
 * "On my way home": an adult starts a trip, stops on the way, carries on,
 * says they're running late or that they're home, or cancels. Only their own
 * trip. Devices hear of it through the usual sync (trips ride with every
 * pull); the other adult also gets a push when one starts. Adults only.
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const db = getDb();
  const who = { userId: viewer.userId, householdId: viewer.householdId };
  const tooMany = () => Response.json({ error: "too_many" }, { status: 429 });
  const noTrip = () => Response.json({ error: "no_trip" }, { status: 409 });
  try {
    const input = parsed.data;
    switch (input.action) {
      case "start": {
        if (!(await hit(db, `trip:${who.userId}`, LIMITS.tripStartPerUser))) return tooMany();
        const result = await startTrip(db, who, input.position);
        after(async () => {
          try {
            await notifyTripStart(db, result.trip, who.householdId);
          } catch (err) {
            logSafely("trip push failed", err);
          }
        });
        return Response.json(result);
      }
      case "home":
      case "cancel": {
        const trip = await endTrip(db, who, input.action);
        return trip ? Response.json({ trip }) : noTrip();
      }
      case "stop": {
        if (!(await hit(db, `trip-update:${who.userId}`, LIMITS.tripUpdatePerUser))) return tooMany();
        const trip = await stopTrip(db, who);
        return trip ? Response.json({ trip }) : noTrip();
      }
      default: {
        if (!(await hit(db, `trip-update:${who.userId}`, LIMITS.tripUpdatePerUser))) return tooMany();
        const result = await recalcTrip(db, who, input.position, input.action);
        return result ? Response.json(result) : noTrip();
      }
    }
  } catch (err) {
    logSafely("trip change failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
