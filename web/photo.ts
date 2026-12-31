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

/**
 * Read the pixel dimensions from an image file's header without
 * decoding the image data. Returns null when the format is unknown
 * or the header is too damaged to read safely — damaged files are
 * refused, not guessed.
 *
 * PNG: the IHDR chunk sits at a fixed offset (width at 16, height
 * at 20, both big-endian uint32).
 * GIF: the logical screen descriptor holds width and height at
 * bytes 6..10, little-endian uint16.
 * JPEG: walks segments from SOI to the first SOF marker. The walk
 * is bounded so a damaged file cannot loop or read out of bounds.
 *
 * The caller uses this to refuse an over-limit picture before
 * createImageBitmap unpacks it; a second check after decoding
 * catches a header that lies about its dimensions.
 */
export function photoDimensions(
    data: Uint8Array): { w: number; h: number } | null {
  if (data.length < 4) return null;

  // PNG: 8-byte signature, then IHDR length (4), "IHDR" (4),
  // width (4 BE), height (4 BE). Need at least 24 bytes.
  if (data.length >= 24 &&
      data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4E &&
      data[3] === 0x47 && data[4] === 0x0D && data[5] === 0x0A &&
      data[6] === 0x1A && data[7] === 0x0A) {
    // Verify the first chunk is IHDR.
    if (data[12] !== 0x49 || data[13] !== 0x48 ||
        data[14] !== 0x44 || data[15] !== 0x52) return null;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const w = view.getUint32(16, false);
    const h = view.getUint32(20, false);
    if (w === 0 || h === 0) return null;
    return { w, h };
  }

  // GIF: "GIF8" then width (2 LE) at 6, height (2 LE) at 8.
  // Need at least 10 bytes.
  if (data.length >= 10 &&
      data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46 &&
      data[3] === 0x38) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const w = view.getUint16(6, true);
    const h = view.getUint16(8, true);
    if (w === 0 || h === 0) return null;
    return { w, h };
  }

  // JPEG: FF D8 (SOI), then segments. Each segment is
  // FF <marker> <length:2 BE> <data:length-2>. SOF markers carry
  // the dimensions. Walk with a bound so damage cannot loop.
  // Fill bytes (FF FF before a marker) are skipped — they are valid
  // JPEG and Chromium decodes them fine.
  if (data.length >= 4 &&
      data[0] === 0xFF && data[1] === 0xD8 && data[2] === 0xFF) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let offset = 2;
    // Bound: no valid JPEG has more segments than bytes/4.
    const maxSegments = Math.min(1024, Math.floor(data.length / 4));
    for (let seg = 0; seg < maxSegments; seg++) {
      if (offset + 4 > data.length) return null; // truncated
      if (data[offset] !== 0xFF) return null; // damaged: expected marker
      // Skip fill bytes: FF FF ... FF <marker> — any number of FF
      // bytes may precede the actual marker code.
      let markerPos = offset + 1;
      while (markerPos < data.length && data[markerPos] === 0xFF)
        markerPos++;
      if (markerPos >= data.length) return null; // truncated in fill
      const marker = data[markerPos]!;
      // Standalone markers (no length): SOI, EOI, RST0-7, TEM.
      if (marker === 0xD8 || marker === 0xD9 ||
          (marker >= 0xD0 && marker <= 0xD7) || marker === 0x01) {
        offset = markerPos + 1;
        continue;
      }
      if (markerPos + 3 > data.length) return null;
      const segLen = view.getUint16(markerPos + 1, false);
      if (segLen < 2) return null; // damaged: length too small
      // SOF markers: C0-C3, C5-C7, C9-CB, CD-CF (not C4, C8, CC).
      const isSof = (marker >= 0xC0 && marker <= 0xCF) &&
        marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC;
      if (isSof) {
        // SOF: <len:2> <precision:1> <height:2 BE> <width:2 BE>
        if (markerPos + 8 > data.length) return null; // truncated SOF
        const h = view.getUint16(markerPos + 4, false);
        const w = view.getUint16(markerPos + 6, false);
        if (w === 0 || h === 0) return null;
        return { w, h };
      }
      // Skip this segment's data. The segment starts at the FF that
      // introduces the marker; its length covers marker + data.
      offset = markerPos + 1 + segLen;
      if (offset > data.length) return null; // segment overruns file
    }
    return null; // no SOF found within bound
  }

  return null;
}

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
  /** Colour to composite transparent pixels over before quantizing.
   *  Defaults to the tank's deep-water blue (#1a3a5c), so a logo-style
   *  PNG with transparency blends into water rather than rendering as
   *  a black hole. The main drop path pre-fills the canvas with this
   *  same colour, so its pixels arrive already opaque. */
  transparentColor?: [number, number, number];
}

/**
 * Convert RGBA pixels to an IndexedImage with Bayer 8x8 ordered
 * dithering. `rgba` is row-major, 4 bytes per pixel (R, G, B, A).
 * Transparent pixels (alpha < 128) are composited over
 * `opts.transparentColor` before quantizing — they never map to a
 * palette entry directly, so the caller does not need to reserve
 * index 0 as a transparent key.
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
  const transparent = opts.transparentColor ?? [0x1a, 0x3a, 0x5c];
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
      let r = rgba[o]!, g = rgba[o + 1]!, b = rgba[o + 2]!;

      // Composite transparent and semi-transparent pixels over the
      // tank-suitable colour rather than mapping them to index 0.
      if (a < 255) {
        const af = a / 255;
        r = Math.round(r * af + transparent[0] * (1 - af));
        g = Math.round(g * af + transparent[1] * (1 - af));
        b = Math.round(b * af + transparent[2] * (1 - af));
      }

      const threshold = BAYER_8X8[y % 8]![x % 8]! * step;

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
