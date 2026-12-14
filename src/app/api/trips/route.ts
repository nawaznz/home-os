import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { hit, LIMITS } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { badRequest, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { notifyTripStart } from "@/server/push";
import { endTrip, startTrip } from "@/server/trips";

const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    /** The phone's position, read once. Used for the drive time and dropped; never stored or logged. */
    position: z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }).nullable(),
  }),
  z.object({ action: z.literal("home") }),
  z.object({ action: z.literal("cancel") }),
]);

/**
 * "On my way home": an adult starts a trip, says they're home, or cancels.
 * Devices hear of it through the usual sync (trips ride with every pull); the
 * other adult also gets a push when one starts. Adults only.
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
  try {
    const input = parsed.data;
    if (input.action === "start") {
      if (!(await hit(db, `trip:${who.userId}`, LIMITS.tripStartPerUser))) {
        return Response.json({ error: "too_many" }, { status: 429 });
      }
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
    const trip = await endTrip(db, who, input.action);
    return trip ? Response.json({ trip }) : Response.json({ error: "no_trip" }, { status: 409 });
  } catch (err) {
    logSafely("trip change failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
