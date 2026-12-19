import type { SongType } from "@/shared/songs";

/**
 * What an uploaded file really is, read from its bytes (never its name or the
 * browser's word), and its title from its own tags. Only MP3 and M4A (AAC or
 * Apple Lossless in an MP4 box) are taken: the iPad plays both. Copy-protected
 * iTunes files (.m4p) are refused, as no browser can play them.
 */

export type Sniffed = { ok: true; type: SongType; title: string | null } | { ok: false; error: "not_audio" | "protected" };

export function sniffSong(buf: Uint8Array): Sniffed {
  if (buf.length < 16) return { ok: false, error: "not_audio" };
  if (ascii(buf, 4, 4) === "ftyp") return sniffMp4(buf);
  return sniffMp3(buf);
}

function ascii(buf: Uint8Array, at: number, n: number): string {
  let s = "";
  for (let i = at; i < at + n && i < buf.length; i++) s += String.fromCharCode(buf[i]);
  return s;
}

const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
const syncsafe = (b: Uint8Array, at: number) => (b[at] << 21) | (b[at + 1] << 14) | (b[at + 2] << 7) | b[at + 3];

function indexOfAscii(buf: Uint8Array, text: string, from = 0): number {
  const first = text.charCodeAt(0);
  outer: for (let i = buf.indexOf(first, from); i !== -1 && i <= buf.length - text.length; i = buf.indexOf(first, i + 1)) {
    for (let j = 1; j < text.length; j++) if (buf[i + j] !== text.charCodeAt(j)) continue outer;
    return i;
  }
  return -1;
}

// MP3

/** A real MPEG audio frame header at `at` (layer I to III, a known bit rate and sample rate). */
function frameAt(b: Uint8Array, at: number): boolean {
  if (at + 4 > b.length || b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) return false;
  const version = (b[at + 1] >> 3) & 3;
  const layer = (b[at + 1] >> 1) & 3;
  const bitrate = b[at + 2] >> 4;
  const rate = (b[at + 2] >> 2) & 3;
  return version !== 1 && layer !== 0 && bitrate !== 0xf && bitrate !== 0 && rate !== 3;
}

function sniffMp3(buf: Uint8Array): Sniffed {
  let start = 0;
  let title: string | null = null;
  if (ascii(buf, 0, 3) === "ID3") {
    const footer = buf[5] & 0x10 ? 10 : 0;
    start = 10 + syncsafe(buf, 6) + footer;
    title = id3Title(buf);
  }
  // Some encoders leave padding before the first frame.
  const limit = Math.min(buf.length - 4, start + 64 * 1024);
  let found = false;
  for (let i = start; i <= limit; i++) {
    if (frameAt(buf, i)) {
      found = true;
      break;
    }
  }
  if (!found) return { ok: false, error: "not_audio" };
  return { ok: true, type: "audio/mpeg", title: title ?? id3v1Title(buf) };
}

function decodeText(enc: number, bytes: Uint8Array): string {
  let label = "latin1";
  let body = bytes;
  if (enc === 1) {
    if (bytes[0] === 0xfe && bytes[1] === 0xff) label = "utf-16be";
    else label = "utf-16le";
    if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) body = bytes.subarray(2);
  } else if (enc === 2) label = "utf-16be";
  else if (enc === 3) label = "utf-8";
  // The first of several values (they are separated by a null).
  return new TextDecoder(label).decode(body).split("\u0000")[0].trim();
}

/** The title frame (TIT2, or TT2 in version 2.2) of an ID3v2 tag. */
function id3Title(b: Uint8Array): string | null {
  const major = b[3];
  if (major < 2 || major > 4) return null;
  const end = Math.min(b.length, 10 + syncsafe(b, 6));
  let at = 10;
  if (b[5] & 0x40 && major >= 3) at += major === 4 ? syncsafe(b, 10) : 4 + u32(b, 10);
  const idLen = major === 2 ? 3 : 4;
  const head = major === 2 ? 6 : 10;
  while (at + head <= end) {
    const id = ascii(b, at, idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break; // padding
    const size = major === 2 ? (b[at + 3] << 16) | (b[at + 4] << 8) | b[at + 5] : major === 4 ? syncsafe(b, at + 4) : u32(b, at + 4);
    const body = at + head;
    if (size <= 0 || body + size > end) break;
    if (id === "TIT2" || id === "TT2") {
      const text = decodeText(b[body], b.subarray(body + 1, body + size));
      return text || null;
    }
    at = body + size;
  }
  return null;
}

/** The old 128-byte tag at the end of the file. */
function id3v1Title(b: Uint8Array): string | null {
  const at = b.length - 128;
  if (at < 0 || ascii(b, at, 3) !== "TAG") return null;
  const t = new TextDecoder("latin1").decode(b.subarray(at + 3, at + 33)).split("\u0000")[0].trim();
  return t || null;
}

// M4A

type Box = { type: string; start: number; end: number };

function* boxes(b: Uint8Array, from: number, to: number): Generator<Box> {
  let at = from;
  while (at + 8 <= to) {
    let size = u32(b, at);
    let head = 8;
    if (size === 1) {
      if (at + 16 > to) return;
      size = u32(b, at + 8) * 2 ** 32 + u32(b, at + 12);
      head = 16;
    } else if (size === 0) size = to - at;
    if (size < head || at + size > to) return;
    yield { type: ascii(b, at + 4, 4), start: at + head, end: at + size };
    at += size;
  }
}

const child = (b: Uint8Array, parent: { start: number; end: number }, type: string) => {
  for (const box of boxes(b, parent.start, parent.end)) if (box.type === type) return box;
  return null;
};

const AUDIO_BRANDS = new Set(["M4A ", "M4B ", "mp42", "mp41", "isom", "iso2", "iso5", "iso6", "dash", "3gp4", "3gp5", "f4a "]);

function sniffMp4(buf: Uint8Array): Sniffed {
  const ftypSize = u32(buf, 0);
  const brands: string[] = [ascii(buf, 8, 4)];
  for (let at = 16; at + 4 <= Math.min(ftypSize, 256); at += 4) brands.push(ascii(buf, at, 4));
  if (brands.includes("M4P ") || indexOfAscii(buf, "drms") !== -1) return { ok: false, error: "protected" };
  if (!brands.some((b) => AUDIO_BRANDS.has(b))) return { ok: false, error: "not_audio" };
  const whole = { start: 0, end: buf.length };
  const moov = child(buf, whole, "moov");
  // A sound track ("soun" handler) somewhere in the file.
  if (indexOfAscii(buf, "soun") === -1) return { ok: false, error: "not_audio" };
  return { ok: true, type: "audio/mp4", title: moov ? mp4Title(buf, moov) : null };
}

/** moov / udta / meta / ilst / ©nam / data. */
function mp4Title(b: Uint8Array, moov: Box): string | null {
  const udta = child(b, moov, "udta");
  const meta = (udta && child(b, udta, "meta")) ?? child(b, moov, "meta");
  if (!meta) return null;
  // meta is a "full box": 4 bytes of version and flags first (most files); a few writers leave them out.
  const ilst = child(b, { start: meta.start + 4, end: meta.end }, "ilst") ?? child(b, meta, "ilst");
  if (!ilst) return null;
  const nam = child(b, ilst, "©nam");
  if (!nam) return null;
  const data = child(b, nam, "data");
  if (!data || data.end - data.start < 8) return null;
  const text = new TextDecoder("utf-8").decode(b.subarray(data.start + 8, data.end)).replace(/\u0000/g, "").trim();
  return text || null;
}
