import { describe, expect, it } from "vitest";
import { MAC_PALETTE, photoToIndexed, coverCropRgba } from "./photo.js";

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

  it("maps transparent pixels (alpha < 128) to index 0", () => {
    const img = photoToIndexed(
      rgba(4, 4, (x) => x < 2 ? [255, 0, 0, 0] : [255, 0, 0, 255]),
      4, 4);
    // Left half transparent -> index 0.
    expect(img.idx[0]).toBe(0);
    expect(img.idx[1]).toBe(0);
    // Right half opaque -> red index (not 0).
    expect(img.idx[2]).not.toBe(0);
    expect(img.idx[3]).not.toBe(0);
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
