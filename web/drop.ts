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
import { isHfsImageHead, openHfs } from "../core/data/hfs.js";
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
 * the tank, `tag` the pack's display name, `hasImages` whether any
 * chunk image decoded, and `full` the tank-full refusal (null when
 * there was room). A pack whose sheets are all empty or truncated must
 * not report "Added": no fish went in. When its images still set a
 * backdrop, say the scenery went in without fish art. */
export function azpackDropMessage(opts: {
  idx: number;
  spawned: boolean;
  tag: string;
  hasImages: boolean;
  full: string | null;
}): string {
  const { idx, spawned, tag, hasImages, full } = opts;
  if (idx < 0)
    return hasImages
      ? `Added ${tag}'s scenery. The pack has no usable fish art.`
      : `Couldn't add ${tag}. The pack has no usable art.`;
  if (!spawned) return full ?? "The tank is full.";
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
  /** Paths in the image that are there but not yet readable. */
  unreadable: string[];
  /** Deleted records seen: listed by the reader, never readable. */
  deleted: number;
  /** Bytes pulled from the image through Blob.slice — the measure of
   *  "the 541 MB never loaded at once". */
  bytesRead: number;
  /** True when the caps below stopped the extraction early. */
  truncated: boolean;
}

// Same per-file cap as a direct drop (32 MB); a whole image's readable
// files are bounded too, so a huge CD isn't unpacked into memory.
const HFS_FORK_CAP = 32 * 1024 * 1024;
const HFS_FILES_MAX = 512;
const HFS_TOTAL_CAP = 160 * 1024 * 1024;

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
      parts.unshift(cur.name);
      cur = byCnid.get(cur.parent);
    }
    if (cur) parts.unshift(cur.name); // the top folder under the root
    paths.set(e, parts.join("/") || e.name);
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

/** The note the Import Add-ons window shows for what an image holds
 *  but Finsical can't read yet. */
export function hfsUnreadableNote(imageName: string,
                                  unreadable: string[]): string {
  const n = unreadable.length;
  const shown = unreadable.slice(0, 5).map((p) => `“${p}”`).join(", ");
  return `${n} file${n === 1 ? " is" : "s are"} in ${imageName} but ` +
    `not readable yet (${shown}${n > 5 ? ", …" : ""}).`;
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
    let deleted = 0, total = 0, truncated = false;
    const ranked = entries.filter((e) => !e.isDir)
      .sort((a, b) =>
        hfsRank(paths.get(a) ?? a.name) - hfsRank(paths.get(b) ?? b.name));
    for (const e of ranked) {
      const path = paths.get(e) ?? e.name;
      if (e.deleted) { deleted++; continue; }
      if (files.length >= HFS_FILES_MAX || total >= HFS_TOTAL_CAP) {
        unreadable.push(path);
        truncated = true;
        continue;
      }
      let taken = false;
      for (const fork of ["data", "resource"] as const) {
        const size = fork === "data" ? e.dataSize : e.rsrcSize;
        if (!size || size > HFS_FORK_CAP) continue;
        const bytes = await vol.readFork(e, fork, HFS_FORK_CAP)
          .catch(() => null);
        if (bytes && hfsClaimed(path, bytes)) {
          files.push({ name: path, data: bytes });
          total += bytes.length;
          taken = true;
          break;
        }
      }
      if (!taken) unreadable.push(path);
    }
    return { volume: vol.name, files, unreadable, deleted,
             bytesRead: vol.bytesRead, truncated };
  } catch (e) {
    console.warn("drop: HFS image won't unpack:", e);
    return null;
  }

}
