import type { NextRequest } from "next/server";
import { createPairingCode } from "@/server/auth/pairing";
import { getDb } from "@/server/db/client";
import { badRequest, sameOrigin, unauthorised, viewerFor } from "@/server/http";

/** A signed-in adult asks for a code to pair a dashboard. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await viewerFor(req);
  if (!viewer || viewer.kind !== "user") return unauthorised();
  const { code, expiresAt } = await createPairingCode(getDb(), viewer.householdId, viewer.userId);
  return Response.json({ code, expiresAt: expiresAt.toISOString() });
}
