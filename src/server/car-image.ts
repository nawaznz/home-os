import { inflateSync } from "node:zlib";
import { CAR_IMAGE_MAX_BYTES, CAR_IMAGE_MAX_SIDE, type CarImageType } from "@/shared/cars";

/**
 * Checks an uploaded car picture by its bytes, not by what the phone says it
 * is: a PNG or WebP, small enough, and with transparency (so the car sits on
 * the kitchen screen's road rather than in a box). Nothing is decoded beyond
 * the header.
 */

export type CarImageInfo = { type: CarImageType; width: number; height: number; alpha: boolean };
export type CarImageError = "too_big" | "not_png_or_webp" | "too_large_pixels" | "not_transparent";

const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

export function inspectCarImage(b: Uint8Array): CarImageInfo | null {
  // PNG: signature, then IHDR (width, height, bit depth, colour type). Alpha: colour type 4 or 6, or a tRNS chunk.
  if (b.length > 33 && b[0] === 0x89 && ascii(b, 1, 3) === "PNG" && ascii(b, 12, 4) === "IHDR") {
    const colourType = b[25];
    let alpha = colourType === 4 || colourType === 6;
    for (let i = 8; !alpha && i + 8 <= b.length; ) {
      const len = u32be(b, i);
      const kind = ascii(b, i + 4, 4);
      if (kind === "tRNS") alpha = true;
      if (kind === "IDAT" || kind === "IEND") break;
      i += 12 + len;
    }
    return { type: "image/png", width: u32be(b, 16), height: u32be(b, 20), alpha };
  }
  // WebP: RIFF....WEBP, then VP8X (extended, with an alpha flag), VP8L (lossless) or VP8 (lossy, no alpha).
  if (b.length > 30 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    const chunk = ascii(b, 12, 4);
    if (chunk === "VP8X") {
      return { type: "image/webp", width: u24le(b, 24) + 1, height: u24le(b, 27) + 1, alpha: (b[20] & 0x10) !== 0 };
    }
    if (chunk === "VP8L" && b[20] === 0x2f) {
      const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
      return { type: "image/webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, alpha: ((bits >>> 28) & 1) === 1 };
    }
    if (chunk === "VP8 ") return { type: "image/webp", width: 0, height: 0, alpha: false };
  }
  return null;
}

/** A cut-out car leaves plenty of see-through background: at least this share of the pixels. */
export const MIN_SEE_THROUGH = 0.05;

export function checkCarImage(b: Uint8Array): CarImageInfo | CarImageError {
  if (b.length > CAR_IMAGE_MAX_BYTES) return "too_big";
  const info = inspectCarImage(b);
  if (!info) return "not_png_or_webp";
  if (!info.alpha) return "not_transparent";
  if (info.width < 1 || info.height < 1 || info.width > CAR_IMAGE_MAX_SIDE || info.height > CAR_IMAGE_MAX_SIDE) return "too_large_pixels";
  // Most apps save every PNG with an alpha channel, even a photo with its background still there, so look at the pixels.
  // (WebP encoders drop the alpha channel when nothing is see-through, so its header is enough.)
  if (info.type === "image/png") {
    const share = pngSeeThrough(b, info.width, info.height);
    if (share !== null && share < MIN_SEE_THROUGH) return "not_transparent";
  }
  return info;
}

/**
 * The share of a PNG's pixels that are mostly see-through (alpha under 32), for
 * 8- or 16-bit greyscale-alpha or RGBA, not interlaced; null for other kinds
 * (paletted with tRNS, interlaced), which are taken on their header.
 */
export function pngSeeThrough(b: Uint8Array, width: number, height: number): number | null {
  const depth = b[24];
  const colourType = b[25];
  const interlaced = b[28] !== 0;
  if (interlaced || (colourType !== 6 && colourType !== 4) || (depth !== 8 && depth !== 16)) return null;
  const channels = colourType === 6 ? 4 : 2;
  const bpp = (channels * depth) / 8;
  const stride = width * bpp;
  const parts: Uint8Array[] = [];
  for (let i = 8; i + 8 <= b.length; ) {
    const len = u32be(b, i);
    const kind = ascii(b, i + 4, 4);
    if (kind === "IDAT") parts.push(b.subarray(i + 8, i + 8 + len));
    if (kind === "IEND") break;
    i += 12 + len;
  }
  let raw: Uint8Array;
  try {
    raw = inflateSync(Buffer.concat(parts), { maxOutputLength: (stride + 1) * height });
  } catch {
    return null;
  }
  if (raw.length < (stride + 1) * height) return null;
  const prev = new Uint8Array(stride);
  const row = new Uint8Array(stride);
  let clear = 0;
  for (let y = 0; y < height; y++) {
    const at = y * (stride + 1);
    const filter = raw[at];
    for (let x = 0; x < stride; x++) {
      const v = raw[at + 1 + x];
      const left = x >= bpp ? row[x - bpp] : 0;
      const up = prev[x];
      const upLeft = x >= bpp ? prev[x - bpp] : 0;
      let out = v;
      if (filter === 1) out = v + left;
      else if (filter === 2) out = v + up;
      else if (filter === 3) out = v + ((left + up) >> 1);
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        out = v + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
      }
      row[x] = out & 255;
    }
    // Alpha is the last channel; for 16-bit its high byte is enough.
    for (let x = 0; x < width; x++) if (row[x * bpp + bpp - (depth === 16 ? 2 : 1)] < 32) clear++;
    prev.set(row);
  }
  return clear / (width * height);
}
