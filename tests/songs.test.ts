import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import type { Db } from "@/server/db/client";
import { session, song } from "@/server/db/schema";
import { hashToken, newToken } from "@/server/auth/crypto";
import { claimPairingCode, createPairingCode } from "@/server/auth/pairing";
import { DEVICE_COOKIE, SESSION_COOKIE } from "@/server/auth/viewer";
import { setGuest } from "@/server/guest";
import { addSong, deleteSong, findSong, listSongs, reorderSongs, songKey, updateSong } from "@/server/songs";
import { sniffSong } from "@/server/songs/audio";
import { bucketConfig, bucketStore, signV4, type SongStore } from "@/server/songs/store";
import { SONG_LIMITS, titleFromFileName } from "@/shared/songs";
import { freshDb, seedHousehold } from "./setup/db";

/**
 * Songs: what an upload really is (read from its bytes), its title from its
 * tags, the limits (60 songs, 500 MB, 50 MB a file) even for uploads at the
 * same moment, the signed requests to the private bucket, and who may reach
 * the files: adults upload; a paired screen (guest mode too) only listens;
 * another household never.
 * Every file here is made up in the test: a few bytes of valid headers, no real music.
 */

// Made-up audio files

/** One MPEG-1 layer III frame header (128 kbit/s, 44.1 kHz) and some silence. */
const FRAME = [0xff, 0xfb, 0x90, 0x64, ...new Array(400).fill(0)];
const syncsafe = (n: number) => [(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f];
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function id3Frame(version: 2 | 3 | 4, id: string, text: number[], enc: number) {
  const body = [enc, ...text];
  if (version === 2) return [...ascii(id), (body.length >> 16) & 0xff, (body.length >> 8) & 0xff, body.length & 0xff, ...body];
  return [...ascii(id), ...(version === 4 ? syncsafe(body.length) : be32(body.length)), 0, 0, ...body];
}

function mp3(opts: { version?: 2 | 3 | 4; title?: string; enc?: 0 | 1 | 3 } = {}) {
  const version = opts.version ?? 3;
  if (opts.title === undefined) return new Uint8Array(FRAME);
  const enc = opts.enc ?? 0;
  const text =
    enc === 1
      ? [0xff, 0xfe, ...[...opts.title].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])]
      : enc === 3
        ? [...new TextEncoder().encode(opts.title)]
        : ascii(opts.title);
  const frames = [...id3Frame(version, version === 2 ? "TP1" : "TPE1", ascii("Someone"), 0), ...id3Frame(version, version === 2 ? "TT2" : "TIT2", text, enc)];
  const padded = [...frames, ...new Array(20).fill(0)];
  return new Uint8Array([...ascii("ID3"), version, 0, 0, ...syncsafe(padded.length), ...padded, ...FRAME]);
}

const box = (type: string, ...children: number[][]) => {
  const body = children.flat();
  return [...be32(8 + body.length), ...ascii(type), ...body];
};

function m4a(opts: { brand?: string; title?: string; drm?: boolean } = {}) {
  const ftyp = box("ftyp", ascii(opts.brand ?? "M4A "), be32(0), ascii("M4A "), ascii("mp42"), ascii("isom"));
  const hdlr = box("hdlr", be32(0), be32(0), ascii("soun"), new Array(12).fill(0), [0]);
  const stsd = opts.drm ? box("stsd", be32(0), be32(1), box("drms", new Array(8).fill(0))) : box("stsd", be32(0), be32(1), box("mp4a", new Array(8).fill(0)));
  const trak = box("trak", box("mdia", hdlr, box("minf", box("stbl", stsd))));
  const meta = opts.title
    ? box("udta", box("meta", be32(0), box("hdlr", be32(0), be32(0), ascii("mdir"), new Array(12).fill(0), [0]), box("ilst", box("©nam", box("data", be32(1), be32(0), [...new TextEncoder().encode(opts.title)])))))
    : [];
  const moov = box("moov", trak, meta);
  return new Uint8Array([...ftyp, ...moov, ...box("mdat", new Array(64).fill(0))]);
}

describe("what an upload really is", () => {
  it("an MP3 with its title in an ID3 tag, in every version and text encoding", () => {
    expect(sniffSong(mp3({ version: 3, title: "Rainy Day Tune" }))).toEqual({ ok: true, type: "audio/mpeg", title: "Rainy Day Tune" });
    expect(sniffSong(mp3({ version: 3, title: "Rainy Day Tune", enc: 1 }))).toMatchObject({ title: "Rainy Day Tune" });
    expect(sniffSong(mp3({ version: 4, title: "Lune et étoiles", enc: 3 }))).toMatchObject({ title: "Lune et étoiles" });
    expect(sniffSong(mp3({ version: 2, title: "Old Tag Song" }))).toMatchObject({ title: "Old Tag Song" });
  });

  it("an MP3 with no tag, or with only the old tag at the end", () => {
    expect(sniffSong(mp3())).toEqual({ ok: true, type: "audio/mpeg", title: null });
    const v1 = new Uint8Array([...FRAME, ...ascii("TAG"), ...ascii("Tail Tag Tune".padEnd(30, "\u0000")), ...new Array(95).fill(0)]);
    expect(v1.length - FRAME.length).toBe(128);
    expect(sniffSong(v1)).toMatchObject({ ok: true, title: "Tail Tag Tune" });
  });

  it("an M4A with its title in the iTunes tags, or none", () => {
    expect(sniffSong(m4a({ title: "Garden Song" }))).toEqual({ ok: true, type: "audio/mp4", title: "Garden Song" });
    expect(sniffSong(m4a())).toEqual({ ok: true, type: "audio/mp4", title: null });
  });

  it("refuses copy-protected iTunes files", () => {
    expect(sniffSong(m4a({ brand: "M4P " }))).toEqual({ ok: false, error: "protected" });
    expect(sniffSong(m4a({ drm: true }))).toEqual({ ok: false, error: "protected" });
  });

  it("refuses anything else, whatever its name says", () => {
    expect(sniffSong(new TextEncoder().encode("Not really a song, just text renamed to .mp3"))).toEqual({ ok: false, error: "not_audio" });
    expect(sniffSong(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(64).fill(0)]))).toEqual({ ok: false, error: "not_audio" });
    // An ID3 tag with no audio after it.
    const tagOnly = mp3({ title: "Empty" }).slice(0, -FRAME.length);
    expect(sniffSong(tagOnly)).toEqual({ ok: false, error: "not_audio" });
    expect(sniffSong(m4a({ brand: "qt  " }).map((b, i, all) => (i >= 16 && i < 28 ? 0x20 : all[i])))).toEqual({ ok: false, error: "not_audio" });
  });

  it("takes a tidy title from a file name when there are no tags", () => {
    expect(titleFromFileName("01 - rainy_day_tune.mp3")).toBe("rainy day tune");
    expect(titleFromFileName("Garden Song.m4a")).toBe("Garden Song");
    expect(titleFromFileName("7 Little Steps.mp3")).toBe("7 Little Steps");
    expect(titleFromFileName("03 Little Steps.mp3")).toBe("Little Steps");
    expect(titleFromFileName("3. Little Steps.mp3")).toBe("Little Steps");
    expect(titleFromFileName(".mp3")).toBe("Untitled song");
    expect(titleFromFileName("x".repeat(300) + ".mp3")).toHaveLength(SONG_LIMITS.title);
  });
});

describe("the private bucket", () => {
  it("signs requests exactly as AWS documents (Signature Version 4, GET with a range)", () => {
    // The worked example from the Amazon S3 API reference ("Example: GET Object").
    const auth = signV4({
      method: "GET",
      path: "/test.txt",
      headers: {
        host: "examplebucket.s3.amazonaws.com",
        range: "bytes=0-9",
        "x-amz-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        "x-amz-date": "20130524T000000Z",
      },
      payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      region: "us-east-1",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    });
    expect(auth).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
  });

  it("never keeps files on the server's own disk on Railway, even if a local folder is named", async () => {
    const { songStore } = await import("@/server/songs/store");
    expect(songStore({ NODE_ENV: "production" })).toBeNull();
    expect(songStore({ NODE_ENV: "production", SONGS_LOCAL_DIR: "/tmp/x", RAILWAY_ENVIRONMENT_NAME: "production" })).toBeNull();
    expect(songStore({ NODE_ENV: "production", SONGS_LOCAL_DIR: "/tmp/x" })).not.toBeNull();
  });

  it("needs all four variables; region defaults to auto", () => {
    expect(bucketConfig({})).toBeNull();
    expect(bucketConfig({ SONGS_ENDPOINT: "https://store.example", SONGS_BUCKET: "b", SONGS_ACCESS_KEY_ID: "k" })).toBeNull();
    expect(
      bucketConfig({ SONGS_ENDPOINT: "https://store.example/", SONGS_BUCKET: "b", SONGS_ACCESS_KEY_ID: "k", SONGS_SECRET_ACCESS_KEY: "s" }),
    ).toMatchObject({ endpoint: "https://store.example", region: "auto", pathStyle: false });
  });

  it("puts, gets a range and deletes at the bucket's own address, signed, with the keys never sent", async () => {
    const sent: { url: string; method: string; headers: Record<string, string>; body?: unknown }[] = [];
    const http = (async (url: string, init: RequestInit) => {
      sent.push({ url, method: init.method!, headers: init.headers as Record<string, string>, body: init.body });
      if (init.method === "GET") return new Response("abc", { status: 206, headers: { "content-range": "bytes 0-2/10", "content-length": "3" } });
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    const cfg = { endpoint: "https://store.example", bucket: "songs-x1", region: "auto", accessKeyId: "AKID", secretAccessKey: "SECRET", pathStyle: false };
    const store = bucketStore(cfg, http, () => new Date("2026-12-21T04:00:00Z"));
    await store.put("songs/h1/s1", new Uint8Array([1, 2, 3]), "audio/mpeg");
    const got = await store.get("songs/h1/s1", "bytes=0-2");
    await store.delete("songs/h1/s1");
    expect(sent.map((s) => [s.method, s.url])).toEqual([
      ["PUT", "https://songs-x1.store.example/songs/h1/s1"],
      ["GET", "https://songs-x1.store.example/songs/h1/s1"],
      ["DELETE", "https://songs-x1.store.example/songs/h1/s1"],
    ]);
    for (const s of sent) {
      expect(s.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKID\/20261221\/auto\/s3\/aws4_request, SignedHeaders=/);
      expect(JSON.stringify(s.headers)).not.toContain("SECRET");
    }
    expect(sent[0].headers["x-amz-content-sha256"]).toBe("039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81");
    expect(sent[1].headers.range).toBe("bytes=0-2");
    expect(got).toMatchObject({ status: 206, length: 3, range: "bytes 0-2/10" });
    const pathStyle = bucketStore({ ...cfg, pathStyle: true }, http);
    await pathStyle.delete("songs/h1/s1");
    expect(sent.at(-1)!.url).toBe("https://store.example/songs-x1/songs/h1/s1");
  });
});

/** A store in memory, which can be told to fail. */
function memoryStore(): SongStore & { files: Map<string, Uint8Array>; failNext: boolean } {
  const files = new Map<string, Uint8Array>();
  const store = {
    files,
    failNext: false,
    async put(key: string, body: Uint8Array) {
      if (store.failNext) {
        store.failNext = false;
        throw new Error("bucket put 500");
      }
      files.set(key, body);
    },
    async get(key: string) {
      const f = files.get(key);
      return f ? { status: 200 as const, body: new Response(f as unknown as BodyInit).body!, length: f.length, range: null } : null;
    },
    async delete(key: string) {
      files.delete(key);
    },
  };
  return store;
}

describe("the playlist in the database", () => {
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await freshDb());
  });
  afterAll(async () => close());

  const fill = async (householdId: string, n: number, bytes = 1000) => {
    for (let i = 0; i < n; i++) await db.insert(song).values({ householdId, title: `Filler ${i}`, bytes, type: "audio/mpeg", position: i, ready: true });
  };

  it("adds a song with its tag title, stores the file, and lists it", async () => {
    const fam = await seedHousehold(db, "s-add");
    const store = memoryStore();
    const r = await addSong(db, store, fam.householdId, { bytes: mp3({ title: "Rainy Day Tune" }), fallbackTitle: "ignored" });
    expect(r).toMatchObject({ ok: true, song: { title: "Rainy Day Tune", type: "audio/mpeg", lullaby: false } });
    if (!r.ok) return;
    expect(store.files.has(songKey(fam.householdId, r.song.id))).toBe(true);
    expect((await listSongs(db, fam.householdId)).songs.map((s) => s.title)).toEqual(["Rainy Day Tune"]);
    const untagged = await addSong(db, store, fam.householdId, { bytes: m4a(), fallbackTitle: "garden song" });
    expect(untagged).toMatchObject({ ok: true, song: { title: "garden song", type: "audio/mp4" } });
  });

  it("refuses a file that isn't audio, a protected one, and one over 50 MB, storing nothing", async () => {
    const fam = await seedHousehold(db, "s-bad");
    const store = memoryStore();
    expect(await addSong(db, store, fam.householdId, { bytes: new TextEncoder().encode("hello hello hello"), fallbackTitle: "x" })).toEqual({ ok: false, error: "not_audio" });
    expect(await addSong(db, store, fam.householdId, { bytes: m4a({ brand: "M4P " }), fallbackTitle: "x" })).toEqual({ ok: false, error: "protected" });
    const big = new Uint8Array(SONG_LIMITS.fileBytes + 1);
    big.set(FRAME);
    expect(await addSong(db, store, fam.householdId, { bytes: big, fallbackTitle: "x" })).toEqual({ ok: false, error: "too_big" });
    expect(store.files.size).toBe(0);
    expect(await db.select().from(song).where(eq(song.householdId, fam.householdId))).toEqual([]);
  });

  it("holds at most 60 songs, even when two uploads arrive at the same moment", async () => {
    const fam = await seedHousehold(db, "s-count");
    await fill(fam.householdId, SONG_LIMITS.count - 1);
    const store = memoryStore();
    const both = await Promise.all([
      addSong(db, store, fam.householdId, { bytes: mp3({ title: "One" }), fallbackTitle: "x" }),
      addSong(db, store, fam.householdId, { bytes: mp3({ title: "Two" }), fallbackTitle: "x" }),
    ]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.find((r) => !r.ok)).toEqual({ ok: false, error: "too_many" });
    expect((await listSongs(db, fam.householdId)).songs).toHaveLength(SONG_LIMITS.count);
  });

  it("holds at most 500 MB in all", async () => {
    const fam = await seedHousehold(db, "s-bytes");
    // 100 bytes left: less than the smallest song here.
    await fill(fam.householdId, 10, SONG_LIMITS.totalBytes / 10 - 10);
    const store = memoryStore();
    const r = await addSong(db, store, fam.householdId, { bytes: mp3({ title: "One more" }), fallbackTitle: "x" });
    expect(r).toEqual({ ok: false, error: "full" });
  });

  it("an upload whose file couldn't be stored leaves nothing behind; one stopped half way stops holding room after an hour", async () => {
    const fam = await seedHousehold(db, "s-fail");
    const store = memoryStore();
    store.failNext = true;
    expect(await addSong(db, store, fam.householdId, { bytes: mp3(), fallbackTitle: "x" })).toEqual({ ok: false, error: "server" });
    expect(await db.select().from(song).where(eq(song.householdId, fam.householdId))).toEqual([]);
    // 59 ready and one stuck half way, from two hours ago.
    await fill(fam.householdId, SONG_LIMITS.count - 1);
    await db.insert(song).values({ householdId: fam.householdId, title: "Stuck", bytes: 10, type: "audio/mpeg", position: 99, ready: false, createdAt: new Date(Date.now() - 2 * 60 * 60_000) });
    expect(await addSong(db, store, fam.householdId, { bytes: mp3(), fallbackTitle: "Last" })).toMatchObject({ ok: true });
    expect((await listSongs(db, fam.householdId)).songs.map((s) => s.title)).not.toContain("Stuck");
  });

  it("renames, marks lullabies, reorders and deletes (with the file); another household can't touch them", async () => {
    const fam = await seedHousehold(db, "s-edit");
    const other = await seedHousehold(db, "s-other");
    const store = memoryStore();
    const ids: string[] = [];
    for (const t of ["First", "Second", "Third"]) {
      const r = await addSong(db, store, fam.householdId, { bytes: mp3({ title: t }), fallbackTitle: t });
      if (r.ok) ids.push(r.song.id);
    }
    expect(await updateSong(db, fam.householdId, ids[0], { title: "  Morning\nsong  " })).toBe(true);
    expect(await updateSong(db, fam.householdId, ids[1], { lullaby: true })).toBe(true);
    expect(await updateSong(db, fam.householdId, ids[1], { title: "   " })).toBe(false);
    await reorderSongs(db, fam.householdId, [ids[2], ids[0]]);
    expect((await listSongs(db, fam.householdId)).songs.map((s) => [s.title, s.lullaby])).toEqual([
      ["Third", false],
      ["Morning song", false],
      ["Second", true],
    ]);
    // The other household.
    expect(await findSong(db, other.householdId, ids[0])).toBeNull();
    expect(await updateSong(db, other.householdId, ids[0], { title: "Mine now" })).toBe(false);
    expect(await deleteSong(db, store, other.householdId, ids[0])).toBe(false);
    await reorderSongs(db, other.householdId, [ids[1], ids[0]]);
    expect((await listSongs(db, fam.householdId)).songs[0].title).toBe("Third");
    expect((await listSongs(db, other.householdId)).songs).toEqual([]);
    // Delete.
    expect(await deleteSong(db, store, fam.householdId, ids[0])).toBe(true);
    expect(store.files.has(songKey(fam.householdId, ids[0]))).toBe(false);
    expect((await listSongs(db, fam.householdId)).songs).toHaveLength(2);
  });
});

describe("who reaches the songs (the API routes)", () => {
  let db: Db;
  let close: () => Promise<void>;
  let url: string;
  const saved = { db: process.env.DATABASE_URL };
  beforeAll(async () => {
    ({ db, close, url } = await freshDb());
    process.env.DATABASE_URL = url;
  });
  afterAll(async () => {
    process.env.DATABASE_URL = saved.db;
    await close();
  });

  async function adultCookie(userId: string) {
    const token = newToken();
    await db.insert(session).values({ userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 60 * 60_000) });
    return `${SESSION_COOKIE}=${token}`;
  }
  async function screenCookie(householdId: string, userId: string) {
    const { code } = await createPairingCode(db, householdId, userId);
    const claimed = await claimPairingCode(db, code, "Kitchen iPad", "10.0.0.9");
    if (claimed.status !== "ok") throw new Error("pairing failed");
    return `${DEVICE_COOKIE}=${claimed.token}`;
  }
  const req = (path: string, init: { method?: string; cookie?: string; headers?: Record<string, string>; body?: BodyInit } = {}) =>
    new NextRequest(`http://localhost:3000${path}`, {
      method: init.method ?? "GET",
      headers: { host: "localhost:3000", ...(init.cookie ? { cookie: init.cookie } : {}), ...init.headers },
      body: init.body,
    });

  it("adults upload; the kitchen screen lists and plays, in guest mode too; nobody else gets anything", async () => {
    const list = await import("@/app/api/songs/route");
    const one = await import("@/app/api/songs/[id]/route");
    const file = await import("@/app/api/songs/[id]/file/route");
    const fam = await seedHousehold(db, "r-home");
    const other = await seedHousehold(db, "r-other");
    const adult = await adultCookie(fam.amal.id);
    const screen = await screenCookie(fam.householdId, fam.amal.id);
    const otherScreen = await screenCookie(other.householdId, other.amal.id);
    const bytes = mp3({ title: "Rainy Day Tune" });
    const upload = (cookie?: string) =>
      list.POST(req("/api/songs", { method: "POST", cookie, headers: { "x-song-name": encodeURIComponent("rainy.mp3"), "content-type": "audio/mpeg" }, body: bytes }));

    expect((await upload()).status).toBe(401);
    expect((await upload(screen)).status).toBe(403);
    const added = await upload(adult);
    expect(added.status).toBe(200);
    const { song: s } = (await added.json()) as { song: { id: string; title: string } };
    expect(s.title).toBe("Rainy Day Tune");

    expect((await list.GET(req("/api/songs"))).status).toBe(401);
    await setGuest(db, fam.householdId, true);
    const seen = await list.GET(req("/api/songs", { cookie: screen }));
    expect(seen.status).toBe(200);
    expect(((await seen.json()) as { songs: { title: string }[] }).songs.map((x) => x.title)).toEqual(["Rainy Day Tune"]);

    const ctx = { params: Promise.resolve({ id: s.id }) };
    const whole = await file.GET(req(`/api/songs/${s.id}/file`, { cookie: screen }), ctx);
    expect(whole.status).toBe(200);
    expect(whole.headers.get("content-type")).toBe("audio/mpeg");
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(bytes);
    const part = await file.GET(req(`/api/songs/${s.id}/file`, { cookie: screen, headers: { range: "bytes=0-2" } }), { params: Promise.resolve({ id: s.id }) });
    expect(part.status).toBe(206);
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([0x49, 0x44, 0x33]);

    expect((await file.GET(req(`/api/songs/${s.id}/file`), { params: Promise.resolve({ id: s.id }) })).status).toBe(401);
    expect((await file.GET(req(`/api/songs/${s.id}/file`, { cookie: otherScreen }), { params: Promise.resolve({ id: s.id }) })).status).toBe(404);
    const theirs = await list.GET(req("/api/songs", { cookie: otherScreen }));
    expect(((await theirs.json()) as { songs: unknown[] }).songs).toEqual([]);

    // The screen can't change or delete; an adult can.
    const patch = (cookie: string) =>
      one.PATCH(req(`/api/songs/${s.id}`, { method: "PATCH", cookie, headers: { "content-type": "application/json" }, body: JSON.stringify({ lullaby: true }) }), {
        params: Promise.resolve({ id: s.id }),
      });
    expect((await patch(screen)).status).toBe(403);
    expect((await patch(adult)).status).toBe(200);
    expect((await one.DELETE(req(`/api/songs/${s.id}`, { method: "DELETE", cookie: screen }), { params: Promise.resolve({ id: s.id }) })).status).toBe(403);
    expect((await one.DELETE(req(`/api/songs/${s.id}`, { method: "DELETE", cookie: adult }), { params: Promise.resolve({ id: s.id }) })).status).toBe(200);
    expect((await file.GET(req(`/api/songs/${s.id}/file`, { cookie: screen }), { params: Promise.resolve({ id: s.id }) })).status).toBe(404);
  });

  it("refuses an upload from another site", async () => {
    const list = await import("@/app/api/songs/route");
    const fam = await seedHousehold(db, "r-csrf");
    const adult = await adultCookie(fam.amal.id);
    const res = await list.POST(req("/api/songs", { method: "POST", cookie: adult, headers: { origin: "https://evil.example" }, body: mp3() }));
    expect(res.status).toBe(400);
  });
});
