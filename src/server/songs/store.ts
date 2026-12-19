import { createHash, createHmac } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Where the song files are kept: a private Railway Storage Bucket, spoken to
 * with the S3 API (signed requests, AWS Signature Version 4). Its address and
 * keys come from Railway variables (SONGS_*, see .env.example); they never
 * leave the server, and files are passed on only by /api/songs/[id]/file,
 * which checks who is asking.
 *
 * With no bucket set up, development keeps the files in a folder under the
 * system's temporary folder instead. A production build run on a computer
 * (screenshots, never on Railway) may name a folder in SONGS_LOCAL_DIR.
 */

export type StoredFile = { status: 200 | 206; body: ReadableStream<Uint8Array>; length: number | null; range: string | null };

export interface SongStore {
  put(key: string, body: Uint8Array, type: string): Promise<void>;
  /** The file, or part of it for a Range header ("bytes=0-"); null if it isn't there. */
  get(key: string, range: string | null): Promise<StoredFile | null>;
  delete(key: string): Promise<void>;
}

export type BucketConfig = {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Path-style addresses (endpoint/bucket/key) instead of bucket.endpoint/key. */
  pathStyle: boolean;
};

export function bucketConfig(env: Record<string, string | undefined> = process.env): BucketConfig | null {
  const endpoint = env.SONGS_ENDPOINT?.trim();
  const bucket = env.SONGS_BUCKET?.trim();
  const accessKeyId = env.SONGS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.SONGS_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return {
    endpoint: endpoint.replace(/\/+$/, ""),
    bucket,
    region: env.SONGS_REGION?.trim() || "auto",
    accessKeyId,
    secretAccessKey,
    pathStyle: env.SONGS_PATH_STYLE === "1" || env.SONGS_PATH_STYLE === "true",
  };
}

let cached: SongStore | null | undefined;

/** The store, or null when none is set up (production with no bucket variables). */
export function songStore(env: Record<string, string | undefined> = process.env): SongStore | null {
  if (cached !== undefined && env === process.env) return cached;
  const cfg = bucketConfig(env);
  const onRailway = !!(env.RAILWAY_ENVIRONMENT_NAME || env.RAILWAY_ENVIRONMENT || env.RAILWAY_PROJECT_ID);
  const local = env.SONGS_LOCAL_DIR?.trim();
  const store = cfg
    ? bucketStore(cfg)
    : local && !onRailway
      ? folderStore(local)
      : env.NODE_ENV === "production"
        ? null
        : folderStore(path.join(tmpdir(), "home-os-songs"));
  if (env === process.env) cached = store;
  return store;
}

// Signature Version 4

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();
export const EMPTY_SHA256 = sha256("");

/** Every path segment percent-encoded as S3 expects (RFC 3986 unreserved characters kept). */
const encodePath = (p: string) =>
  p
    .split("/")
    .map((seg) => encodeURIComponent(seg).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join("/");

/**
 * The Authorization header for a request. `headers` must include host,
 * x-amz-date and x-amz-content-sha256; all of them are signed.
 */
export function signV4(opts: {
  method: string;
  path: string;
  query?: string;
  headers: Record<string, string>;
  payloadHash: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  service?: string;
}): string {
  const service = opts.service ?? "s3";
  const amzDate = opts.headers["x-amz-date"];
  const day = amzDate.slice(0, 8);
  const names = Object.keys(opts.headers)
    .map((h) => h.toLowerCase())
    .sort();
  const lower = Object.fromEntries(Object.entries(opts.headers).map(([k, v]) => [k.toLowerCase(), v]));
  const canonicalHeaders = names.map((n) => `${n}:${lower[n].trim().replace(/\s+/g, " ")}\n`).join("");
  const signed = names.join(";");
  const canonical = [opts.method, encodePath(opts.path), opts.query ?? "", canonicalHeaders, signed, opts.payloadHash].join("\n");
  const scope = `${day}/${opts.region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${opts.secretAccessKey}`, day), opts.region), service), "aws4_request");
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  return `AWS4-HMAC-SHA256 Credential=${opts.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`;
}

const amzDateOf = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export function bucketStore(cfg: BucketConfig, http: typeof fetch = fetch, clock: () => Date = () => new Date()): SongStore {
  const base = new URL(cfg.endpoint);
  const address = (key: string) => {
    const host = cfg.pathStyle ? base.host : `${cfg.bucket}.${base.host}`;
    const p = cfg.pathStyle ? `/${cfg.bucket}/${key}` : `/${key}`;
    return { host, path: p, url: `${base.protocol}//${host}${encodePath(p)}` };
  };
  const send = (method: string, key: string, extra: Record<string, string>, payloadHash: string, body?: Uint8Array) => {
    const a = address(key);
    const headers: Record<string, string> = { host: a.host, "x-amz-date": amzDateOf(clock()), "x-amz-content-sha256": payloadHash, ...extra };
    const authorization = signV4({ method, path: a.path, headers, payloadHash, region: cfg.region, accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey });
    const { host: _host, ...rest } = headers;
    void _host;
    return http(a.url, { method, headers: { ...rest, authorization }, body: body as BodyInit | undefined, cache: "no-store" });
  };
  return {
    async put(key, body, type) {
      const res = await send("PUT", key, { "content-type": type }, sha256(body), body);
      if (!res.ok) throw new Error(`bucket put ${res.status}`);
    },
    async get(key, range) {
      const res = await send("GET", key, range ? { range } : {}, EMPTY_SHA256);
      if (res.status === 404) return null;
      if (!(res.status === 200 || res.status === 206) || !res.body) throw new Error(`bucket get ${res.status}`);
      const len = res.headers.get("content-length");
      return { status: res.status, body: res.body, length: len ? Number(len) : null, range: res.headers.get("content-range") };
    },
    async delete(key) {
      const res = await send("DELETE", key, {}, EMPTY_SHA256);
      if (!res.ok && res.status !== 404) throw new Error(`bucket delete ${res.status}`);
    },
  };
}

/** Development only: files in a local folder. Honours a simple "bytes=a-b" range. */
export function folderStore(dir: string): SongStore {
  const file = (key: string) => path.join(dir, key.replace(/[^a-zA-Z0-9-]/g, "_"));
  return {
    async put(key, body) {
      await mkdir(dir, { recursive: true });
      await writeFile(file(key), body);
    },
    async get(key, range) {
      const f = file(key);
      const size = await stat(f).then(
        (s) => s.size,
        () => null,
      );
      if (size === null) return null;
      const all = await readFile(f);
      const m = range?.match(/^bytes=(\d*)-(\d*)$/);
      if (m && (m[1] || m[2])) {
        const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
        const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        const part = all.subarray(start, end + 1);
        return { status: 206, body: streamOf(part), length: part.length, range: `bytes ${start}-${end}/${size}` };
      }
      return { status: 200, body: streamOf(all), length: size, range: null };
    },
    async delete(key) {
      await rm(file(key), { force: true });
    },
  };
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(c) {
      c.enqueue(bytes);
      c.close();
    },
  });
}
