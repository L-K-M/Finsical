/**
 * Direct .fsh/.REZ import: parse the 9003inc pack container and decode
 * ELRA/ELRB sprite streams into SpriteSheets — no .azpack detour.
 *
 * Container layout (see tools/az/pack.py):
 *   - u32 magic 00 01 00 00, u32 dir offset, ...
 *   - from 0x100: u32-LE length-prefixed chunks up to dir_off
 *
 * Sprite stream layout (see tools/az/fsh.py):
 *   u16 groups, u16 frames/group, u32 reserved, then frame records
 *   {u16 w, u16 h, u16 sections, u32 stream_len} + stream.
 *
 *   A stream is a run-length encoding of signed little-endian i16 items:
 *     v < 0 — emit |v| pixels of the next byte (a color run; 3 bytes).
 *     v > 0 — emit the next v bytes as literal pixels (2+v bytes).
 *     v = 0 — two bytes of padding, no output.
 *   Decoded pixels fill the frame column-major.
 */
import { SpriteSheet } from "./azpack.js";
import { decodeBmp, isBmp } from "./bmp.js";
import { u16, u32 } from "./bytes.js";
import type { IndexedImage, SpriteSheetMeta } from "./azpack.js";

const MAGIC = 0x00000100;
const DATA_BASE = 0x100;

export function isPack(d: Uint8Array): boolean {
  return d.length > DATA_BASE && u32(d, 0) === MAGIC;
}

/** The earlier accessory format the JPN archives also carry (uppercase
 * 8.3 names under AQUAZONE ITEM/アクセサリー): length-prefixed records
 * starting `22 00 25 00`, not the 9003 pack container. Recognized so
 * callers can say "can't read" instead of "no add-on inside". */
export function isLegacyPack(d: Uint8Array): boolean {
  return d.length > 4 && u32(d, 0) === 0x00250022;
}

export interface PackChunk {
  pos: number;
  payload: Uint8Array;
}

export function packChunks(d: Uint8Array): PackChunk[] {
  const dirOff = u32(d, 4);
  const chunks: PackChunk[] = [];
  let p = DATA_BASE;
  const limit = Math.min(d.length, dirOff);
  while (p + 4 <= d.length && p < dirOff) {
    const n = u32(d, p);
    if (n < 1 || p + 4 + n > limit) break;
    chunks.push({ pos: p + 4, payload: d.subarray(p + 4, p + 4 + n) });
    p += 4 + n;
  }
  return chunks;
}

/** BMP color table → [r,g,b] entries (empty if unreadable). */
function bmpPalette(d: Uint8Array): [number, number, number][] {
  if (d[0] !== 0x42 || d[1] !== 0x4d) return []; // "BM"
  const hdr = u32(d, 14), bpp = u16(d, 28);
  if (hdr < 40 || (bpp !== 1 && bpp !== 4 && bpp !== 8)) return [];
  const ncol = Math.min(u32(d, 46) || (1 << bpp), 256);
  const pal: [number, number, number][] = [];
  for (let i = 0; i < ncol; i++) {
    const o = 14 + hdr + i * 4;
    if (o + 4 > d.length) break;
    pal.push([d[o + 2] ?? 0, d[o + 1] ?? 0, d[o] ?? 0]); // BGRA → RGB
  }
  return pal;
}

interface RawFrame { w: number; h: number; idx: Uint8Array }

/** One frame's header record: where its stream sits in the payload,
 * plus the dims and stream length — parsed without decoding pixels. */
export interface FrameRecord {
  g: number; f: number; w: number; h: number;
  at: number; ln: number;
}

/** Parse a sprite stream's frame records, validating each against the
 * payload's size; null when the stream isn't well-formed. No pixels
 * are decoded, so the aggregate atlas budget can be checked before any
 * RLE work. Exported for its tests. */
export function spriteRecords(b: Uint8Array): FrameRecord[] | null {
  if (!isSpriteStream(b)) return null;
  const ng = u16(b, 0), nf = u16(b, 2);
  const recs: FrameRecord[] = [];
  let p = 8;
  for (let g = 0; g < ng; g++) {
    for (let f = 0; f < nf; f++) {
      if (p + 10 > b.length) return null;
      const w = u16(b, p), h = u16(b, p + 2), ln = u32(b, p + 6);
      if (!(w > 0 && w < 4096 && h > 0 && h < 4096 &&
            p + 10 + ln <= b.length && w * h <= 64 * ln + 0x400)) return null;
      recs.push({ g, f, w, h, at: p + 10, ln });
      p += 10 + ln;
      p += f === nf - 1 ? (g === ng - 1 ? 0 : 6) : 4;
    }
  }
  return recs;
}

/** Decode one frame's RLE stream into palette indices. Records are an
 * s16 count then data: -n repeats the next byte n times, +n copies n
 * bytes, 0 is empty. Pixels run down each column (the art is stored on
 * its side), so pixel o lands at row o % h, column o / h; x and y track
 * that as counters, since this loop runs once per pixel of every frame
 * of a pack. A run past w*h is clipped, and bytes past the end of the
 * stream read as 0. Exported for its tests. */
export function decodePixels(s: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (const _ of decodePixelsSteps(s, w, h, out)) { /* drain */ }
  return out;
}

/** decodePixels as a generator, yielding about every 64k pixel writes so
 *  a caller that cannot afford one long block (a thread without workers)
 *  can hand the event loop back between yields and resume exactly where
 *  it stopped. Draining it without awaiting is decodePixels. */
export function* decodePixelsSteps(s: Uint8Array, w: number, h: number,
                                   out: Uint8Array): Generator<number, void> {
  const total = w * h;
  // `out` comes in zero-filled — padding comes free.
  const n = s.length;
  let o = 0, x = 0, y = 0, i = 0, tick = 0;
  while (i + 1 < n && o < total) {
    let v = s[i]! | (s[i + 1]! << 8);
    if (v >= 0x8000) v -= 0x10000;
    if (v < 0) {
      const c = i + 2 < n ? s[i + 2]! : 0;
      const run = Math.min(-v, total - o);
      // `out` starts zeroed, so a run of 0 (the transparent margins)
      // only moves the counters.
      if (c !== 0) {
        // The stream walks columns but `out` is row-major, so a run's
        // pixels sit `w` apart and cannot be one contiguous out.fill.
        for (let k = 0; k < run; k++) {
          out[y * w + x] = c;
          if (++y === h) { y = 0; x++; }
          if (++tick === 0x10000) { yield tick; tick = 0; }
        }
      }
      o += run;
      y = o % h;
      x = (o / h) | 0;
      i += 3;
    } else if (v > 0) {
      const run = Math.min(v, total - o);
      // Copy what the stream holds; a tail cut off by its end stays 0.
      const avail = Math.min(run, n - (i + 2));
      for (let k = 0, j = i + 2; k < avail; k++, j++) {
        out[y * w + x] = s[j]!;
        if (++y === h) { y = 0; x++; }
        if (++tick === 0x10000) { yield tick; tick = 0; }
      }
      o += run;
      y = o % h;
      x = (o / h) | 0;
      i += 2 + v;
    } else {
      i += 2;
    }
  }
}

function isSpriteStream(b: Uint8Array): boolean {
  if (b.length < 18) return false;
  const ng = u16(b, 0), nf = u16(b, 2);
  if (ng < 1 || ng >= 64 || nf < 1 || nf >= 64) return false;
  if (u32(b, 4) !== 0) return false;
  const w = u16(b, 8), h = u16(b, 10), ln = u32(b, 14);
  return w > 0 && w < 4096 && h > 0 && h < 4096 && 18 + ln <= b.length;
}

/** One frame record's header, with its pixel stream's offset and length
 *  inside the chunk. Exported so the sliced decoder can decode frame by
 *  frame without re-parsing. */
export interface StreamFrame {
  g: number; f: number; w: number; h: number; off: number; ln: number;
}

/** Parse a sprite stream's frame headers without decoding any pixels.
 *  Null when the stream or any record is malformed — the same records
 *  spriteSheet rejects, checked up front instead of mid-decode. */
export function spriteStreamLayout(b: Uint8Array):
    { ng: number; nf: number; frames: StreamFrame[] } | null {
  if (!isSpriteStream(b)) return null;
  const ng = u16(b, 0), nf = u16(b, 2);
  const frames: StreamFrame[] = [];
  let p = 8;
  for (let g = 0; g < ng; g++) {
    for (let f = 0; f < nf; f++) {
      if (p + 10 > b.length) return null;
      const w = u16(b, p), h = u16(b, p + 2), ln = u32(b, p + 6);
      if (!(w > 0 && w < 4096 && h > 0 && h < 4096 &&
            p + 10 + ln <= b.length && w * h <= 64 * ln + 0x400)) return null;
      frames.push({ g, f, w, h, off: p + 10, ln });
      p += 10 + ln;
      p += f === nf - 1 ? (g === ng - 1 ? 0 : 6) : 4;
    }
  }
  return { ng, nf, frames };
}

/** Blit decoded frames into the group-major sheet image and build its
 *  metadata — the shared tail of spriteSheet and the sliced decoder,
 *  so both assemble byte-identical sheets. */
export function sheetFromFrames(ng: number, nf: number,
    frames: { g: number; f: number; fr: RawFrame }[],
    palette: [number, number, number][]):
    { meta: SpriteSheetMeta; img: IndexedImage } | null {
  const cw = Math.max(...frames.map((x) => x.fr.w));
  const ch = Math.max(...frames.map((x) => x.fr.h));
  const sw = cw * nf, sh = ch * ng;
  if (sw * sh > 1 << 26) return null; // reject corrupt streams before allocating
  const sheet = new Uint8Array(sw * sh);
  for (const { g, f, fr } of frames)
    for (let y = 0; y < fr.h; y++)
      sheet.set(fr.idx.subarray(y * fr.w, (y + 1) * fr.w),
                (g * ch + y) * sw + f * cw);
  const dims = frames.map((x) => [x.g, x.f, x.fr.w, x.fr.h] as
    [number, number, number, number]);
  const meta: SpriteSheetMeta = {
    image: "", groups: ng, framesPerGroup: nf,
    cellW: cw, cellH: ch, dims, paletteSrc: null,
  };
  return { meta, img: { w: sw, h: sh, palette, idx: sheet } };
}

/** Decode one sprite-stream chunk into a group-major sheet image.
 * `decode` is injectable so tests can prove the budget check runs
 * before any pixel is decoded. Exported for its tests. */
export function spriteSheet(
    b: Uint8Array, palette: [number, number, number][],
    decode: (s: Uint8Array, w: number, h: number) => Uint8Array =
      decodePixels):
    { meta: SpriteSheetMeta; img: IndexedImage } | null {
  const recs = spriteRecords(b);
  if (!recs) return null;
  const ng = u16(b, 0), nf = u16(b, 2);
  const cw = Math.max(...recs.map((r) => r.w));
  const ch = Math.max(...recs.map((r) => r.h));
  const sw = cw * nf, sh = ch * ng;
  // Reject over-budget streams before decoding any pixels: frames tile
  // into cellW x cellH cells, so sum(w*h) <= sw*sh, and this one check
  // bounds all the RLE work and every frame buffer the stream can ask
  // for. Decoding first would let a small stream amplify into billions
  // of pixel writes before the check ran.
  if (sw * sh > 1 << 26) return null;
  const frames: { g: number; f: number; fr: RawFrame }[] = recs.map((r) => ({
    g: r.g, f: r.f,
    fr: { w: r.w, h: r.h, idx: decode(b.subarray(r.at, r.at + r.ln), r.w, r.h) },
  }));
  const sheet = new Uint8Array(sw * sh);
  for (const { g, f, fr } of frames)
    for (let y = 0; y < fr.h; y++)
      sheet.set(fr.idx.subarray(y * fr.w, (y + 1) * fr.w),
                (g * ch + y) * sw + f * cw);
  const dims = frames.map((x) => [x.g, x.f, x.fr.w, x.fr.h] as
    [number, number, number, number]);
  const meta: SpriteSheetMeta = {
    image: "", groups: ng, framesPerGroup: nf,
    cellW: cw, cellH: ch, dims, paletteSrc: null,
  };
  return { meta, img: { w: sw, h: sh, palette, idx: sheet } };
}

/** The palette a pack's sheets share: the first BMP chunk's color table,
 *  padded to 256 entries with gray. Exported for the sliced decoder. */
export function sheetPalette(d: Uint8Array): [number, number, number][] {
  const chunks = packChunks(d);
  let palette: [number, number, number][] = [];
  for (const c of chunks) {
    if (c.payload[0] === 0x42 && c.payload[1] === 0x4d) {
      palette = bmpPalette(c.payload);
      if (palette.length) break;
    }
  }
  for (let i = palette.length; i < 256; i++) palette.push([i, i, i]);
  return palette;
}

/** Total atlas pixels one pack may decode across all its sprite
 * streams. Each stream is capped at 1<<26 on its own, but a pack can
 * hold many chunks, and a crafted one can put a near-cap stream in
 * each — the per-stream cap alone doesn't bound the pack's total.
 * Real packs hold two streams (adult + baby) of a few hundred thousand
 * pixels; 256M leaves a wide margin. */
export const MAX_PACK_SHEET_PIXELS = 1 << 28;

/**
 * Parse a whole pack and return chunk-name → SpriteSheet for every
 * decodable sprite stream, sharing the first BMP chunk's palette.
 */
export function fshToSheets(d: Uint8Array): Map<string, SpriteSheet> {
  const palette = sheetPalette(d);
  const sheets = new Map<string, SpriteSheet>();
  let pixels = 0;
  for (const c of packChunks(d)) {
    // Budget check on the header records, before spriteSheet decodes:
    // a stream past the remaining budget is skipped, keeping the
    // sheets before it.
    const recs = spriteRecords(c.payload);
    if (!recs) continue;
    const cw = Math.max(...recs.map((r) => r.w));
    const ch = Math.max(...recs.map((r) => r.h));
    const area = cw * u16(c.payload, 2) * ch * u16(c.payload, 0);
    if (pixels + area > MAX_PACK_SHEET_PIXELS) continue;
    const r = spriteSheet(c.payload, palette);
    if (r) {
      pixels += area;
      sheets.set(`chunk@${c.pos.toString(16)}`, new SpriteSheet(r.meta, r.img));
    }
  }
  return sheets;
}

/** Decode every BMP chunk in a pack (backdrops, portraits, props). */
export function packImages(d: Uint8Array): Map<string, IndexedImage> {
  const out = new Map<string, IndexedImage>();
  for (const c of packChunks(d)) {
    if (!isBmp(c.payload)) continue;
    const img = decodeBmp(c.payload);
    if (img) out.set(`chunk@${c.pos.toString(16)}`, img);
  }
  return out;
}
