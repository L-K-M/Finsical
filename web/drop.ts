/**
 * Drag-dropped raw pack containers (.fsh/.grv/.plt/.acc/.azn/.REZ),
 * 256-color BMP backdrops and Mac pictures: PICT files and resource
 * forks that carry pictures — and HFS disc images, whose Mac items are
 * read through Blob.slice (unpackHfsImage). The drop handlers in
 * web/main.ts and web/addons.ts decode each file they were handed
 * here, one at a time; this module owns the "is this file a pack, and
 * what does it contain" half so it stays testable in node.
 */
import { decodeBmp, isBmp } from "../core/data/bmp.js";
import { fshToSheets, isPack, packImages } from "../core/data/fsh.js";
import { hasMacPictures, isPictFile, macPictures }
  from "../core/data/macpics.js";
import { fileSoundRecords } from "../core/data/snd.js";
import { isPict } from "../core/data/pict.js";
import { openFork } from "../core/data/resfork.js";
import { HfsBudgetError, HFS_READ_CAP, isHfsImageHead, isHfsPlusImageHead,
         openHfs } from "../core/data/hfs.js";
import type { ByteSource, HfsEntry } from "../core/data/hfs.js";
import { TANK_SIZE } from "../core/tuning.js";
import { isGravelImage } from "./render.js";
import { packSpeciesCare } from "../core/data/species.js";
import { tankLayout } from "../core/data/azn.js";
import type { TankLayout } from "../core/data/azn.js";
import type { SpeciesCare } from "../core/data/species.js";
import type { IndexedImage, SpriteSheet } from "../core/data/azpack.js";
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

/** Whether a file decodeDroppedPack turned down is a picture the tank
 * can't use, which the drop explains: a BMP, a PICT file (bare or
 * wrapped), or a fork carrying AquaZone's own pictures (BAPC, BADP,
 * ACPC). A fork's 'PICT' resources alone don't count: most forks have
 * a preview or icons. */
export function isRefusedPicture(data: Uint8Array): boolean {
  if (isBmp(data) || isPictFile(data)) return true;
  const fork = openFork(data);
  return !!fork && ["BAPC", "BADP", "ACPC"].some((type) =>
    fork.resources(type, 1).length > 0);
}

/** A drop on the Import Add-ons window, sorted: the sound records it
 * carries, the pictures that go in as scenery, and how many pictures
 * the tank can't use. Packs stay out: the tank's own drop takes them.
 * A fork can give both a picture and its sounds, as on the tank. */
export function sortClientDrop(files: { name: string; data: Uint8Array }[]):
    { sounds: { name: string; wav: Uint8Array }[];
      pictures: { name: string; data: Uint8Array; pack: DroppedPack }[];
      refused: number } {
  const sounds: { name: string; wav: Uint8Array }[] = [];
  const pictures: { name: string; data: Uint8Array; pack: DroppedPack }[] = [];
  let refused = 0;
  for (const { name, data } of files) {
    if (!isPack(data) && (isBmp(data) || hasMacPictures(data))) {
      const pack = decodeDroppedPack(name, data);
      if (pack) pictures.push({ name, data, pack });
      else if (isRefusedPicture(data)) refused++;
      // A picture file carries no sounds, whatever its name; a fork can.
      if (isBmp(data) || isPict(data)) continue;
    }
    try { sounds.push(...fileSoundRecords(name, data)); }
    catch (e) { console.warn("drop: no sounds in", name, e); }
  }
  // A name is one stored file, so the last picture under a name
  // replaces the others, as on the tank.
  const byName = new Map(pictures.map((p) => [p.name, p]));
  return { sounds, pictures: [...byName.values()], refused };
}

/** What a dropped HFS disc image gave up. */
export interface HfsDrop {
  /** Volume name from the image's master directory block. */
  volume: string;
  /** Extracted files — path inside the image to the fork bytes the
   *  present decoders can draw (backdrops and gravels first) — ready
   *  for sortClientDrop or a File. */
  files: { name: string; data: Uint8Array }[];
  /** Paths in the image that are there but the decoders can't draw. */
  unreadable: string[];
  /** Paths left out because a limit stopped the extraction — a
   *  different sentence than unreadable: these were never looked at. */
  leftOut: string[];
  /** Which limit stopped the extraction, when leftOut is not empty. */
  leftOutReason: "files" | "bytes" | null;
  /** Deleted records seen: listed by the reader, never readable. */
  deleted: number;
  /** Bytes pulled from the image through Blob.slice — the measure of
   *  "the 541 MB never loaded at once". */
  bytesRead: number;
  /** File bytes extracted — the extraction side of HFS_READ_CAP. */
  totalBytes: number;
  /** True when a limit stopped the extraction early. */
  truncated: boolean;
}

// Same per-file cap as a direct drop (32 MB); a whole image is bounded
// by the one shared limit, HFS_READ_CAP, so a huge CD isn't unpacked
// into memory.
const HFS_FORK_CAP = 32 * 1024 * 1024;
const HFS_FILES_MAX = 512;

// Extensions the decoders draw, in the order an image is unpacked:
// backdrops and gravels first, fish and tank files after, sounds last.
// Extensionless Mac files rank last — the content sniff decides.
const HFS_RANK: Record<string, number> = {
  pct: 0, pict: 0, bmp: 0,
  grv: 1,
  fsh: 2, rez: 2,
  plt: 3, acc: 3, azn: 3,
  snd: 4, wav: 4, mp3: 4, aiff: 4, aif: 4, hqx: 4, bin: 4,
};

function hfsRank(name: string): number {
  const ext = (/\.([^./]+)$/.exec(name)?.[1] ?? "").toLowerCase();
  return HFS_RANK[ext] ?? 5;
}

/** One path component as shown to the owner or used as a file name:
 *  control characters out, a path-like name keeps only its last part
 *  ("../../x" shows as "x"), and the length is capped. */
const NAME_MAX = 64;
function safeName(n: string): string {
  const clean = [...n].filter((c) => {
    const cp = c.codePointAt(0)!;
    return cp >= 0x20 && cp !== 0x7f;
  }).join("");
  const last = clean.split("/").at(-1) ?? "";
  const s = last === "" || last === "." || last === ".." ? "untitled" : last;
  return s.length > NAME_MAX ? `${s.slice(0, NAME_MAX - 1)}…` : s;
}

/** Full path of an entry inside the image, from its parent chain. */
function hfsPaths(entries: HfsEntry[]): Map<HfsEntry, string> {
  const byCnid = new Map(entries.filter((e) => e.cnid !== 0)
    .map((e) => [e.cnid, e] as const));
  const paths = new Map<HfsEntry, string>();
  for (const e of entries) {
    const parts: string[] = [];
    const seen = new Set<number>();
    let cur: HfsEntry | undefined = e;
    while (cur && cur.parent !== 2 && !seen.has(cur.cnid)) {
      seen.add(cur.cnid);
      parts.unshift(safeName(cur.name));
      cur = byCnid.get(cur.parent);
    }
    // The top folder under the root — only when the chain really ended
    // there, not in a parent cycle (a folder that is its own parent
    // must not double its name).
    if (cur && cur.parent === 2) parts.unshift(safeName(cur.name));
    paths.set(e, parts.join("/") || safeName(e.name));
  }
  return paths;
}

/** Whether a fork's bytes are something the drop pipeline takes: a
 *  pack, a picture (BMP, PICT or a fork carrying them) or sounds. */
function hfsClaimed(name: string, d: Uint8Array): boolean {
  if (isPack(d) || isBmp(d) || isPictFile(d) || hasMacPictures(d))
    return true;
  try { return fileSoundRecords(name, d).length > 0; }
  catch { return false; }
}

const fmtMB = (n: number): string => {
  const mb = n / (1 << 20);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
};

/** A path shown inside a note is clipped, so a deep tree can't flood
 *  the message. */
const clipPath = (p: string): string =>
  p.length > 100 ? `${p.slice(0, 99)}…` : p;

/** The note for what an image holds but Finsical can't read yet. */
export function hfsUnreadableNote(imageName: string,
                                  unreadable: string[]): string {
  const n = unreadable.length;
  const shown = unreadable.slice(0, 5).map((p) => `“${clipPath(p)}”`)
    .join(", ");
  return `${n} file${n === 1 ? " is" : "s are"} in ${imageName} but ` +
    `not readable yet (${shown}${n > 5 ? ", …" : ""}).`;
}

/** The note for files a limit left out. Not the same sentence as
 *  unreadable: these were never looked at. Dropping the image again
 *  would hit the same limit, so the note says with numbers what was
 *  taken and what stayed in the image. */
export function hfsLeftOutNote(imageName: string, taken: number,
                               considered: number, leftOut: number,
                               reason: "files" | "bytes",
                               takenBytes: number): string {
  const cap = reason === "files"
    ? `at most ${HFS_FILES_MAX} files`
    : `at most ${fmtMB(HFS_READ_CAP)} of file bytes`;
  const what = reason === "files"
    ? `${taken} of ${considered} files`
    : `${fmtMB(takenBytes)} in ${taken} file${taken === 1 ? "" : "s"}`;
  return `One drop takes ${cap}: ${what} in ${imageName} were taken, ` +
    `${leftOut} more ${leftOut === 1 ? "was" : "were"} left out in the ` +
    `image.`;
}

/** The alert text for a dropped compressed .dmg (UDIF "koly" trailer):
 *  one sentence for what is wrong, one with the steps. The Disk Utility
 *  steps are Apple's own menu words (Images > Convert, Image Format
 *  "DVD/CD master", Save). This one needs the owner to act, so the tank
 *  shows it as an alert with OK, not as a passing note. */
export function hfsCompressedDmgNote(name: string): string {
  return `“${name}” is a compressed disk image; Finsical reads raw ` +
    `images only. On a Mac, open Disk Utility and choose ` +
    `Images ▸ Convert…, pick this file, set Image Format to ` +
    `“DVD/CD master”, click Save, and drop the image it writes.`;
}

/** The passing note for a dropped file that is an HFS+ (Mac OS
 *  Extended) volume, which Finsical doesn't read — no action needed,
 *  so it stays a note. Null when the head holds no HFS+ volume. */
export function hfsImageNote(name: string, head: Uint8Array): string | null {
  if (isHfsPlusImageHead(head))
    return `“${name}” is an HFS+ (Mac OS Extended) volume; Finsical ` +
      `reads HFS (Mac OS Standard) images only.`;
  return null;
}

/** Sniff and open a dropped disc image and take over what the present
 *  decoders can draw from its HFS side — through Blob.slice, so the
 *  image never loads whole. Null when the source is no HFS image or
 *  won't open. Never throws on damaged content. */
export async function unpackHfsImage(src: ByteSource):
    Promise<HfsDrop | null> {
  try {
    const head = new Uint8Array(await src.slice(0, 65536).arrayBuffer());
    if (!isHfsImageHead(head)) return null;
    const vol = await openHfs(src);
    if (!vol) return null;
    const entries = await vol.list();
    const paths = hfsPaths(entries);
    const files: { name: string; data: Uint8Array }[] = [];
    const unreadable: string[] = [];
    const leftOut: string[] = [];
    let leftOutReason: "files" | "bytes" | null = null;
    let deleted = 0, total = 0;
    const ranked = entries.filter((e) => !e.isDir)
      .sort((a, b) =>
        hfsRank(paths.get(a) ?? a.name) - hfsRank(paths.get(b) ?? b.name));
    for (const e of ranked) {
      const path = paths.get(e) ?? e.name;
      if (e.deleted) { deleted++; continue; }
      if (files.length >= HFS_FILES_MAX) {
        leftOut.push(path);
        leftOutReason ??= "files";
        continue;
      }
      if (total >= HFS_READ_CAP) {
        leftOut.push(path);
        leftOutReason ??= "bytes";
        continue;
      }
      let taken = false, budget = false;
      for (const fork of ["data", "resource"] as const) {
        const size = fork === "data" ? e.dataSize : e.rsrcSize;
        if (!size || size > HFS_FORK_CAP) continue;
        let bytes: Uint8Array | null = null;
        try { bytes = await vol.readFork(e, fork, HFS_FORK_CAP); }
        catch (err) {
          // The one byte limit stopped this read: the rest of the image
          // is left out, not unreadable.
          if (err instanceof HfsBudgetError) budget = true;
        }
        if (budget) break;
        if (bytes && hfsClaimed(path, bytes)) {
          files.push({ name: path, data: bytes });
          total += bytes.length;
          taken = true;
          break;
        }
      }
      if (budget) {
        leftOut.push(path);
        leftOutReason ??= "bytes";
      } else if (!taken) unreadable.push(path);
    }
    return { volume: vol.name, files, unreadable, leftOut, leftOutReason,
             deleted, bytesRead: vol.bytesRead, totalBytes: total,
             truncated: leftOut.length > 0 };
  } catch (e) {
    console.warn("drop: HFS image won't unpack:", e);
    return null;
  }
}
