import type { NextRequest } from "next/server";
import { CAR_IMAGE_MAX_BYTES } from "@/shared/cars";
import { hit, LIMITS } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { mayReceivePersonal } from "@/server/guest";
import { badRequest, guestModeOn, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { carImageOf, clearCarImage, setCarImage } from "@/server/people";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Each adult's own car picture for the "Photo" look. GET ?user=<id>&v=<version>:
 * for signed-in devices of the household only, and never the kitchen screen in
 * guest mode. PUT (a transparent PNG or WebP body) and DELETE change the
 * signed-in adult's own.
 */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  const user = req.nextUrl.searchParams.get("user") ?? "";
  if (!UUID.test(user)) return badRequest();
  const db = getDb();
  if (!(await mayReceivePersonal(db, viewer))) return guestModeOn();
  const image = await carImageOf(db, viewer.householdId, user);
  if (!image) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(image.bytes), {
    headers: {
      "content-type": image.type,
      // The address carries the version, so a new picture is a new address.
      "cache-control": "private, max-age=31536000, immutable",
    },
  });
}

export async function PUT(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
  const db = getDb();
  if (!(await hit(db, `car-image:${viewer.userId}`, LIMITS.photoPerUser))) return Response.json({ error: "too_many" }, { status: 429 });
  if (Number(req.headers.get("content-length") ?? "0") > CAR_IMAGE_MAX_BYTES) return Response.json({ error: "too_big" }, { status: 413 });
  try {
    const bytes = new Uint8Array(await req.arrayBuffer());
    const error = await setCarImage(db, { userId: viewer.userId, householdId: viewer.householdId }, bytes);
    if (error) return Response.json({ error }, { status: error === "too_big" ? 413 : 400 });
    return Response.json({ ok: true });
  } catch (err) {
    logSafely("car picture change failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
  try {
    await clearCarImage(getDb(), { userId: viewer.userId, householdId: viewer.householdId });
    return Response.json({ ok: true });
  } catch (err) {
    logSafely("car picture change failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
