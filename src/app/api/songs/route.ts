import type { NextRequest } from "next/server";
import { hit, LIMITS } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { badRequest, sameOrigin, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { addSong, listSongs } from "@/server/songs";
import { readCapped, songAdult, songListener } from "@/server/songs/http";
import { songStore } from "@/server/songs/store";
import { SONG_LIMITS, titleFromFileName, type SongsResponse } from "@/shared/songs";

/**
 * The playlist, for Settings and the kitchen screen. Song titles are whatever
 * the household typed, nothing else, so the kitchen screen gets them in guest
 * mode too (the music button stays there).
 */
export async function GET(req: NextRequest) {
  const who = songListener(await viewerFor(req));
  if (who instanceof Response) return who;
  try {
    const list = await listSongs(getDb(), who.householdId);
    const body: SongsResponse = { ...list, configured: songStore() !== null };
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    logSafely("songs list failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}

/**
 * Adds one song: the request body is the file itself; its name comes in the
 * x-song-name header (URI-encoded), used for the title only if the file has none.
 * Adults only. One file per request, so the browser can show each one's progress.
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const who = songAdult(await viewerFor(req));
  if (who instanceof Response) return who;
  const store = songStore();
  if (!store) return Response.json({ error: "not_set_up" }, { status: 503 });
  const db = getDb();
  if (!(await hit(db, `song-up:${who.userId}`, LIMITS.songUploadPerUser))) return Response.json({ error: "rate" }, { status: 429 });
  let name = "";
  try {
    name = decodeURIComponent(req.headers.get("x-song-name") ?? "").slice(0, 300);
  } catch {
    name = "";
  }
  const bytes = await readCapped(req, SONG_LIMITS.fileBytes);
  if (bytes === "too_big") return Response.json({ error: "too_big" }, { status: 413 });
  if (!bytes || bytes.byteLength === 0) return Response.json({ error: "not_audio" }, { status: 400 });
  try {
    const result = await addSong(db, store, who.householdId, { bytes, fallbackTitle: titleFromFileName(name) });
    if (result.ok) return Response.json({ song: result.song });
    const status = result.error === "server" ? 500 : result.error === "too_many" || result.error === "full" ? 409 : 400;
    return Response.json({ error: result.error }, { status });
  } catch (err) {
    logSafely("song upload failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
