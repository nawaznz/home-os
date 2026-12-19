import type { NextRequest } from "next/server";
import { hit, LIMITS } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { badRequest, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { arrivalKeyStatus, createArrivalKey, revokeArrivalKey } from "@/server/trips/arrive";

/**
 * The signed-in adult's own arrival key, for Settings: whether there is one,
 * make a new one (shown once), turn it off. Only an adult on their phone;
 * never the kitchen screen.
 */
async function adult(req: NextRequest) {
  const viewer = await viewerFor(req);
  return viewer?.kind === "user" ? viewer : null;
}

export async function GET(req: NextRequest) {
  const viewer = await adult(req);
  if (!viewer) return unauthorised();
  return Response.json(await arrivalKeyStatus(getDb(), viewer.userId), { headers: { "cache-control": "no-store" } });
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await adult(req);
  if (!viewer) return unauthorised();
  const db = getDb();
  if (!(await hit(db, `arrive-new:${viewer.userId}`, LIMITS.arrivalNewKeyPerUser))) return Response.json({ error: "rate_limited" }, { status: 429 });
  const key = await createArrivalKey(db, viewer);
  return Response.json({ secret: key, ...(await arrivalKeyStatus(db, viewer.userId)) }, { headers: { "cache-control": "no-store" } });
}

export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await adult(req);
  if (!viewer) return unauthorised();
  await revokeArrivalKey(getDb(), viewer.userId);
  return Response.json({ key: null });
}
