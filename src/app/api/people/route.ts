import type { NextRequest } from "next/server";
import { z } from "zod";
import { CAR_BODIES, CAR_COLOURS } from "@/shared/cars";
import { getDb } from "@/server/db/client";
import { badRequest, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { setCar } from "@/server/people";

const body = z.object({ car: z.object({ body: z.enum(CAR_BODIES).optional(), colour: z.enum(CAR_COLOURS).optional() }) });

/** An adult changes their own car on the kitchen screen. Everyone's devices get it with the next pull. */
export async function PATCH(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  try {
    await setCar(getDb(), { userId: viewer.userId, householdId: viewer.householdId }, parsed.data.car);
    return Response.json({ ok: true });
  } catch (err) {
    logSafely("car change failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
