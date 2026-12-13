import type { NextRequest } from "next/server";
import { z } from "zod";
import { listDevices, revokeDevice } from "@/server/auth/pairing";
import { getDb } from "@/server/db/client";
import { badRequest, sameOrigin, unauthorised, viewerFor } from "@/server/http";

/** Paired dashboards, for the settings page. */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer || viewer.kind !== "user") return unauthorised();
  return Response.json({ devices: await listDevices(getDb(), viewer.householdId) });
}

const body = z.object({ id: z.uuid() });

/** Unpairs a dashboard: its cookie stops working at once. */
export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await viewerFor(req);
  if (!viewer || viewer.kind !== "user") return unauthorised();
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  await revokeDevice(getDb(), viewer.householdId, parsed.data.id);
  return Response.json({ ok: true });
}
