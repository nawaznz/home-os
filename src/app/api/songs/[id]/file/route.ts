import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { badRequest, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { findSong, songKey } from "@/server/songs";
import { songListener } from "@/server/songs/http";
import { songStore } from "@/server/songs/store";

type Ctx = { params: Promise<{ id: string }> };

/**
 * A song's file, for a signed-in adult or a paired screen of the same
 * household only (never public: the bucket is private and its keys stay here).
 * Honours Range, so a player can start before the whole file has arrived.
 */
export async function GET(req: NextRequest, ctx: Ctx) {
  const who = songListener(await viewerFor(req));
  if (who instanceof Response) return who;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return badRequest();
  const store = songStore();
  if (!store) return Response.json({ error: "not_set_up" }, { status: 503 });
  const range = req.headers.get("range");
  if (range && !/^bytes=\d*-\d*$/.test(range)) return new Response(null, { status: 416 });
  try {
    const row = await findSong(getDb(), who.householdId, id);
    if (!row) return Response.json({ error: "not_found" }, { status: 404 });
    const file = await store.get(songKey(who.householdId, id), range);
    if (!file) return Response.json({ error: "not_found" }, { status: 404 });
    const headers: Record<string, string> = {
      "content-type": row.type,
      "accept-ranges": "bytes",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    };
    if (file.length !== null) headers["content-length"] = String(file.length);
    if (file.range) headers["content-range"] = file.range;
    return new Response(file.body, { status: file.status, headers });
  } catch (err) {
    logSafely("song file failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
