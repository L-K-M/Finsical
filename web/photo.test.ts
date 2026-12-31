import { describe, expect, it } from "vitest";
import { MAC_PALETTE, photoDimensions, photoToIndexed, coverCropRgba } from "./photo.js";

/** Build an RGBA buffer from a per-pixel function. */
function rgba(w: number, h: number,
              fn: (x: number, y: number) => [number, number, number, number]
): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = fn(x, y);
      const o = (y * w + x) * 4;
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
    }
  return out;
}

describe("MAC_PALETTE", () => {
  it("has exactly 256 entries", () => {
    expect(MAC_PALETTE.length).toBe(256);
  });

  it("includes black and white", () => {
    expect(MAC_PALETTE).toContainEqual([0, 0, 0]);
    expect(MAC_PALETTE).toContainEqual([255, 255, 255]);
  });

  it("includes the cube corners", () => {
    expect(MAC_PALETTE).toContainEqual([255, 0, 0]);
    expect(MAC_PALETTE).toContainEqual([0, 255, 0]);
    expect(MAC_PALETTE).toContainEqual([0, 0, 255]);
  });
});

describe("photoToIndexed", () => {
  it("maps a solid red image to the red palette entry", () => {
    const img = photoToIndexed(rgba(4, 4, () => [255, 0, 0, 255]), 4, 4);
    expect(img.w).toBe(4);
    expect(img.h).toBe(4);
    // Every pixel should map to the same (red) palette index.
    const first = img.idx[0]!;
    for (let i = 1; i < 16; i++) expect(img.idx[i]).toBe(first);
    // And that index should be the pure red entry.
    expect(img.palette[first]).toEqual([255, 0, 0]);
  });

  it("maps a horizontal brightness gradient across multiple indices", () => {
    // 64px wide gradient from black to white.
    const img = photoToIndexed(
      rgba(64, 8, (x) => {
        const v = Math.round(x * 255 / 63);
        return [v, v, v, 255];
      }), 64, 8);
    const unique = new Set(img.idx);
    // A smooth gradient should span many palette entries, not just 2.
    expect(unique.size).toBeGreaterThan(8);
  });

  it("maps a vertical colour gradient (rainbow) across hues", () => {
    const img = photoToIndexed(
      rgba(8, 64, (_x, y) => {
        // Simple rainbow: cycle R, G, B channels.
        const t = y / 63;
        return [
          Math.round(255 * Math.max(0, 1 - Math.abs(t * 3 - 0))),
          Math.round(255 * Math.max(0, 1 - Math.abs(t * 3 - 1))),
          Math.round(255 * Math.max(0, 1 - Math.abs(t * 3 - 2))),
          255,
        ];
      }), 8, 64);
    const unique = new Set(img.idx);
    expect(unique.size).toBeGreaterThan(8);
  });

  it("maps a diagonal gradient without banding artifacts", () => {
    const img = photoToIndexed(
      rgba(32, 32, (x, y) => {
        const v = Math.round((x + y) * 255 / 62);
        return [v, v, v, 255];
      }), 32, 32);
    // Ordered dither should produce a mix of adjacent grays, not
    // large flat bands. Count transitions along a row.
    const row = Array.from(img.idx.slice(0, 32));
    let transitions = 0;
    for (let i = 1; i < row.length; i++)
      if (row[i] !== row[i - 1]) transitions++;
    expect(transitions).toBeGreaterThan(4);
  });

  it("composites transparent pixels over the tank blue, not black", () => {
    const img = photoToIndexed(
      rgba(4, 4, (x) => x < 2 ? [255, 0, 0, 0] : [255, 0, 0, 255]),
      4, 4);
    // Left half transparent -> composited over #1a3a5c (tank blue),
    // which quantizes to a dark blue palette entry, not index 0 (black).
    const leftPalette = img.palette[img.idx[0]!];
    expect(leftPalette).toBeDefined();
    // The composited colour should be closer to the tank blue than to
    // pure black or pure red.
    const [r, g, b] = leftPalette!;
    expect(b).toBeGreaterThan(r); // blue-ish, not red or black
    // Right half opaque -> red index.
    const rightPalette = img.palette[img.idx[2]!];
    expect(rightPalette![0]).toBeGreaterThan(rightPalette![2]); // red-ish
  });

  it("respects a custom transparentColor", () => {
    const img = photoToIndexed(
      rgba(2, 2, () => [0, 0, 0, 0]),
      2, 2, { transparentColor: [255, 255, 255] });
    // Fully transparent over white -> should quantize to a light entry.
    const [r, g, b] = img.palette[img.idx[0]!]!;
    expect(r).toBeGreaterThan(200);
    expect(g).toBeGreaterThan(200);
    expect(b).toBeGreaterThan(200);
  });

  it("handles a 1x1 image", () => {
    const img = photoToIndexed(rgba(1, 1, () => [128, 64, 255, 255]), 1, 1);
    expect(img.w).toBe(1);
    expect(img.h).toBe(1);
    expect(img.idx.length).toBe(1);
    expect(img.palette[img.idx[0]!]).toBeDefined();
  });

  it("handles a very wide image (256x4)", () => {
    const img = photoToIndexed(
      rgba(256, 4, (x) => [x, 128, 255 - x, 255]), 256, 4);
    expect(img.w).toBe(256);
    expect(img.h).toBe(4);
    expect(img.idx.length).toBe(1024);
  });

  it("handles a very tall image (4x256)", () => {
    const img = photoToIndexed(
      rgba(4, 256, (_x, y) => [128, y, 255 - y, 255]), 4, 256);
    expect(img.w).toBe(4);
    expect(img.h).toBe(256);
    expect(img.idx.length).toBe(1024);
  });

  it("linear-light mode produces valid output", () => {
    const img = photoToIndexed(
      rgba(16, 16, (x, y) => {
        const v = Math.round((x + y) * 255 / 30);
        return [v, v, v, 255];
      }), 16, 16, { linearLight: true });
    expect(img.idx.length).toBe(256);
    // Every index must be a valid palette entry.
    for (const i of img.idx) expect(i).toBeLessThan(256);
  });

  it("linear-light and sRGB modes both produce valid but different output", () => {
    const pixels = rgba(16, 16, (x, y) => {
      const v = Math.round((x + y) * 255 / 30);
      return [v, v, v, 255];
    });
    const srgb = photoToIndexed(pixels, 16, 16);
    const linear = photoToIndexed(pixels, 16, 16, { linearLight: true });
    // Both valid.
    expect(srgb.idx.length).toBe(256);
    expect(linear.idx.length).toBe(256);
    // They should differ somewhere (linear light shifts midtones).
    let differ = 0;
    for (let i = 0; i < 256; i++)
      if (srgb.idx[i] !== linear.idx[i]) differ++;
    expect(differ).toBeGreaterThan(0);
  });

  it("respects a custom palette", () => {
    const custom: [number, number, number][] = [
      [0, 0, 0], [255, 255, 255],
    ];
    const img = photoToIndexed(
      rgba(4, 4, (x) => x < 2 ? [0, 0, 0, 255] : [255, 255, 255, 255]),
      4, 4, { palette: custom });
    expect(img.palette).toBe(custom);
    expect(img.idx[0]).toBe(0); // black -> index 0
    expect(img.idx[3]).toBe(1); // white -> index 1
  });
});

describe("coverCropRgba", () => {
  it("crops a wide source to a square target", () => {
    // 100x50 source -> 50x50 target: crop left/right.
    const src = rgba(100, 50, (x) => [x, 0, 0, 255]);
    const out = coverCropRgba(src, 100, 50, 50, 50);
    expect(out.length).toBe(50 * 50 * 4);
    // Center crop: x=25..74 of the source maps to 0..49 of the target.
    // Target x=0 should be source x=25.
    expect(out[0]).toBe(25);
  });

  it("crops a tall source to a square target", () => {
    // 50x100 source -> 50x50 target: crop top/bottom.
    const src = rgba(50, 100, (_x, y) => [y, 0, 0, 255]);
    const out = coverCropRgba(src, 50, 100, 50, 50);
    expect(out.length).toBe(50 * 50 * 4);
    // Center crop: y=25..74 of the source maps to 0..49 of the target.
    expect(out[0]).toBe(25);
  });

  it("passes through when aspect ratios match", () => {
    const src = rgba(40, 20, (x, y) => [x, y, 0, 255]);
    const out = coverCropRgba(src, 40, 20, 40, 20);
    expect(out.length).toBe(src.length);
    expect(out[0]).toBe(src[0]);
    expect(out[1]).toBe(src[1]);
  });

  it("scales down a large source to a small target", () => {
    const src = rgba(200, 100, (x) => [x % 256, 0, 0, 255]);
    const out = coverCropRgba(src, 200, 100, 50, 50);
    expect(out.length).toBe(50 * 50 * 4);
  });

  it("handles 1x1 source and target", () => {
    const src = rgba(1, 1, () => [42, 42, 42, 255]);
    const out = coverCropRgba(src, 1, 1, 1, 1);
    expect(out.length).toBe(4);
    expect(out[0]).toBe(42);
  });
});

// ---- photoDimensions: header parsing before decode ------------------------

/** Build a minimal PNG header with the given dimensions. */
function pngHeader(w: number, h: number): Uint8Array {
  const out = new Uint8Array(33);
  out.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], 0);
  const v = new DataView(out.buffer);
  v.setUint32(8, 13, false); // IHDR length
  out.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  v.setUint32(16, w, false);
  v.setUint32(20, h, false);
  out[24] = 8; // bit depth
  out[25] = 2; // colour type RGB
  return out;
}

/** Build a minimal GIF header with the given dimensions. */
function gifHeader(w: number, h: number): Uint8Array {
  const out = new Uint8Array(13);
  out.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0); // "GIF89a"
  const v = new DataView(out.buffer);
  v.setUint16(6, w, true);
  v.setUint16(8, h, true);
  return out;
}

/** Build a minimal JPEG with SOI, optional APP0, and a SOF segment. */
function jpegHeader(w: number, h: number, sofMarker = 0xC0,
                    app0 = true): Uint8Array {
  const parts: number[] = [0xFF, 0xD8]; // SOI
  if (app0) {
    // APP0 (JFIF): FF E0 <len:2> "JFIF\0" ...
    parts.push(0xFF, 0xE0, 0x00, 0x10);
    parts.push(...new Array(14).fill(0));
  }
  // SOF: FF <marker> <len:2> <precision:1> <height:2> <width:2> <comps:1>
  parts.push(0xFF, sofMarker, 0x00, 0x11, 0x08);
  const v = new DataView(new ArrayBuffer(4));
  v.setUint16(0, h, false);
  v.setUint16(2, w, false);
  parts.push(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3));
  parts.push(0x03); // 3 components
  parts.push(...new Array(9).fill(0)); // component specs
  return new Uint8Array(parts);
}

describe("photoDimensions", () => {
  it("reads PNG dimensions from IHDR", () => {
    expect(photoDimensions(pngHeader(1920, 1080)))
      .toEqual({ w: 1920, h: 1080 });
    expect(photoDimensions(pngHeader(1, 1))).toEqual({ w: 1, h: 1 });
    expect(photoDimensions(pngHeader(65535, 65535)))
      .toEqual({ w: 65535, h: 65535 });
  });

  it("reads GIF dimensions from the logical screen descriptor", () => {
    expect(photoDimensions(gifHeader(320, 200)))
      .toEqual({ w: 320, h: 200 });
    expect(photoDimensions(gifHeader(1, 1))).toEqual({ w: 1, h: 1 });
  });

  it("reads JPEG dimensions from SOF0 (baseline)", () => {
    expect(photoDimensions(jpegHeader(4000, 3000, 0xC0)))
      .toEqual({ w: 4000, h: 3000 });
  });

  it("reads JPEG dimensions from SOF2 (progressive)", () => {
    expect(photoDimensions(jpegHeader(800, 600, 0xC2)))
      .toEqual({ w: 800, h: 600 });
  });

  it("reads JPEG dimensions when APP0 is absent", () => {
    expect(photoDimensions(jpegHeader(100, 50, 0xC0, false)))
      .toEqual({ w: 100, h: 50 });
  });

  it("skips JPEG APP segments before SOF", () => {
    // SOI + APP0 + APP1 (EXIF) + SOF0
    const parts: number[] = [0xFF, 0xD8];
    parts.push(0xFF, 0xE0, 0x00, 0x10); // APP0
    parts.push(...new Array(14).fill(0));
    parts.push(0xFF, 0xE1, 0x00, 0x20); // APP1 (EXIF)
    parts.push(...new Array(30).fill(0));
    parts.push(0xFF, 0xC0, 0x00, 0x11, 0x08); // SOF0
    const v = new DataView(new ArrayBuffer(4));
    v.setUint16(0, 600, false); v.setUint16(2, 800, false);
    parts.push(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3));
    parts.push(0x03);
    parts.push(...new Array(9).fill(0));
    expect(photoDimensions(new Uint8Array(parts)))
      .toEqual({ w: 800, h: 600 });
  });

  it("returns null for unknown formats", () => {
    expect(photoDimensions(new Uint8Array([0x42, 0x4D, 0x00, 0x00])))
      .toBeNull(); // BMP
    expect(photoDimensions(new Uint8Array([0x00, 0x00, 0x01, 0x00])))
      .toBeNull();
    expect(photoDimensions(new Uint8Array([]))).toBeNull();
    expect(photoDimensions(new Uint8Array([0xFF]))).toBeNull();
  });

  it("returns null for a truncated PNG header", () => {
    const full = pngHeader(100, 100);
    expect(photoDimensions(full.slice(0, 20))).toBeNull(); // no height
    expect(photoDimensions(full.slice(0, 16))).toBeNull(); // no width
    expect(photoDimensions(full.slice(0, 8))).toBeNull(); // sig only
  });

  it("returns null for a truncated GIF header", () => {
    const full = gifHeader(100, 100);
    expect(photoDimensions(full.slice(0, 8))).toBeNull(); // no height
    expect(photoDimensions(full.slice(0, 6))).toBeNull(); // no width
  });

  it("returns null for a truncated JPEG (no SOF)", () => {
    expect(photoDimensions(new Uint8Array([0xFF, 0xD8, 0xFF]))).toBeNull();
    expect(photoDimensions(new Uint8Array([0xFF, 0xD8]))).toBeNull();
  });

  it("returns null for a PNG with a non-IHDR first chunk", () => {
    const out = new Uint8Array(33);
    out.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], 0);
    out.set([0x49, 0x44, 0x41, 0x54], 12); // "IDAT" instead of "IHDR"
    expect(photoDimensions(out)).toBeNull();
  });

  it("returns null for zero dimensions", () => {
    expect(photoDimensions(pngHeader(0, 100))).toBeNull();
    expect(photoDimensions(pngHeader(100, 0))).toBeNull();
    expect(photoDimensions(gifHeader(0, 100))).toBeNull();
  });

  it("returns null for a JPEG with a damaged segment length", () => {
    // SOI + segment claiming length 0 (invalid, minimum is 2)
    const parts = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x00];
    expect(photoDimensions(new Uint8Array(parts))).toBeNull();
  });

  it("returns null for a JPEG whose segment overruns the file", () => {
    // SOI + APP0 claiming 1000 bytes but file is only 10 bytes
    const parts = [0xFF, 0xD8, 0xFF, 0xE0, 0x03, 0xE8, 0x00, 0x00];
    expect(photoDimensions(new Uint8Array(parts))).toBeNull();
  });

  it("returns null for a JPEG with no marker at the expected offset", () => {
    // SOI then garbage instead of FF
    const parts = [0xFF, 0xD8, 0x00, 0x00, 0x00, 0x00];
    expect(photoDimensions(new Uint8Array(parts))).toBeNull();
  });

  it("bounds the JPEG segment walk (no infinite loop)", () => {
    // A file of all FF bytes: every offset looks like a marker.
    // The walk must terminate within the segment bound.
    const evil = new Uint8Array(4096).fill(0xFF);
    evil[0] = 0xFF; evil[1] = 0xD8; // SOI
    // This should return null (no valid SOF found) without hanging.
    expect(photoDimensions(evil)).toBeNull();
  });

  it("detects a lying header: claims small, decodes huge", () => {
    // The header says 100x100 but the actual image is 10000x10000.
    // photoDimensions reads the header; the post-decode check in
    // handlePhotoDrop catches the lie. This test verifies the header
    // reader returns what the header claims (not the truth).
    const dims = photoDimensions(pngHeader(100, 100));
    expect(dims).toEqual({ w: 100, h: 100 });
    // 100*100 = 10000 <= 40MP, so the pre-decode check passes.
    // The post-decode check (bw*bh > PHOTO_MAX_PIXELS) catches it.
    expect(dims!.w * dims!.h).toBeLessThanOrEqual(40_000_000);
  });

  it("detects an over-limit header before decode", () => {
    // A small file claiming 8000x8000 = 64MP > 40MP limit.
    const dims = photoDimensions(pngHeader(8000, 8000));
    expect(dims).toEqual({ w: 8000, h: 8000 });
    expect(dims!.w * dims!.h).toBeGreaterThan(40_000_000);
  });

  it("skips JPEG fill bytes (FF FF) before a marker", () => {
    // SOI + fill byte + APP0 + fill bytes + SOF0.
    // Fill bytes (FF FF) are valid JPEG and Chromium decodes them.
    const parts: number[] = [0xFF, 0xD8];
    parts.push(0xFF, 0xFF, 0xE0, 0x00, 0x10); // fill + APP0
    parts.push(...new Array(14).fill(0));
    parts.push(0xFF, 0xFF, 0xFF, 0xC0, 0x00, 0x11, 0x08); // fills + SOF0
    const v = new DataView(new ArrayBuffer(4));
    v.setUint16(0, 600, false); v.setUint16(2, 800, false);
    parts.push(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3));
    parts.push(0x03);
    parts.push(...new Array(9).fill(0));
    expect(photoDimensions(new Uint8Array(parts)))
      .toEqual({ w: 800, h: 600 });
  });

  it("finds SOF past 64 KB (large APP segments)", () => {
    // SOI + two 40 KB APP5 segments + SOF0. The SOF sits past 64 KB.
    // The caller reads up to 256 KB, so the pre-decode gate still runs.
    const parts: number[] = [0xFF, 0xD8];
    for (let app = 0; app < 2; app++) {
      parts.push(0xFF, 0xE5, 0x9C, 0x40); // APP5, length 40000
      parts.push(...new Array(40000 - 2).fill(0));
    }
    parts.push(0xFF, 0xC0, 0x00, 0x11, 0x08); // SOF0
    const v = new DataView(new ArrayBuffer(4));
    v.setUint16(0, 600, false); v.setUint16(2, 800, false);
    parts.push(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3));
    parts.push(0x03);
    parts.push(...new Array(9).fill(0));
    const data = new Uint8Array(parts);
    expect(data.length).toBeGreaterThan(64 * 1024);
    expect(photoDimensions(data)).toEqual({ w: 800, h: 600 });
  });
});
