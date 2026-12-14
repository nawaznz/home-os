import type { NextRequest } from "next/server";
import { z } from "zod";
import { hit, LIMITS } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { badRequest, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { forgetFeed } from "@/server/widget/cache";
import { createWidgetKey, revokeWidgetKey, setWidgetPrivate, widgetKeyStatus } from "@/server/widget/keys";

/**
 * The signed-in adult's own widget key, for Settings: whether there is one,
 * make a new one (shown once), turn private tasks on or off, turn it off.
 * Only an adult signed in on their phone; never the kitchen screen.
 */
async function adult(req: NextRequest) {
  const viewer = await viewerFor(req);
  return viewer?.kind === "user" ? viewer : null;
}

export async function GET(req: NextRequest) {
  const viewer = await adult(req);
  if (!viewer) return unauthorised();
  return Response.json(await widgetKeyStatus(getDb(), viewer.userId), { headers: { "cache-control": "no-store" } });
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await adult(req);
  if (!viewer) return unauthorised();
  const db = getDb();
  if (!(await hit(db, `widget-new:${viewer.userId}`, LIMITS.widgetNewKeyPerUser))) {
    return Response.json({ error: "rate_limited" }, { status: 429 });
  }
  const key = await createWidgetKey(db, viewer);
  forgetFeed();
  return Response.json({ secret: key, ...(await widgetKeyStatus(db, viewer.userId)) }, { headers: { "cache-control": "no-store" } });
}

const patch = z.object({ includePrivate: z.boolean() });

export async function PATCH(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await adult(req);
  if (!viewer) return unauthorised();
  const parsed = patch.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const db = getDb();
  if (!(await setWidgetPrivate(db, viewer.userId, parsed.data.includePrivate))) return badRequest("no_key");
  forgetFeed();
  return Response.json(await widgetKeyStatus(db, viewer.userId));
}

export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await adult(req);
  if (!viewer) return unauthorised();
  const db = getDb();
  await revokeWidgetKey(db, viewer.userId);
  forgetFeed();
  return Response.json({ key: null });
}
