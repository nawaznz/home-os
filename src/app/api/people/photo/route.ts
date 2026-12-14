import type { NextRequest } from "next/server";
import { PHOTO_MAX_BYTES } from "@/shared/cars";
import { hit, LIMITS } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { mayReceivePersonal } from "@/server/guest";
import { badRequest, guestModeOn, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { clearPhoto, photoOf, setPhoto } from "@/server/people";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Face photos for the cars on the kitchen screen. GET ?user=<id>&v=<version>:
 * a household member's photo, for the adults and the kitchen screen (not in
 * guest mode, when the cars are hidden). PUT (a JPEG body) and DELETE change
 * the signed-in adult's own.
 */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  const user = req.nextUrl.searchParams.get("user") ?? "";
  if (!UUID.test(user)) return badRequest();
  const db = getDb();
  if (!(await mayReceivePersonal(db, viewer))) return guestModeOn();
  const photo = await photoOf(db, viewer.householdId, user);
  if (!photo) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(photo), {
    headers: {
      "content-type": "image/jpeg",
      // The address carries the version, so a new photo is a new address.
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
  if (!(await hit(db, `photo:${viewer.userId}`, LIMITS.photoPerUser))) return Response.json({ error: "too_many" }, { status: 429 });
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > PHOTO_MAX_BYTES) return Response.json({ error: "too_big" }, { status: 413 });
  try {
    const bytes = new Uint8Array(await req.arrayBuffer());
    const error = await setPhoto(db, { userId: viewer.userId, householdId: viewer.householdId }, bytes);
    if (error) return Response.json({ error }, { status: error === "too_big" ? 413 : 400 });
    return Response.json({ ok: true });
  } catch (err) {
    logSafely("photo change failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
  try {
    await clearPhoto(getDb(), { userId: viewer.userId, householdId: viewer.householdId });
    return Response.json({ ok: true });
  } catch (err) {
    logSafely("photo change failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
