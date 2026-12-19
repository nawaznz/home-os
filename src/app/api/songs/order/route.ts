import type { NextRequest } from "next/server";
import { z } from "zod";
import { hit, LIMITS } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { badRequest, sameOrigin, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { reorderSongs } from "@/server/songs";
import { songAdult } from "@/server/songs/http";
import { SONG_LIMITS } from "@/shared/songs";

const body = z.object({ ids: z.array(z.uuid()).min(1).max(SONG_LIMITS.count * 2) }).strict();

/** Puts the playlist in a new order. Adults only. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const who = songAdult(await viewerFor(req));
  if (who instanceof Response) return who;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const db = getDb();
  if (!(await hit(db, `song-edit:${who.userId}`, LIMITS.songEditPerUser))) return Response.json({ error: "rate" }, { status: 429 });
  try {
    await reorderSongs(db, who.householdId, parsed.data.ids);
    return Response.json({ ok: true });
  } catch (err) {
    logSafely("song order failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
