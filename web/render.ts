import { swimFrame } from "../core/data/orient.js";
import { pickSwimSheet } from "../core/data/swimsheet.js";
import { restPose } from "../core/pose.js";
import type { SpriteSheet, IndexedImage } from "../core/data/azpack.js";
import type { Palette } from "osmium-ui";
import { ICON_PALETTE, SOUND_ICON } from "./icons.js";
import type { PackResult } from "./import.js";
import { keyToZero, pickDecorFrames, tankArtKey }
  from "../core/data/decor.js";
import { ART_SCALE, resizeSprite, shrinkSprite } from "./artscale.js";
import type { Rgba } from "./artscale.js";
import type { TankLayout } from "../core/data/azn.js";
import { TANK_SIZE } from "../core/tuning.js";

// Canvas rasterizers shared by the tank page and the panel window.

/** A pixel grid on a canvas, in Osmium's sprite keys: a hex digit is a
 * gray level, another letter a `palette` color, '.' transparent. (The
 * built-in lavender ramp isn't known here; its keys throw.) */
export function gridCanvas(rows: readonly string[],
                           palette: Palette): HTMLCanvasElement {
  const w = rows[0]?.length ?? 0;
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = rows.length;
  const c = cv.getContext("2d")!;
  rows.forEach((row, y) => {
    for (let x = 0; x < w; x++) {
      const k = row[x] ?? ".";
      if (k === ".") continue;
      const color = /^[0-9a-f]$/.test(k) ? "#" + k.repeat(6) : palette[k];
      if (!color) throw new Error(`unknown pixel key "${k}"`);
      c.fillStyle = color;
      c.fillRect(x, y, 1, 1);
    }
  });
  return cv;
}

let soundCanvas: HTMLCanvasElement | undefined;
/** Sound add-ons have no art of their own; the add-on lists and the
 * preview show this icon instead. One shared canvas: callers copy it. */
export function soundIcon(): HTMLCanvasElement {
  return (soundCanvas ??= gridCanvas(SOUND_ICON, ICON_PALETTE));
}

/** True on little-endian hosts, where one Uint32 write lays RGBA bytes
 * in ImageData order (r in the low byte). All supported targets are LE;
 * the scalar fallback keeps the BE corner correct. */
const RGBA_LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** RGBA bytes for an indexed image: opaque=false makes index 0
 * transparent (sprite convention); opaque=true keeps every pixel.
 * Palette misses render opaque black, the long-standing default. The
 * pixel count is clamped to w*h — a corrupt pack's over-long idx used
 * to be dropped by the per-pixel loop; a bare `set` would throw. */
export function indexedPixels(img: IndexedImage,
                              opaque: boolean): Uint8ClampedArray {
  const n = Math.min(img.idx.length, img.w * img.h);
  const out = new Uint8ClampedArray(n * 4);
  if (RGBA_LE) {
    // Palette → packed RGBA lookup, then one word per pixel instead of
    // a tuple destructure plus four byte writes.
    const lut = new Uint32Array(256).fill(0xFF000000); // opaque black
    img.palette.forEach(([r, g, b], i) => {
      lut[i] = (0xFF << 24) | (b << 16) | (g << 8) | r;
    });
    if (!opaque) lut[0] = 0; // index 0 is the transparent key
    const px = new Uint32Array(out.buffer);
    for (let i = 0; i < n; i++) px[i] = lut[img.idx[i]!]!;
  } else {
    for (let i = 0; i < n; i++) {
      const pi = img.idx[i] ?? 0;
      const [r, g, b] = img.palette[pi] ?? [0, 0, 0];
      out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b;
      out[i * 4 + 3] = opaque || pi !== 0 ? 255 : 0;
    }
  }
  return out;
}

/** Rasterize an indexed image to a canvas. */
export function imageCanvas(img: IndexedImage,
                            opaque: boolean): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = img.w; cv.height = img.h;
  const c = cv.getContext("2d")!;
  const im = c.createImageData(img.w, img.h);
  im.data.set(indexedPixels(img, opaque)); // bounded to w*h inside
  c.putImageData(im, 0, 0);
  return cv;
}

/** Box-filtered sprite pixels onto a canvas. */
function rgbaCanvas({ w, h, data }: Rgba): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  cv.getContext("2d")!.putImageData(new ImageData(data, w, h), 0, 0);
  return cv;
}
/** A sprite frame shrunk with shrinkSprite onto a canvas. */
function shrunkCanvas(img: IndexedImage, s: number): HTMLCanvasElement {
  return rgbaCanvas(shrinkSprite(img, s));
}

/** One swim frame, oriented and shrunk to `scale`, built once per
 * sheet: the tank draws it every frame without resampling. Nested by
 * scale (few distinct values) then a packed int key — a string key per
 * fish per frame allocates on the hot path. */
const swimCache =
  new WeakMap<SpriteSheet, Map<number, Map<number, HTMLCanvasElement>>>();

/** Centered cover-crop of a srcW x srcH image into a dstW x dstH
 * frame: the returned source rect fills the frame with no letterbox
 * and no aspect distortion. */
export function coverCrop(srcW: number, srcH: number,
                          dstW: number, dstH: number):
    { sx: number; sy: number; sw: number; sh: number } {
  if (!Number.isFinite(srcW) || !Number.isFinite(srcH) ||
      !Number.isFinite(dstW) || !Number.isFinite(dstH) ||
      srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0)
    return { sx: 0, sy: 0, sw: 0, sh: 0 };
  const scale = Math.max(dstW / srcW, dstH / srcH);
  const sw = dstW / scale, sh = dstH / scale;
  return { sx: (srcW - sw) / 2, sy: (srcH - sh) / 2, sw, sh };
}

/** The gravel-strip rule: at least 4:1 wide and at least half the
 * tank's width (AquaZone .grv beds are ~6:1; 4:1 keeps margin below
 * that so panoramic backdrops around 3:1 are not misfiled as gravel).
 * Anything squarer is backdrop or decor art, anything smaller an
 * icon. Shared so install validation applies the same rule the tank
 * renders with. */
export function isGravelImage(img: { w: number; h: number },
                              tankW: number): boolean {
  return img.w >= img.h * 4 && img.w >= tankW / 2;
}

/** The palette index a gravel strip keys out: its white, the sky
 * above the stones, wherever its palette puts it. Most strips put
 * white at index 0, as a Mac color table does; Jewelstone, moss2 and
 * whitesand put black there and white at 255. A strip without white
 * keys index 0. */
export function gravelKey(img: IndexedImage): number {
  const white = img.palette.findIndex(([r, g, b]) =>
    r === 255 && g === 255 && b === 255);
  return white < 0 ? 0 : white;
}

/** The most rows of tank a gravel strip may cover: the sim's floor
 * stays at BOTTOM_PAD regardless, and a tall strip painted deeper
 * would put fish visibly under the gravel. The original format's Grvl
 * record (front-face height h, floor depth span s) is detected but not
 * applied — the depth band it describes (h + s tall) does not fit the
 * rows this cap shows, so honouring it would mean lifting the cap and
 * standing fish and decor under the gravel, an owner decision
 * (FOLLOW-UPS.md). */
export const GRAVEL_MAX_H = 20;

/** The height a gravel strip draws at: its aspect-fit height at tank
 * width, capped at GRAVEL_MAX_H, at least one row. */
export function gravelStripHeight(srcW: number, srcH: number,
                                  tankW: number): number {
  return Math.min(GRAVEL_MAX_H,
                  Math.max(1, Math.round(srcH * tankW / srcW)));
}

/** The backdrop rule: a gravel strip never serves as one, and a scene
 * must have each dim at least half the tank's (which also bounds the
 * area to a quarter) — anything smaller is an icon or decor art.
 * Shared so install validation applies the same rule pickBackdrop
 * renders with. */
export function isBackdropImage(
    img: { w: number; h: number },
    tank: { width: number; height: number }): boolean {
  return !isGravelImage(img, tank.width) &&
         img.w >= tank.width / 2 && img.h >= tank.height / 2;
}

export function swimCanvas(sheet: SpriteSheet, f: number,
                           facing: 1 | -1, group = 0,
                           scale = 1): HTMLCanvasElement {
  let byScale = swimCache.get(sheet);
  if (!byScale) swimCache.set(sheet, (byScale = new Map()));
  let cache = byScale.get(scale);
  if (!cache) byScale.set(scale, (cache = new Map()));
  // Stride 8192: collision-free for up to 4095 frames per group —
  // beyond any plausible sheet. (Stride 64 collided at f = 32.)
  const key = group * 8192 + f * 2 + (facing > 0 ? 1 : 0);
  let cv = cache.get(key);
  if (cv) return cv;
  const img = swimFrame(sheet, f, facing, group);
  cv = scale < 1 ? shrunkCanvas(img, scale) : imageCanvas(img, false);
  cache.set(key, cv);
  return cv;
}

/** Best preview tile for a fetched add-on: a tank file as its author
 * laid it out, the fish the tank would draw, in its right-facing
 * profile, else the largest scenery image. */
export function previewOf(rs: PackResult[]): HTMLCanvasElement | null {
  const layout = rs.find((r) => r.layout?.items.length)?.layout;
  if (layout) {
    // A layout that won't compose falls back to the backdrop below.
    try {
      const pv = tankPreview(layout,
                             rs.flatMap((r) => [...r.images.values()]));
      if (pv) return pv;
    } catch (e) { console.warn("tank preview failed:", e); }
  }
  const sheets = rs.flatMap((r) => [...r.sheets.values()]);
  const swim = pickSwimSheet(sheets);
  // The rest by size, in case the swim sheet has no drawable frame.
  sheets.sort((a, b) => b.meta.cellW * b.meta.cellH - a.meta.cellW * a.meta.cellH);
  for (const sh of swim ? [swim, ...sheets.filter((s) => s !== swim)] : []) {
    const pose = restPose(sh, 1);
    for (let f = 0; f < sh.meta.framesPerGroup; f++)
      try { return swimCanvas(sh, f, pose.mir, pose.g); }
      catch { /* try next */ }
  }
  const imgs = rs.flatMap((r) => [...r.images.values()]);
  imgs.sort((a, b) => b.w * b.h - a.w * a.h);
  if (!imgs[0]) return null;
  try { return imageCanvas(imgs[0], true); }
  catch (e) { console.warn("preview render failed:", e); return null; }
}

/** The biggest a tank file's preview gets, per side: every known file
 * is at most 1920 px wide, and the size comes from untrusted bytes. */
const TANK_PREVIEW_MAX = 2048;

/** A tank file as its author saw it, in the file's own pixels: the
 * backdrop, the gravel strip on the floor, then each plant and
 * accessory back to front at its own size. Its art is picked as
 * pickBackdrop picks it, so the preview shows what Add to Tank puts
 * up. Null when the file's size is out of bounds. */
function tankPreview(layout: TankLayout,
                     images: IndexedImage[]): HTMLCanvasElement | null {
  const { width: w, height: h } = layout;
  if (!(w > 0 && h > 0 && w <= TANK_PREVIEW_MAX && h <= TANK_PREVIEW_MAX))
    return null;
  let backdrop: IndexedImage | null = null;
  let gravel: IndexedImage | null = null;
  for (const img of images) {
    if (isGravelImage(img, TANK_SIZE.width)) {
      if (!gravel || img.w > gravel.w) gravel = img;
    } else if (isBackdropImage(img, TANK_SIZE) &&
               (!backdrop || img.w * img.h > backdrop.w * backdrop.h)) {
      backdrop = img;
    }
  }
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const c = cv.getContext("2d")!;
  c.imageSmoothingEnabled = false;
  if (backdrop) c.drawImage(imageCanvas(backdrop, true), 0, 0, w, h);
  if (gravel)
    c.drawImage(imageCanvas(keyToZero(gravel, gravelKey(gravel)), false),
                0, h - gravel.h);
  // Array.prototype.sort is stable: equal depths keep the file's order.
  const order = [...layout.items].sort((a, b) => a.depth - b.depth);
  for (const it of order) {
    // Every known piece fits inside its tank; one that doesn't is a
    // bad file's, and drawing it would mean art of any size.
    if (it.w > w || it.h > h) continue;
    const art = sizedDecorCanvases(it.frames.slice(0, 1), it.w, it.h)?.[0];
    if (art) c.drawImage(art, it.x, it.top);
  }
  return cv;
}

/** A tank file's piece at the size it is placed at: each frame keyed
 * by tankArtKey and resized to w x h with the box filter, so a plant
 * the file stretches stays stretched. Each frame is its own BMP with
 * its own palette, so each finds its own key. Null without a drawable
 * frame. */
export function sizedDecorCanvases(frames: readonly IndexedImage[],
                                   w: number, h: number):
    HTMLCanvasElement[] | null {
  const first = frames[0];
  if (!first?.w || !first.h) return null; // zero-area art
  return frames.map((f) =>
    rgbaCanvas(resizeSprite(keyToZero(f, tankArtKey(f)), w, h)));
}

/** Decor art is drawn at the fish's ART_SCALE so a small plant stays
 * smaller than a large one; only art taller than the tank (less 8 px
 * of headroom) shrinks further, to fit. Corrupt zero-height art keeps
 * ART_SCALE instead of dividing by zero. */
export function decorScale(h: number, tankH: number): number {
  if (!Number.isFinite(h) || !Number.isFinite(tankH) || h <= 0)
    return ART_SCALE;
  const fit = tankH > 8 ? (tankH - 8) / h : Infinity;
  return Math.min(ART_SCALE, fit);
}

/** A decor pack's in-tank art: one canvas per animation frame, all
 * shrunk once with the box filter at frame 0's decorScale, so the tank
 * only blits. Null when the pack has no drawable art. */
export function decorCanvases(images: Iterable<IndexedImage>,
                              tankH: number): HTMLCanvasElement[] | null {
  const pick = pickDecorFrames(images);
  const first = pick?.frames[0];
  if (!pick || !first?.w || !first.h) return null; // zero-area art
  const s = decorScale(first.h, tankH);
  // shrinkSprite keys index 0; the unkeyed legacy fallback is key 0 already.
  return pick.frames.map((f) => shrunkCanvas(keyToZero(f, pick.key), s));
}
