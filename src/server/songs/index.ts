import { and, asc, eq, lt, sql } from "drizzle-orm";
import { cleanTitle, SONG_LIMITS, type Song, type SongType, type SongUploadError } from "@/shared/songs";
import type { Db } from "../db/client";
import { song } from "../db/schema";
import { logSafely } from "../log";
import { SYNC_CHANNEL } from "../sync/push";
import { sniffSong } from "./audio";
import type { SongStore } from "./store";

/**
 * The household's playlist. Titles, order and the lullaby mark live in the
 * database; the files live in the store. Every change tells open screens to
 * look again (the same signal the calendar uses), so the kitchen screen picks
 * up a new song within seconds. Nothing about a song is ever logged.
 */

/** A row that never became ready (the upload stopped half way) is cleared after this long. */
const STALE_MS = 60 * 60_000;

export const songKey = (householdId: string, id: string) => `songs/${householdId}/${id}`;

async function announceSongs(db: Db, householdId: string) {
  await db.execute(sql`select pg_notify(${SYNC_CHANNEL}, ${JSON.stringify({ householdId, version: -1, onlyUser: null })})`);
}

const asSong = (r: { id: string; title: string; lullaby: boolean; bytes: number; type: string }): Song => ({
  id: r.id,
  title: r.title,
  lullaby: r.lullaby,
  bytes: r.bytes,
  type: r.type as SongType,
});

export async function listSongs(db: Db, householdId: string): Promise<{ songs: Song[]; totalBytes: number }> {
  const rows = await db
    .select({ id: song.id, title: song.title, lullaby: song.lullaby, bytes: song.bytes, type: song.type })
    .from(song)
    .where(and(eq(song.householdId, householdId), eq(song.ready, true)))
    .orderBy(asc(song.position), asc(song.createdAt));
  return { songs: rows.map(asSong), totalBytes: rows.reduce((n, r) => n + r.bytes, 0) };
}

/** One ready song of this household (for serving its file), or null. */
export async function findSong(db: Db, householdId: string, id: string) {
  const [row] = await db
    .select({ id: song.id, type: song.type, bytes: song.bytes })
    .from(song)
    .where(and(eq(song.householdId, householdId), eq(song.id, id), eq(song.ready, true)));
  return row ?? null;
}

/**
 * Checks the limits and takes a place in the playlist, in one transaction
 * locked per household, so two uploads at once are counted together.
 */
async function reserve(
  db: Db,
  householdId: string,
  input: { title: string; bytes: number; type: SongType },
  now: number,
): Promise<{ id: string } | { error: "too_many" | "full" }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`songs:${householdId}`}))`);
    // Uploads that stopped half way no longer hold room.
    await tx.delete(song).where(and(eq(song.householdId, householdId), eq(song.ready, false), lt(song.createdAt, new Date(now - STALE_MS))));
    const [used] = await tx
      .select({ n: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${song.bytes}), 0)::bigint`, last: sql<number>`coalesce(max(${song.position}), -1)::int` })
      .from(song)
      .where(eq(song.householdId, householdId));
    if (used.n >= SONG_LIMITS.count) return { error: "too_many" as const };
    if (Number(used.bytes) + input.bytes > SONG_LIMITS.totalBytes) return { error: "full" as const };
    const [row] = await tx
      .insert(song)
      .values({ householdId, title: input.title, bytes: input.bytes, type: input.type, position: used.last + 1, createdAt: new Date(now) })
      .returning({ id: song.id });
    return { id: row.id };
  });
}

/**
 * Adds a song: checks the file is MP3 or M4A, takes its title from its tags
 * (else the file name), checks the limits, stores the file, then shows it.
 */
export async function addSong(
  db: Db,
  store: SongStore,
  householdId: string,
  file: { bytes: Uint8Array; fallbackTitle: string },
  now = Date.now(),
): Promise<{ ok: true; song: Song } | { ok: false; error: SongUploadError }> {
  if (file.bytes.byteLength > SONG_LIMITS.fileBytes) return { ok: false, error: "too_big" };
  const sniffed = sniffSong(file.bytes);
  if (!sniffed.ok) return { ok: false, error: sniffed.error };
  const title = cleanTitle(sniffed.title ?? "") || cleanTitle(file.fallbackTitle) || "Untitled song";
  const taken = await reserve(db, householdId, { title, bytes: file.bytes.byteLength, type: sniffed.type }, now);
  if ("error" in taken) return { ok: false, error: taken.error };
  try {
    await store.put(songKey(householdId, taken.id), file.bytes, sniffed.type);
  } catch (err) {
    logSafely("song store failed", err);
    await db.delete(song).where(eq(song.id, taken.id));
    return { ok: false, error: "server" };
  }
  await db.update(song).set({ ready: true }).where(eq(song.id, taken.id));
  await announceSongs(db, householdId);
  return { ok: true, song: { id: taken.id, title, lullaby: false, bytes: file.bytes.byteLength, type: sniffed.type } };
}

export async function updateSong(db: Db, householdId: string, id: string, change: { title?: string; lullaby?: boolean }): Promise<boolean> {
  const set: { title?: string; lullaby?: boolean } = {};
  if (change.title !== undefined) {
    const t = cleanTitle(change.title);
    if (!t) return false;
    set.title = t;
  }
  if (change.lullaby !== undefined) set.lullaby = change.lullaby;
  if (Object.keys(set).length === 0) return false;
  const rows = await db
    .update(song)
    .set(set)
    .where(and(eq(song.householdId, householdId), eq(song.id, id), eq(song.ready, true)))
    .returning({ id: song.id });
  if (rows.length === 0) return false;
  await announceSongs(db, householdId);
  return true;
}

/** Puts the playlist in this order. Songs left out of `ids` keep their places after those named. */
export async function reorderSongs(db: Db, householdId: string, ids: string[]): Promise<boolean> {
  const unique = [...new Set(ids)];
  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: song.id })
      .from(song)
      .where(eq(song.householdId, householdId))
      .orderBy(asc(song.position), asc(song.createdAt));
    const known = new Set(rows.map((r) => r.id));
    const named = unique.filter((id) => known.has(id));
    const rest = rows.map((r) => r.id).filter((id) => !named.includes(id));
    const order = [...named, ...rest];
    for (let i = 0; i < order.length; i++) {
      await tx.update(song).set({ position: i }).where(and(eq(song.householdId, householdId), eq(song.id, order[i])));
    }
  });
  await announceSongs(db, householdId);
  return true;
}

/** Removes a song and its file. The row goes first, so it is never shown without its file. */
export async function deleteSong(db: Db, store: SongStore | null, householdId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(song)
    .where(and(eq(song.householdId, householdId), eq(song.id, id)))
    .returning({ id: song.id });
  if (rows.length === 0) return false;
  if (store) {
    await store.delete(songKey(householdId, id)).catch((err: unknown) => logSafely("song file delete failed", err));
  }
  await announceSongs(db, householdId);
  return true;
}

/** For tests and household clean-up: every song id of a household. */
export async function songIds(db: Db, householdId: string): Promise<string[]> {
  const rows = await db.select({ id: song.id }).from(song).where(eq(song.householdId, householdId));
  return rows.map((r) => r.id);
}
