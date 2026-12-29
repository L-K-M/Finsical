/**
 * F-42: convert a photo (RGBA pixels) to the Mac's 256 system colours
 * with an ordered Bayer 8x8 dither, for use as a tank backdrop.
 *
 * The conversion is a pure function: RGBA in, IndexedImage out. No DOM,
 * no canvas, no network — the caller decodes the image file and passes
 * pixels; this module only does colour maths. That keeps it testable
 * in vitest without a browser.
 *
 * Palette: the Mac's 256 system colours, approximated as a 6x6x6 RGB
 * cube (216 colours at 0/51/102/153/204/255 per channel) plus a
 * 40-entry grayscale ramp. This matches the spirit of the original
 * 8-bit QuickDraw palette without copying its exact byte table.
 *
 * Dither: Bayer 8x8 ordered matrix, applied after scaling to the
 * target size. Optional linear-light mode converts sRGB to linear
 * before dithering and back after, which reduces banding in dark
 * gradients at the cost of one pow() per channel per pixel.
 */
import type { IndexedImage } from "../core/data/azpack.js";

/** The 6-step channel values of the Mac's colour cube. */
const CUBE = [0, 51, 102, 153, 204, 255];

/** The Mac 256 system palette: 216 cube colours + 40 grays. */
export const MAC_PALETTE: [number, number, number][] = (() => {
  const pal: [number, number, number][] = [];
  for (const r of CUBE)
    for (const g of CUBE)
      for (const b of CUBE)
        pal.push([r, g, b]);
  // 40-entry grayscale ramp from black to white.
  for (let i = 0; i < 40; i++) {
    const v = Math.round(i * 255 / 39);
    pal.push([v, v, v]);
  }
  return pal;
})();

/** Bayer 8x8 ordered dither matrix, normalised to [-0.5, 0.5). */
const BAYER_8X8 = [
  [ 0, 32,  8, 40,  2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44,  4, 36, 14, 46,  6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [ 3, 35, 11, 43,  1, 33,  9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47,  7, 39, 13, 45,  5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
].map((row) => row.map((v) => (v + 0.5) / 64 - 0.5));

/** sRGB channel to linear light. */
function toLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** Linear light to sRGB channel. */
function fromLinear(c: number): number {
  const s = c <= 0.0031308 ? c * 12.92
    : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
}

/** Nearest palette entry by squared Euclidean distance in RGB. */
function nearest(r: number, g: number, b: number,
                 palette: [number, number, number][]): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const p = palette[i]!;
    const dr = r - p[0], dg = g - p[1], db = b - p[2];
    const d = dr * dr + dg * dg + db * db;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

export interface PhotoConvertOptions {
  /** Dither in linear light (slower, less banding in dark gradients). */
  linearLight?: boolean;
  /** Palette to quantise to (defaults to MAC_PALETTE). */
  palette?: [number, number, number][];
}

/**
 * Convert RGBA pixels to an IndexedImage with Bayer 8x8 ordered
 * dithering. `rgba` is row-major, 4 bytes per pixel (R, G, B, A).
 * Transparent pixels (alpha < 128) map to palette index 0; the caller
 * is responsible for ensuring index 0 is the desired transparent key.
 *
 * The dither threshold is added to each channel before quantization,
 * scaled by the cube step (51) so the pattern is visible but not
 * overwhelming. In linear-light mode the threshold is applied in
 * linear space.
 */
export function photoToIndexed(
    rgba: Uint8Array, w: number, h: number,
    opts: PhotoConvertOptions = {}): IndexedImage {
  const palette = opts.palette ?? MAC_PALETTE;
  const linear = opts.linearLight ?? false;
  const idx = new Uint8Array(w * h);
  const step = 51; // cube channel step, scales the dither threshold

  // Precompute linear palette when needed.
  const linPal = linear
    ? palette.map(([r, g, b]) =>
        [toLinear(r), toLinear(g), toLinear(b)] as [number, number, number])
    : palette;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const a = rgba[o + 3] ?? 255;
      if (a < 128) { idx[y * w + x] = 0; continue; }

      const threshold = BAYER_8X8[y % 8]![x % 8]! * step;
      let r = rgba[o]!, g = rgba[o + 1]!, b = rgba[o + 2]!;

      if (linear) {
        // Dither in linear light, then convert back for palette match.
        const lr = Math.max(0, Math.min(1,
          toLinear(r) + threshold / 255));
        const lg = Math.max(0, Math.min(1,
          toLinear(g) + threshold / 255));
        const lb = Math.max(0, Math.min(1,
          toLinear(b) + threshold / 255));
        idx[y * w + x] = nearestLinear(lr, lg, lb, linPal);
      } else {
        r = Math.max(0, Math.min(255, Math.round(r + threshold)));
        g = Math.max(0, Math.min(255, Math.round(g + threshold)));
        b = Math.max(0, Math.min(255, Math.round(b + threshold)));
        idx[y * w + x] = nearest(r, g, b, palette);
      }
    }
  }

  return { w, h, palette, idx };
}

/** Nearest palette entry in linear-light space. */
function nearestLinear(r: number, g: number, b: number,
                       linPal: [number, number, number][]): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < linPal.length; i++) {
    const p = linPal[i]!;
    const dr = r - p[0], dg = g - p[1], db = b - p[2];
    const d = dr * dr + dg * dg + db * db;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/**
 * Cover-crop RGBA pixels to a target aspect ratio, centered. Returns
 * a new RGBA buffer of exactly targetW x targetH. The source is
 * scaled to cover (preserving aspect), then center-cropped.
 *
 * This is a pure function operating on raw pixels; the caller scales
 * the image to an intermediate size first (e.g. via canvas drawImage)
 * and passes the result here for the final crop.
 */
export function coverCropRgba(
    rgba: Uint8Array, srcW: number, srcH: number,
    targetW: number, targetH: number): Uint8Array {
  const srcAspect = srcW / srcH;
  const targetAspect = targetW / targetH;

  let cropW = srcW, cropH = srcH, offX = 0, offY = 0;
  if (srcAspect > targetAspect) {
    // Source is wider: crop left/right.
    cropW = Math.round(srcH * targetAspect);
    offX = Math.floor((srcW - cropW) / 2);
  } else {
    // Source is taller: crop top/bottom.
    cropH = Math.round(srcW / targetAspect);
    offY = Math.floor((srcH - cropH) / 2);
  }

  // Nearest-neighbor scale from the cropped region to the target.
  // The caller is expected to pre-scale to near-target size via
  // canvas for quality; this handles the final exact fit.
  const out = new Uint8Array(targetW * targetH * 4);
  for (let y = 0; y < targetH; y++) {
    const sy = offY + Math.floor(y * cropH / targetH);
    for (let x = 0; x < targetW; x++) {
      const sx = offX + Math.floor(x * cropW / targetW);
      const si = (sy * srcW + sx) * 4;
      const di = (y * targetW + x) * 4;
      out[di] = rgba[si]!;
      out[di + 1] = rgba[si + 1]!;
      out[di + 2] = rgba[si + 2]!;
      out[di + 3] = rgba[si + 3]!;
    }
  }
  return out;
}
