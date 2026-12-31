/**
 * Pack decoding for dropped files, in a form a Worker can run whole and
 * a thread without workers can run in slices: the pure "is this file a
 * pack, and what does it contain" half of web/drop.ts, moved here so the
 * worker bundle stays free of DOM and of the sound decoders (the MACE
 * tables must ship only in bundle.js/addons.js — scripts/web-build.test.mjs
 * enforces that). web/drop.ts re-exports this module's surface, so the
 * tank's drop handler and the tests keep their imports.
 */
import { decodeBmp, decodeBmpSteps, isBmp } from "../core/data/bmp.js";
import { decodePixelsSteps, isPack, packChunks, packImages, sheetFromFrames,
         sheetPalette, spriteStreamLayout } from "../core/data/fsh.js";
import { fshToSheets } from "../core/data/fsh.js";
import { macPictures } from "../core/data/macpics.js";
import { isGravelImage } from "../core/data/decor.js";
import { SpriteSheet } from "../core/data/azpack.js";
import { TANK_SIZE } from "../core/tuning.js";
import { packSpeciesCare } from "../core/data/species.js";
import { tankLayout } from "../core/data/azn.js";
import type { TankLayout } from "../core/data/azn.js";
import type { SpeciesCare } from "../core/data/species.js";
import type { IndexedImage } from "../core/data/azpack.js";
import type { PackSection } from "./import.js";

export interface DroppedPack {
  /** Display/species name — the file name minus its extension. */
  name: string;
  /** Tank section the file imports as (see dropSection). */
  section: PackSection;
  /** Sprite sheets that spawn a fish: fish packs and the base-library
   * .REZ only. Scenery packs' sprite streams stay out of the fish pool,
   * matching handleSheets' fish-only registration. */
  sheets: Map<string, SpriteSheet>;
  /** The species' care needs, when the pack spawns a fish. */
  care: SpeciesCare | null;
  /** Scenery art. Empty for fish packs: their catalog portraits must
   * not take the tank's backdrop. */
  images: Map<string, IndexedImage>;
  /** A tank file's plants and accessories, placed as it lays them out;
   * absent for every other drop. */
  layout?: TankLayout;
}

/** The smallest picture the tank shows as its backdrop: half the
 * 320 x 200 tank each way, the floor pickBackdrop in web/main.ts sets.
 * A dropped picture below it would be kept but never shown. */
export const BACKDROP_MIN = { w: 160, h: 100 } as const;

/** The section a dropped pack imports as, by extension: the same
 * dispatch a remote install gets from its collection's section. */
export function dropSection(name: string): PackSection {
  const ext = (/\.([^./]+)$/.exec(name)?.[1] ?? "").toLowerCase();
  return ext === "grv" ? "gravel"
    : ext === "plt" ? "plants"
    : ext === "acc" ? "accessories"
    : ext === "azn" || ext === "rez" ? "tanks"
    : ext === "bmp" ? "backgrounds"
    : "fish"; // .fsh and unknown extensions
}

/** Decode one dropped file, a pack container or a picture (BMP or
 * Mac), from its name and bytes. Null for other files, packs with
 * nothing usable for their section and pictures the tank can't show
 * (see BACKDROP_MIN); a file that throws while decoding is logged and
 * skipped too, so one corrupt file costs only itself. */
export function decodeDroppedPack(name: string, data: Uint8Array):
    DroppedPack | null {
  // The same extension dropSection reads: never across a slash. An
  // AppleDouble companion ("._name") is named for the file it belongs to.
  // A name that is all extension (".pct") keeps it: an add-on needs a
  // name.
  const stem = name.replace(/(^|\/)\._/, "$1").replace(/\.[^./]+$/, "") ||
    name;
  // A picture is known by its content, not its name: classic Mac
  // files often carry no extension. AquaZone took 256-color BMPs
  // only, as decodeBmp does.
  if (isBmp(data)) {
    // decodeBmp allocates from the header's dimensions: a throw there
    // costs this picture, as a throwing pack does below.
    try {
      const img = decodeBmp(data);
      if (img && img.w >= BACKDROP_MIN.w && img.h >= BACKDROP_MIN.h)
        return { name: stem, section: "backgrounds", sheets: new Map(),
                 images: new Map([[name, img]]), care: null };
    } catch (e) {
      console.warn(`drop: skipping undecodable picture ${name}:`, e);
    }
    return null;
  }
  if (!isPack(data)) return macPicture(name, stem, data);
  try {
    const section = dropSection(name);
    // .REZ is the base library: fish sheets and scenery in one file.
    const spawns = section === "fish" || /\.rez$/i.test(name);
    const sheets = spawns ? fshToSheets(data)
                          : new Map<string, SpriteSheet>();
    const images = section === "fish"
      ? new Map<string, IndexedImage>() : packImages(data);
    if (!sheets.size && !images.size) return null;
    const layout = section === "tanks" ? tankLayout(data) : null;
    return { name: stem, section, sheets, images,
             care: sheets.size ? packSpeciesCare(data) : null,
             ...(layout?.items.length ? { layout } : {}) };
  } catch (e) {
    console.warn(`drop: skipping undecodable pack ${name}:`, e);
    return null;
  }
}

/** A Mac picture as a dropped add-on: a PICT file, or the pictures in
 * a resource fork. A gravel add-on's fork (it carries Grvl) goes to
 * the gravel and keeps only its strips: its catalog picture is no
 * backdrop. An accessory add-on's fork (AccI) stands its art on the
 * floor, as a Windows .acc pack does. Anything else is yours to show,
 * as a BMP is, at the same minimum size. Null when nothing in it is
 * usable. */
function macPicture(name: string, stem: string, data: Uint8Array):
    DroppedPack | null {
  const pics = macPictures(data);
  if (!pics) return null;
  for (const f of pics.failed)
    console.warn(`drop: ${name}: skipping picture ${f}`);
  const usable = (img: IndexedImage): boolean =>
    pics.kind === "gravel" ? isGravelImage(img, TANK_SIZE.width)
    : pics.kind === "accessory" ||
      img.w >= BACKDROP_MIN.w && img.h >= BACKDROP_MIN.h;
  const images = new Map([...pics.images].filter(([, img]) => usable(img))
    .map(([k, img]) => [`${name}#${k}`, img]));
  if (!images.size) return null;
  const section = pics.kind === "gravel" ? "gravel"
    : pics.kind === "accessory" ? "accessories" : "backgrounds";
  return { name: stem, section, sheets: new Map(), images, care: null };
}

// ---------------------------------------------------------------------------
// Sliced decoding — the path back when no Worker can run (file:// pages,
// native shells whose custom scheme refuses workers). The same decode
// functions and the same limits as decodeDroppedPack, driven in pieces
// of at most `sliceMs` milliseconds so the tank's picture never stands
// still for long. Results are byte-identical (web/packdecode.test.ts
// hashes all fixtures through both paths).

/** Test seams and the slice budgets for decodeDroppedPackSliced. */
export interface SliceOptions {
  /** Decode at most this many work units (pixels/bytes, yielded by the
   *  decode generators) between two pauses; default 64k, so one pause
   *  boundary plus one generator step bounds every slice at ~128k
   *  units regardless of machine speed. This is the real budget —
   *  milliseconds measure the machine, not the work. */
  sliceWork?: number;
  /** Also pause after this much wall time per slice; default 8 ms,
   *  under the 16 ms frame budget with room for the yield's own timer
   *  clamp. */
  sliceMs?: number;
  now?: () => number;
  yieldToLoop?: () => Promise<void>;
  /** Called after each pause with the work units and ms since the
   *  previous one — the machine-independent slice measurement. */
  onSlice?: (work: number, ms: number) => void;
  /** Set to stop between slices; the promise rejects with
   *  PackDecodeCancelled. */
  isCancelled?: () => boolean;
}

/** Rejected by a cancelled decode (worker terminated or the sliced path
 *  asked to stop). The drop handler treats it as "this file was
 *  abandoned", not as a damaged file. */
export class PackDecodeCancelled extends Error {
  constructor() { super("pack decode cancelled"); this.name = "PackDecodeCancelled"; }
}

interface SliceState {
  now: () => number;
  yieldToLoop: () => Promise<void>;
  sliceMs: number;
  sliceWork: number;
  onSlice: ((work: number, ms: number) => void) | null;
  isCancelled: () => boolean;
  t0: number;
  work: number;
}

/** Yields to the event loop without a timer. Chrome clamps nested
 *  setTimeout(0) to ~4 ms, which stretched the sliced path to ~15x the
 *  worker's time on a heavy pack (4.6 s vs 0.3 s); a MessageChannel
 *  post is a plain unclamped macrotask. Falls back to setTimeout only
 *  where MessageChannel doesn't exist. */
const yieldChannel: MessageChannel | null =
  typeof MessageChannel !== "undefined" ? new MessageChannel() : null;

/** Who is waiting for the next message of the channel, oldest first.
 *  One post is answered by exactly one message and messages arrive in
 *  post order, so a queue keeps concurrent yields apart; a single
 *  onmessage handler replaced by each yield would resolve the newest
 *  caller twice and leave the older ones pending for ever. */
const yieldWaiters: (() => void)[] = [];
if (yieldChannel)
  yieldChannel.port1.onmessage = () => yieldWaiters.shift()?.();

/** The default slice yield (exported for tests). */
export function defaultSliceYield(): Promise<void> {
  if (yieldChannel) {
    return new Promise((resolve) => {
      yieldWaiters.push(resolve);
      yieldChannel.port2.postMessage(0);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Which transport the default slice yield uses (test seam). */
export function sliceYieldTransport(): "messagechannel" | "timeout" {
  return yieldChannel ? "messagechannel" : "timeout";
}

async function sliceCheck(st: SliceState): Promise<void> {
  if (st.isCancelled()) throw new PackDecodeCancelled();
  if (st.work >= st.sliceWork || st.now() - st.t0 > st.sliceMs) {
    st.onSlice?.(st.work, st.now() - st.t0);
    await st.yieldToLoop();
    st.t0 = st.now();
    st.work = 0;
    if (st.isCancelled()) throw new PackDecodeCancelled();
  }
}

/** Run a decode-steps generator to completion, pausing whenever the
 *  work since the last pause reaches the slice budget (or the time
 *  budget trips). The generators yield their unit count every ~64k
 *  pixels, so each piece between two pauses is bounded in work, not
 *  just in time. */
async function driveSteps<T>(gen: Generator<number, T>,
                             st: SliceState): Promise<T> {
  let r = gen.next();
  while (!r.done) {
    await sliceCheck(st);
    r = gen.next();
    const v = r.value as unknown;
    st.work += typeof v === "number" ? v : 0;
  }
  return r.value;
}

/** Decode one dropped file like decodeDroppedPack, but in slices the
 *  event loop can take back between: pack chunks one at a time, sprite
 *  frames one at a time, pixel runs and BMP rows via the generators'
 *  own yield points. Mac pictures (macPictures) stay synchronous —
 *  they are single pictures, not packs, and the worker path covers
 *  them off-thread. */
export async function decodeDroppedPackSliced(name: string,
    data: Uint8Array, opts: SliceOptions = {}): Promise<DroppedPack | null> {
  const st: SliceState = {
    now: opts.now ?? (() => performance.now()),
    yieldToLoop: opts.yieldToLoop ?? defaultSliceYield,
    sliceMs: opts.sliceMs ?? 8,
    sliceWork: opts.sliceWork ?? 0x10000,
    onSlice: opts.onSlice ?? null,
    isCancelled: opts.isCancelled ?? (() => false),
    t0: 0,
    work: 0,
  };
  st.t0 = st.now();
  const stem = name.replace(/(^|\/)\._/, "$1").replace(/\.[^./]+$/, "") ||
    name;
  if (isBmp(data)) {
    try {
      const img = await driveSteps(decodeBmpSteps(data), st);
      if (img && img.w >= BACKDROP_MIN.w && img.h >= BACKDROP_MIN.h)
        return { name: stem, section: "backgrounds", sheets: new Map(),
                 images: new Map([[name, img]]), care: null };
    } catch (e) {
      if (e instanceof PackDecodeCancelled) throw e;
      console.warn(`drop: skipping undecodable picture ${name}:`, e);
    }
    return null;
  }
  if (!isPack(data)) return macPicture(name, stem, data);
  try {
    const section = dropSection(name);
    // .REZ is the base library: fish sheets and scenery in one file.
    const spawns = section === "fish" || /\.rez$/i.test(name);
    const sheets = new Map<string, SpriteSheet>();
    const images = new Map<string, IndexedImage>();
    const palette = spawns ? sheetPalette(data) : [];
    // One pass over the chunks where the sync path makes two (sheets,
    // then images): per chunk the stream is tried first and BMPs decode
    // second, inserting into the same maps in the same chunk order, so
    // the result is identical.
    for (const c of packChunks(data)) {
      if (spawns) {
        const layout = spriteStreamLayout(c.payload);
        if (layout) {
          const frames = [];
          for (const fr of layout.frames) {
            const idx = new Uint8Array(fr.w * fr.h);
            const stream = c.payload.subarray(fr.off, fr.off + fr.ln);
            await driveSteps(decodePixelsSteps(stream, fr.w, fr.h, idx), st);
            frames.push({ g: fr.g, f: fr.f,
                          fr: { w: fr.w, h: fr.h, idx } });
          }
          const sheet = sheetFromFrames(layout.ng, layout.nf, frames,
                                        palette);
          if (sheet)
            sheets.set(`chunk@${c.pos.toString(16)}`,
                       new SpriteSheet(sheet.meta, sheet.img));
        }
      }
      if (section !== "fish" && isBmp(c.payload))
        {
          const img = await driveSteps(decodeBmpSteps(c.payload), st);
          if (img) images.set(`chunk@${c.pos.toString(16)}`, img);
        }
      await sliceCheck(st);
    }
    if (!sheets.size && !images.size) return null;
    const layout = section === "tanks" ? tankLayout(data) : null;
    return { name: stem, section, sheets, images,
             care: sheets.size ? packSpeciesCare(data) : null,
             ...(layout?.items.length ? { layout } : {}) };
  } catch (e) {
    if (e instanceof PackDecodeCancelled) throw e;
    console.warn(`drop: skipping undecodable pack ${name}:`, e);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Wire format for a Worker round trip. Structured clone carries Maps and
// typed arrays natively; only the SpriteSheet class needs rebuilding on
// the far side, and the pixel buffers are transferred, not copied.

/** Every ArrayBuffer a decoded pack holds, for postMessage's transfer
 *  list (transferring is zero-copy; cloning a 50 MP atlas would put the
 *  whole decode back on the main thread). */
export function packTransferBuffers(pack: DroppedPack | null): ArrayBuffer[] {
  if (!pack) return [];
  const bufs: ArrayBuffer[] = [];
  for (const s of pack.sheets.values())
    bufs.push(s.img.idx.buffer as ArrayBuffer);
  for (const img of pack.images.values())
    bufs.push(img.idx.buffer as ArrayBuffer);
  return bufs;
}

/** Rebuild the SpriteSheet instances a structured clone flattened into
 *  plain objects. */
export function rehydratePack(pack: DroppedPack): DroppedPack {
  for (const [k, v] of pack.sheets)
    pack.sheets.set(k, new SpriteSheet(v.meta, v.img));
  return pack;
}
