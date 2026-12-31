/**
 * Drag-dropped raw pack containers (.fsh/.grv/.plt/.acc/.azn/.REZ),
 * 256-color BMP backdrops and Mac pictures: PICT files and resource
 * forks that carry pictures — and HFS disc images, whose Mac items are
 * read through Blob.slice (unpackHfsImage). The drop handlers in
 * web/main.ts and web/addons.ts decode each file they were handed here,
 * one at a time. The decode itself lives in web/packdecode.ts — DOM-free
 * so a Worker can run it off the tank's thread and a thread without
 * workers can slice it; this module re-exports that surface and keeps
 * the Import-window sorting that also pulls in the sound records.
 */
import { isBmp } from "../core/data/bmp.js";
import { isPack } from "../core/data/fsh.js";
import { hasMacPictures, isPictFile } from "../core/data/macpics.js";
import { fileSoundRecords } from "../core/data/snd.js";
import { isPict } from "../core/data/pict.js";
import { openFork } from "../core/data/resfork.js";
import { decodeDroppedPack, dropSection } from "./packdecode.js";
import type { DroppedPack } from "./packdecode.js";
import { HfsBudgetError, HFS_READ_CAP, isHfsImageHead, isHfsPlusImageHead,
         isKolyTrailer, openHfs } from "../core/data/hfs.js";
import type { ByteSource, HfsEntry } from "../core/data/hfs.js";
import { TANK_SIZE } from "../core/tuning.js";
import { isGravelImage } from "./render.js";
import { packSpeciesCare } from "../core/data/species.js";
import { tankLayout } from "../core/data/azn.js";
import type { TankLayout } from "../core/data/azn.js";
import type { SpeciesCare } from "../core/data/species.js";
import type { IndexedImage, SpriteSheet } from "../core/data/azpack.js";
import type { PackSection } from "./import.js";

export { BACKDROP_MIN, decodeDroppedPack, dropSection }
  from "./packdecode.js";
export type { DroppedPack } from "./packdecode.js";
/** Most bytes one drop may carry, the same on every platform: the drop
 *  handler reads the files whole before anything is decoded or stored,
 *  so an unbounded drop would fill the renderer's memory (and, on
 *  Android, race the app's ~25 MB storage quota) before any later
 *  limit could apply. */
export const MAX_DROP_BYTES = 32 * 1024 * 1024;

/** F-42: limits for a dropped photo (PNG/JPEG/GIF) before decoding.
 *  40 megapixels and 30 MB — beyond either, the decode is refused
 *  with a plain sentence rather than risking a memory spike. */
export const PHOTO_MAX_PIXELS = 40_000_000;
export const PHOTO_MAX_BYTES = 30 * 1024 * 1024;

/** Whether the bytes are a PNG, JPEG or GIF by magic number. The
 *  head needs at least 8 bytes (PNG signature is 8; JPEG and GIF
 *  are identified in 4). */
export function isPhoto(head: Uint8Array): boolean {
  if (head.length < 4) return false;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (head.length >= 8 &&
      head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4E &&
      head[3] === 0x47 && head[4] === 0x0D && head[5] === 0x0A &&
      head[6] === 0x1A && head[7] === 0x0A) return true;
  // JPEG: FF D8 FF
  if (head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF)
    return true;
  // GIF: "GIF8" (47 49 46 38)
  if (head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46 &&
      head[3] === 0x38) return true;
  return false;
}

/** The one message for an oversized drop, or null when `totalBytes`
 *  fits: it names both how much was dropped and the limit. */
export function dropTooBigMessage(totalBytes: number,
                                  max = MAX_DROP_BYTES): string | null {
  if (totalBytes <= max) return null;
  const mb = (b: number): string =>
    b >= 1024 * 1024
      ? `${(b / (1024 * 1024)).toFixed(1)} MB`
      : `${(b / 1024).toFixed(1)} KB`;
  return `That drop is ${mb(totalBytes)} — Finsical reads at most ` +
         `${mb(max)} from one drop.`;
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

/** The message a dropped .azpack folder reports on the glass.
 * `idx` is the sheet slot `usePack` returned (-1: no drawable sheet
 * among the pack's sprites), `spawned` whether a fish actually entered
 * the tank, `tag` the pack's display name, and `full` the tank-full
 * refusal (null when there was room). The three `has` flags say what the
 * folder holds: sprites, pictures that decoded, sounds. A pack whose
 * sheets are all empty or truncated must not report "Added": no fish
 * went in, though its scenery or its sounds did. A folder made from
 * pictures or sounds never had a fish to miss. */
export function azpackDropMessage(opts: {
  idx: number;
  spawned: boolean;
  tag: string;
  hasSprites: boolean;
  hasImages: boolean;
  hasSounds: boolean;
  full: string | null;
}): string {
  const { idx, spawned, tag, hasSprites, hasImages, hasSounds, full } = opts;
  if (idx >= 0 && !spawned) return full ?? "The tank is full.";
  if (idx < 0) {
    if (!hasImages && !hasSounds)
      return `Couldn't add ${tag}. The pack has no usable art.`;
    if (hasSprites)
      return `Added ${tag}'s ${hasImages ? "scenery" : "sounds"}. ` +
        "The pack has no usable fish art.";
  }
  return `Added ${tag}.`;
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
                               takenBytes: number, limit = HFS_READ_CAP): string {
  const cap = reason === "files"
    ? `at most ${HFS_FILES_MAX} files`
    : `at most ${fmtMB(limit)} of file bytes`;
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
export async function unpackHfsImage(src: ByteSource, limit = HFS_READ_CAP):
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
      if (total >= limit) {
        leftOut.push(path);
        leftOutReason ??= "bytes";
        continue;
      }
      let taken = false, budget = false;
      for (const fork of ["data", "resource"] as const) {
        const size = fork === "data" ? e.dataSize : e.rsrcSize;
        if (!size || size > HFS_FORK_CAP) continue;
        if (size > limit - total) { budget = true; break; }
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

/** Both import windows reserve space for ordinary files before extracting
 * disc images. A CD can be large, but only its selected forks enter the
 * drop. Keep the reader's independent cap on all reads, including metadata. */
export async function prepareDrop(entries: Iterable<[string, File]>,
                                  limit = MAX_DROP_BYTES) {
  const files: [string, File][] = [], images: [string, File][] = [];
  const imageNotes: string[] = [], imageAlerts: string[] = [];
  let used = 0;
  for (const [name, file] of entries) {
    const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 512)).arrayBuffer());
    if (isKolyTrailer(tail)) {
      imageAlerts.push(hfsCompressedDmgNote(name));
      continue;
    }
    const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
    const note = hfsImageNote(name, head);
    if (note) { imageNotes.push(note); continue; }
    if (isHfsImageHead(head)) {
      images.push([name, file]);
      continue;
    }
    files.push([name, file]);
    used += file.size;
  }
  for (const [name, image] of images) {
    if (used > limit) break;
    const result = await unpackHfsImage(image, limit - used);
    if (!result) {
      files.push([name, image]);
      used += image.size;
      continue;
    }
    for (const { name: path, data } of result.files)
      files.push([name + "/" + path,
                  new File([new Uint8Array(data)], path.split("/").at(-1)!)]);
    used += result.totalBytes;
    const { unreadable, leftOut, leftOutReason } = result;
    if (unreadable.length)
      imageNotes.push(hfsUnreadableNote(name, unreadable));
    if (leftOut.length)
      imageNotes.push(hfsLeftOutNote(name, result.files.length,
        result.files.length + unreadable.length + leftOut.length,
        leftOut.length, leftOutReason ?? "bytes", result.totalBytes, limit));
  }
  const refusal = dropTooBigMessage(used, limit);
  return { files, imageNotes, imageAlerts, refusal };
}
