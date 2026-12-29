// Cases drawn around the tank, with glass reflections above the water.
// Image machines use image alpha as the native window mask, except
// the screen aperture, which the shell fills back in for the tank.
// The split aquarium keeps background art behind the tank, foreground
// art above it, and a combined mask for the native silhouette.
//
// viewBox units are the cropped image's pixels. `hole` is the glass
// aperture: where the black screen backplate sits and which part of
// the silhouette the mask fills. `sx/sy/sw/sh` is the tank itself —
// the 1.6-aspect aquarium letterboxed inside the glass.

import type { RasterBox } from "./crt.js";
import { spriteSvg } from "osmium-ui";
import { PLACEHOLDER_FRAMES, PLACEHOLDER_PALETTE } from "./placeholder.js";

/** A rounded rect in viewBox units — a building block of the window
 * silhouette. The native shell unions these into a CGPath layer mask,
 * so the window's visible shape can be irregular (stepped bases,
 * protruding chins), not just a rounded rect. */
export interface ShapeRect {
  x: number; y: number; w: number; h: number; r: number;
}

/** How far #screenback extends past `hole`, in viewBox units — covers
 * a few px of translucent glass rim that can outrun the measured
 * aperture. Must stay under every machine's clearance to the nearest
 * see-through pixel (>= 44px as of the current art). */
export const SCREENBACK_HOLE_PAD = 32;

export interface Machine {
  id: string;
  name: string;
  blurb: string;
  vbW: number; vbH: number;
  sx: number; sy: number;   // screen rect origin in viewBox units
  sw: number; sh: number;   // screen rect size — a 1.6 aspect
  rasterFit?: "snap" | "fill"; // screens snap pixels; physical glass fills
  shape: ShapeRect[];       // window silhouette — for image machines
                            // it's only a fallback: the image's own
                            // alpha becomes the window mask
  hole?: ShapeRect;         // screen glass aperture — backplate + the
                            // part of the silhouette the mask refills.
                            // `r` is unused — the refill is a sharp
                            // rect on both platforms.
  glassR?: number;          // glass corner radius, viewBox units — set
                            // only where the render's baked-in glare
                            // over the glass is strong enough to dim
                            // with the light (the Bondi/Strawberry
                            // iMacs). Requires `hole` and `image`.
  image?: string;           // raster shell asset under web/ — when set,
                            // its alpha IS the silhouette, unless
                            // maskImage overrides it; with rearImage
                            // it is the foreground layer only
  rearImage?: string;       // background layer behind the live tank;
                            // mounted below #screen, never in the shell
  maskImage?: string;       // combined art for the native silhouette;
                            // lets front and rear both stay visible
  backplatePad?: number;    // hole pad override for #screenback;
                            // defaults to SCREENBACK_HOLE_PAD
}

/** The glass aperture in viewBox units: the hole, or the tank's own
 * screen rect for a machine without one. */
export function glassRect(m: Machine): { x: number; y: number; w: number; h: number } {
  return m.hole ?? { x: m.sx, y: m.sy, w: m.sw, h: m.sh };
}

/** The tank's rect as fractions of the glass: the hole, or the screen
 * rect itself when there is none. The CRT canvas spans the whole glass
 * so its size pots can grow the raster past the 1.6 tank rect (the
 * Performa's glass is much taller than its tank), and draws the
 * neutral raster at this box. */
export function rasterInGlass(m: Machine): RasterBox {
  const g = glassRect(m);
  return {
    x: (m.sx - g.x) / g.w, y: (m.sy - g.y) / g.h,
    w: m.sw / g.w, h: m.sh / g.h,
  };
}

/** The CSS zoom of the 320x200 raster in a screen rect that fits it `k`
 * times at devicePixelRatio `dpr`. Upscales snap to integer multiples
 * on the *device* grid: a fractional contain shimmers, and so does a
 * CSS-integer multiple under a fractional devicePixelRatio. The margin
 * reads as the glass's inner bezel. Sub-1x can't be pixel-crisp
 * anyway, so it fills.
 *
 * Physical aquariums fill their glass instead of adding monitor
 * margins. Bare also fills: it has no bezel to hide those margins or
 * anchor the window's edges. Both trade uniform pixels for water edge
 * to edge. */
export function rasterZoom(m: Machine, k: number, dpr: number): number {
  if (m.rasterFit === "fill" || !m.image) return k;
  const dev = Math.floor(k * dpr);
  return k >= 1 && dev >= 1 ? dev / dpr : k;
}

/** The shell svg's inner markup: the raster image stretched to the
 * viewBox, or "" for a machine without one (Bare).
 * preserveAspectRatio="none" matters: the native mask stretches the
 * same image to the window, so both must use identical (stretch)
 * semantics or silhouette and art misalign. */
export function shellMarkup(m: Machine): string {
  if (!m.image) return "";
  const img = `<image href="${m.image}" x="0" y="0" ` +
    `width="${m.vbW}" height="${m.vbH}" ` +
    `preserveAspectRatio="none"/>`;
  if (m.glassR === undefined || !m.hole) return img;
  // Strong baked glare (the iMac renders) splits the art in two: the
  // shell drawn everywhere but the glass, then the glass region again
  // at --glare opacity, which the tank page turns down with the light.
  // The hole is inset and feathered so the dim lands inside the rim
  // and never cuts a hard edge into the case.
  const g = { x: m.hole.x + 3, y: m.hole.y + 3,
              w: m.hole.w - 6, h: m.hole.h - 6 };
  return `<defs>` +
    `<filter id="glareblur-${m.id}">` +
    `<feGaussianBlur stdDeviation="2"/></filter>` +
    `<mask id="glareoff-${m.id}" maskUnits="userSpaceOnUse">` +
    `<rect x="0" y="0" width="${m.vbW}" height="${m.vbH}" fill="#fff"/>` +
    `<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}"` +
    ` rx="${m.glassR}" fill="#000" filter="url(#glareblur-${m.id})"/>` +
    `</mask>` +
    `<mask id="glareon-${m.id}" maskUnits="userSpaceOnUse">` +
    `<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}"` +
    ` rx="${m.glassR}" fill="#fff" filter="url(#glareblur-${m.id})"/>` +
    `</mask></defs>` +
    `<image href="${m.image}" x="0" y="0" ` +
    `width="${m.vbW}" height="${m.vbH}" ` +
    `preserveAspectRatio="none" mask="url(#glareoff-${m.id})"/>` +
    `<image href="${m.image}" x="0" y="0" ` +
    `width="${m.vbW}" height="${m.vbH}" ` +
    `preserveAspectRatio="none" mask="url(#glareon-${m.id})"` +
    ` style="opacity: var(--glare, 1)"/>`;
}

/** The background layer for split art, or empty without a rear image.
 * Uses the same full viewBox stretch as shellMarkup so rear and
 * front stay aligned. The live page mounts it below the tank;
 * previewMarkup paints it first. */
export function backgroundMarkup(m: Machine): string {
  if (!m.rearImage) return "";
  return `<image href="${m.rearImage}" x="0" y="0" ` +
    `width="${m.vbW}" height="${m.vbH}" ` +
    `preserveAspectRatio="none"/>`;
}

// Preview palette mirrors the live tank in main.ts — a machine should
// preview as a running Finsical, not an empty screen.
const PV_WATER_TOP = "#2e7fc4", PV_WATER_BOT = "#14508c";
const PV_GRAVEL = "#8a6d3b", PV_FISH = "#e8a33d", PV_EYE = "#1a1a2e";
const PV_BUBBLE = "#cfe8ff", PV_BACKPLATE = "#050505"; // #screenback
/** The air above the waterline as drawAir leaves it over the default
 * water by day (web/water.ts): desaturated and multiplied down, nearly
 * black under the top frame, lifting towards the line. */
const PV_AIR_TOP = "#15191c", PV_AIR_BOT = "#39424a";
/** The top frame's two rows and the waterline row, drawAir's and
 * drawSurface's own colors. */
const PV_FRAME = "#050607", PV_FRAME_LIP = "#1c2024", PV_LINE = "#e8f6ff";
const PV_WATERLINE = "#e8f6ff";
/** The waterline's row in logical tank px — core/sim.ts's SURFACE, and
 * the frame's row count — web/water.ts's RIM_ROWS. Restated here: the
 * preview is built in Preferences, where the sim is not bundled. */
const PV_SURFACE = 10, PV_RIM = 2;

/** The shell over a still of the tank — the prefs machine picker shows
 * each case as a running aquarium: black backplate behind the glass,
 * air strip and waterline over the water gradient, gravel + a few
 * placeholder swimmers inside the screen rect, and the shell art last
 * so its baked-in reflections ride on top. */
export function previewMarkup(m: Machine): string {
  const k = m.sw / 320; // logical tank px (320×200) → viewBox units
  const tx = (x: number) => m.sx + x * k;
  const ty = (y: number) => m.sy + y * k;
  const parts: string[] = [];
  // Split art paints its background first so water and fish sit on it.
  const rear = backgroundMarkup(m);
  if (rear) parts.push(rear);
  // Backplate — the letterbox matte around the tank. Padded like the
  // live #screenback: the art's translucent glass rim runs a few px
  // past the measured hole and would otherwise show the page behind.
  if (m.hole) {
    const pad = m.backplatePad ?? SCREENBACK_HOLE_PAD;
    parts.push(`<rect x="${m.hole.x - pad}" y="${m.hole.y - pad}"` +
      ` width="${m.hole.w + pad * 2}" height="${m.hole.h + pad * 2}"` +
      ` fill="${PV_BACKPLATE}"/>`);
  }
  parts.push(
    // ids are document-global across inline SVGs — suffix per machine
    `<defs><linearGradient id="pvwater-${m.id}" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0" stop-color="${PV_WATER_TOP}"/>` +
      `<stop offset="1" stop-color="${PV_WATER_BOT}"/>` +
      `</linearGradient>` +
      `<linearGradient id="pvair-${m.id}" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0" stop-color="${PV_AIR_TOP}"/>` +
      `<stop offset="1" stop-color="${PV_AIR_BOT}"/>` +
      `</linearGradient></defs>`,
    // The water gradient spans the full screen rect, as the live
    // tankGradient does; the air strip paints over its top rows.
    `<rect x="${m.sx}" y="${m.sy}" width="${m.sw}" height="${m.sh}"` +
      ` fill="url(#pvwater-${m.id})"/>`,
    // Air strip — the top PV_SURFACE logical px, as drawAir paints
    // them: dark at the top frame, lightening toward the waterline.
    `<rect x="${m.sx}" y="${m.sy}" width="${m.sw}"` +
      ` height="${PV_SURFACE * k}" fill="url(#pvair-${m.id})"/>`,
    // The waterline itself — a pale line at the air/water boundary,
    // like drawSurface's resting line.
    `<rect x="${m.sx}" y="${m.sy + PV_SURFACE * k}" width="${m.sw}"` +
      ` height="${Math.max(1, k * 0.75)}" fill="${PV_WATERLINE}"` +
      ` opacity="0.7"/>`,
    // Gravel strip — the tank's bottom 12 logical px, anchored to the
    // screen bottom (screen rects are ~16:10 but not exactly).
    `<rect x="${m.sx}" y="${m.sy + m.sh - 12 * k}" width="${m.sw}"` +
      ` height="${12 * k}" fill="${PV_GRAVEL}"/>`);
  // Placeholder swimmers — the same pixel guppy a fresh tank swims
  // (web/placeholder.ts), drawn the way main.ts's drawPlaceholder
  // draws it: centred on the fish and mirrored by its facing.
  const frame = PLACEHOLDER_FRAMES[0]!;
  const guppy = spriteSvg(frame, PLACEHOLDER_PALETTE);
  const ox = Math.floor(frame[0]!.length / 2), oy = Math.floor(frame.length / 2);
  const fish = (x: number, y: number, facing: 1 | -1, s = 1): string =>
    `<g transform="translate(${tx(x)} ${ty(y)})` +
    ` scale(${-facing * k * s} ${k * s}) translate(${-ox} ${-oy})">` +
    `${guppy}</g>`;
  parts.push(fish(84, 78, 1), fish(238, 108, -1), fish(158, 52, 1, 0.7));
  // The air above the waterline, its top frame and the line itself,
  // painted over the water like drawAir and drawSurface paint them
  // over the live tank.
  parts.push(
    `<defs><linearGradient id="pvair-${m.id}" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0" stop-color="${PV_AIR_TOP}"/>` +
      `<stop offset="1" stop-color="${PV_AIR_BOT}"/>` +
      `</linearGradient></defs>`,
    `<rect x="${m.sx}" y="${ty(PV_RIM)}" width="${m.sw}"` +
      ` height="${(PV_SURFACE - PV_RIM) * k}" fill="url(#pvair-${m.id})"/>`,
    `<rect x="${m.sx}" y="${m.sy}" width="${m.sw}"` +
      ` height="${(PV_RIM - 1) * k}" fill="${PV_FRAME}"/>`,
    `<rect x="${m.sx}" y="${ty(PV_RIM - 1)}" width="${m.sw}" height="${k}"` +
      ` fill="${PV_FRAME_LIP}"/>`,
    `<rect x="${m.sx}" y="${ty(PV_SURFACE)}" width="${m.sw}" height="${k}"` +
      ` fill="${PV_LINE}"/>`);
  const bubbles = [[252, 66], [255, 55], [253, 44]]
    .map(([x, y]) => `<rect x="${tx(x!)}" y="${ty(y!)}"` +
      ` width="${2 * k}" height="${2 * k}"/>`).join("");
  parts.push(`<g fill="${PV_BUBBLE}">${bubbles}</g>`);
  parts.push(shellMarkup(m));
  return parts.join("");
}

// All renders: user-supplied art cropped to alpha bounds; hole and
// screen rects measured from the image's own pixels.

const plus: Machine = {
  id: "plus", name: "Macintosh Plus",
  blurb: "The classic platinum compact — reflections ride over the water.",
  vbW: 821, vbH: 1059,
  hole: { x: 102, y: 129, w: 618, h: 451, r: 0 },
  sx: 110, sy: 167, sw: 602, sh: 376,
  image: "assets/macintosh-plus.png",
  shape: [{ x: 0, y: 0, w: 821, h: 1059, r: 0 }],
};

const performa: Machine = {
  id: "performa", name: "Performa 450",
  blurb: "A pizza-box desktop under an Apple RGB monitor.",
  vbW: 1013, vbH: 1013,
  hole: { x: 135, y: 99, w: 745, h: 541, r: 0 },
  sx: 135, sy: 137, sw: 745, sh: 466,
  image: "assets/performa-450.png",
  shape: [{ x: 0, y: 0, w: 1013, h: 1013, r: 0 }],
};

const performa2: Machine = {
  id: "performa-2", name: "Performa 450 (II)",
  blurb: "Another take on the pizza box — angled, vents showing.",
  vbW: 1132, vbH: 1010,
  hole: { x: 294, y: 113, w: 688, h: 538, r: 0 },
  sx: 294, sy: 167, sw: 688, sh: 430,
  image: "assets/performa-450-2.png",
  shape: [{ x: 0, y: 0, w: 1132, h: 1010, r: 0 }],
};

const performa5200: Machine = {
  id: "performa-5200", name: "Performa 5200",
  blurb: "The PowerPC all-in-one — drives and speakers under the tube.",
  vbW: 1002, vbH: 918,
  hole: { x: 111, y: 105, w: 614, h: 482, r: 0 },
  sx: 111, sy: 154, sw: 614, sh: 384,
  image: "assets/performa-5200.png",
  shape: [{ x: 0, y: 0, w: 1002, h: 918, r: 0 }],
};

const performa5200Black: Machine = {
  id: "performa-5200-black", name: "Performa 5200 (Black)",
  blurb: "The same all-in-one, in black.",
  vbW: 1005, vbH: 920,
  hole: { x: 113, y: 107, w: 611, h: 480, r: 0 },
  sx: 113, sy: 156, sw: 611, sh: 382,
  image: "assets/performa-5200-black.png",
  shape: [{ x: 0, y: 0, w: 1005, h: 920, r: 0 }],
};

const tam: Machine = {
  id: "tam", name: "20th Anniversary Mac",
  blurb: "The Bose stereo with a screen in it.",
  vbW: 1161, vbH: 1161,
  hole: { x: 266, y: 59, w: 630, h: 452, r: 0 },
  sx: 274, sy: 93, sw: 614, sh: 384,
  image: "assets/tam.png",
  shape: [{ x: 0, y: 0, w: 1161, h: 1161, r: 0 }],
};

const bondi: Machine = {
  id: "imac-bondi", name: "iMac G3 (Bondi)",
  blurb: "The teal translucent bubble.",
  vbW: 1241, vbH: 1035,
  hole: { x: 379, y: 175, w: 685, h: 538, r: 0 },
  glassR: 60,
  sx: 387, sy: 235, sw: 669, sh: 418,
  image: "assets/imac-bondi.png",
  shape: [{ x: 0, y: 0, w: 1241, h: 1035, r: 0 }],
};

const bondi2: Machine = {
  id: "imac-bondi-2", name: "iMac G3 (Bondi II)",
  blurb: "Another take on the teal bubble — clearer glass.",
  vbW: 1245, vbH: 1037,
  hole: { x: 185, y: 179, w: 665, h: 531, r: 0 },
  glassR: 60,
  sx: 193, sy: 242, sw: 649, sh: 406,
  image: "assets/imac-bondi-2.png",
  shape: [{ x: 0, y: 0, w: 1245, h: 1037, r: 0 }],
};

const strawberry: Machine = {
  id: "imac-strawberry", name: "iMac G3 (Strawberry)",
  blurb: "The red bubble.",
  vbW: 1189, vbH: 1003,
  hole: { x: 357, y: 171, w: 675, h: 515, r: 0 },
  glassR: 65,
  sx: 365, sy: 223, sw: 659, sh: 412,
  image: "assets/imac-strawberry.png",
  shape: [{ x: 0, y: 0, w: 1189, h: 1003, r: 0 }],
};

const strawberry2: Machine = {
  id: "imac-strawberry-2", name: "iMac G3 (Strawberry II)",
  blurb: "Another take on the red bubble.",
  vbW: 1207, vbH: 1013,
  hole: { x: 164, y: 173, w: 675, h: 517, r: 0 },
  glassR: 65,
  sx: 172, sy: 226, sw: 659, sh: 412,
  image: "assets/imac-strawberry-2.png",
  shape: [{ x: 0, y: 0, w: 1207, h: 1013, r: 0 }],
};

const flowerPower: Machine = {
  id: "imac-flower-power", name: "iMac G3 (Flower Power)",
  blurb: "The special edition with daisies on the shell.",
  vbW: 1190, vbH: 1009,
  hole: { x: 350, y: 180, w: 679, h: 521, r: 0 },
  sx: 358, sy: 234, sw: 663, sh: 414,
  image: "assets/imac-flower-power.png",
  shape: [{ x: 0, y: 0, w: 1190, h: 1009, r: 0 }],
};

const flowerPower2: Machine = {
  id: "imac-flower-power-2", name: "iMac G3 (Flower Power II)",
  blurb: "Another take on the daisy shell.",
  vbW: 1203, vbH: 1025,
  hole: { x: 168, y: 187, w: 673, h: 520, r: 0 },
  sx: 176, sy: 242, sw: 657, sh: 411,
  image: "assets/imac-flower-power-2.png",
  shape: [{ x: 0, y: 0, w: 1203, h: 1025, r: 0 }],
};

const powerbookG3: Machine = {
  id: "powerbook-g3", name: "PowerBook G3",
  blurb: "The black PowerPC notebook.",
  vbW: 1072, vbH: 994,
  hole: { x: 317, y: 60, w: 705, h: 499, r: 0 },
  sx: 317, sy: 89, sw: 705, sh: 441,
  image: "assets/powerbook-g3.png",
  shape: [{ x: 0, y: 0, w: 1072, h: 994, r: 0 }],
};

const ibook: Machine = {
  id: "ibook-tangerine", name: "iBook (Tangerine)",
  blurb: "The orange clamshell.",
  vbW: 1284, vbH: 1161,
  hole: { x: 423, y: 120, w: 714, h: 495, r: 0 },
  sx: 423, sy: 144, sw: 714, sh: 446,
  image: "assets/ibook-tangerine.png",
  shape: [{ x: 0, y: 0, w: 1284, h: 1161, r: 0 }],
};

const imacg4: Machine = {
  id: "imacg4", name: "iMac G4",
  blurb: "The sunflower — dome base, chrome arm, floating panel.",
  vbW: 1022, vbH: 1246,
  hole: { x: 91, y: 95, w: 841, h: 537, r: 0 },
  sx: 99, sy: 106, sw: 825, sh: 516,
  image: "assets/imac-g4.png",
  shape: [{ x: 0, y: 0, w: 1022, h: 1246, r: 0 }],
};

const AQUARIUM_BODY: ShapeRect = { x: 0, y: 0, w: 1151, h: 903, r: 0 };
// Fill the front face, including the rear panels projected inside it.
const AQUARIUM_GLASS: ShapeRect = { x: 8, y: 189, w: 1136, h: 710, r: 0 };

// Registered layers share their opening with the tank and native mask.
// Thin glass needs no black pad outside the viewing rectangle.
const aquarium: Machine = {
  id: "aquarium", name: "Glass aquarium",
  blurb: "Rimless glass with a raised LED light.",
  vbW: AQUARIUM_BODY.w, vbH: AQUARIUM_BODY.h,
  hole: AQUARIUM_GLASS,
  sx: AQUARIUM_GLASS.x, sy: AQUARIUM_GLASS.y,
  sw: AQUARIUM_GLASS.w, sh: AQUARIUM_GLASS.h,
  rasterFit: "fill",
  image: "assets/aquarium-front.png",
  rearImage: "assets/aquarium-back.png",
  maskImage: "assets/aquarium-mask.png",
  backplatePad: 0,
  shape: [AQUARIUM_BODY],
};

const bare: Machine = {
  id: "bare", name: "Bare tank",
  blurb: "No case — just the water, edge to edge.",
  vbW: 320, vbH: 200, sx: 0, sy: 0, sw: 320, sh: 200,
  shape: [{ x: 0, y: 0, w: 320, h: 200, r: 0 }],
};

export const MACHINES: readonly Machine[] =
  [plus, performa, performa2, performa5200, performa5200Black, tam,
   bondi, bondi2, strawberry, strawberry2, flowerPower, flowerPower2,
   powerbookG3, ibook, imacg4, aquarium, bare];
export const DEFAULT_MACHINE = "plus";
/** Where the tank page persists its case choice. Shared because
 * Preferences seeds its list from it before the first state push. */
export const MACHINE_KEY = "finsical:machine";
export function machineById(id: string): Machine | undefined {
  return MACHINES.find((m) => m.id === id);
}
/** The persisted machine id, validated against MACHINES; falls back to
 * DEFAULT_MACHINE when missing, invalid, or storage is blocked. */
export function savedMachineId(): string {
  try {
    const saved = localStorage.getItem(MACHINE_KEY) ?? "";
    return machineById(saved) ? saved : DEFAULT_MACHINE;
  } catch { return DEFAULT_MACHINE; }
}
