import type { NextRequest } from "next/server";
import { z } from "zod";
import { hit, LIMITS } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { badRequest, sameOrigin, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { deleteSong, updateSong } from "@/server/songs";
import { songAdult } from "@/server/songs/http";
import { songStore } from "@/server/songs/store";
import { SONG_LIMITS } from "@/shared/songs";

const change = z
  .object({ title: z.string().max(SONG_LIMITS.title * 2).optional(), lullaby: z.boolean().optional() })
  .strict()
  .refine((c) => c.title !== undefined || c.lullaby !== undefined);

type Ctx = { params: Promise<{ id: string }> };

/** Renames a song or marks it a lullaby. Adults only. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  if (!sameOrigin(req)) return badRequest();
  const who = songAdult(await viewerFor(req));
  if (who instanceof Response) return who;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return badRequest();
  const parsed = change.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const db = getDb();
  if (!(await hit(db, `song-edit:${who.userId}`, LIMITS.songEditPerUser))) return Response.json({ error: "rate" }, { status: 429 });
  try {
    const ok = await updateSong(db, who.householdId, id, parsed.data);
    return ok ? Response.json({ ok: true }) : Response.json({ error: "not_found" }, { status: 404 });
  } catch (err) {
    logSafely("song change failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}

/** Deletes a song and its file. Adults only. */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  if (!sameOrigin(req)) return badRequest();
  const who = songAdult(await viewerFor(req));
  if (who instanceof Response) return who;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return badRequest();
  const db = getDb();
  if (!(await hit(db, `song-edit:${who.userId}`, LIMITS.songEditPerUser))) return Response.json({ error: "rate" }, { status: 429 });
  try {
    const ok = await deleteSong(db, songStore(), who.householdId, id);
    return ok ? Response.json({ ok: true }) : Response.json({ error: "not_found" }, { status: 404 });
  } catch (err) {
    logSafely("song delete failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
