/**
 * Persistence for dropped .azpack folders: a folder drop is zipped into
 * a single blob and stored under a local: URL, so it survives a restart
 * like every other add-on. The zip round-trip lives here so the drop
 * handler and the launch restore in main.ts stay thin.
 */
import { zipSync, unzipSync } from "fflate";
import type { Zippable } from "fflate";
import { LOCAL_PREFIX } from "./store.js";

/** Zip a folder's files into a single blob for packPut. Level 0
 *  (store, no deflate): pack pictures are already compressed, so
 *  deflating them only costs time on the tank's thread and can even
 *  grow the blob. The stored size stays within zip-header overhead of
 *  the folder's own size. */
export function zipFiles(files: Map<string, Uint8Array>): Uint8Array {
  const zippable: Zippable = {};
  for (const [path, data] of files)
    zippable[path] = data;
  return zipSync(zippable, { level: 0 });
}

/** Unzip a stored blob back into a path -> bytes map. */
export function unzipFiles(data: Uint8Array): Map<string, Uint8Array> {
  const unzipped = unzipSync(data);
  const out = new Map<string, Uint8Array>();
  for (const [path, bytes] of Object.entries(unzipped))
    out.set(path, bytes);
  return out;
}

/** The local: URL a dropped .azpack folder is stored under. The name is
 *  sanitized so a folder named "a/b" can't escape the local: namespace. */
export function azpackLocalUrl(name: string): string {
  const safe = name.replace(/[/\\]/g, "_").replace(/[^\w._-]/g, "_");
  return `${LOCAL_PREFIX}${safe}.azpack`;
}

/** What a dropped .azpack folder is called: its own name without the
 *  extension, as a dropped file is. Files dropped without their folder
 *  take the first name in the pack, then its tag. A converted pack's tag
 *  names nothing: it is the original file's type, "XXXX" in every fish
 *  pack. Only a pack made by hand has a name there. */
export function azpackName(folder: string,
                           names: readonly { name?: unknown }[] = [],
                           tag?: unknown): string {
  const own = folder.replace(/\.azpack$/i, "").trim();
  if (own) return own;
  for (const inside of [names[0]?.name, tag])
    if (typeof inside === "string" && inside.trim() &&
        inside.trim() !== "XXXX")
      return inside.trim();
  return "Dropped folder";
}

/** The storage key of a dropped .azpack folder: its name, and a checksum
 *  of the name and the pack's manifest. The same pack dropped again
 *  keeps its key and replaces its stored copy. Another pack from a
 *  folder of the same name ("out", say) gets a key of its own, and so
 *  do names that clean to the same characters. */
export function azpackStorageKey(name: string, manifest: Uint8Array): string {
  let h = 0x811c9dc5; // FNV-1a
  for (const bytes of [new TextEncoder().encode(`${name}\n`), manifest])
    for (const b of bytes) h = Math.imul(h ^ b, 0x01000193);
  return azpackLocalUrl(
    `${name}-${(h >>> 0).toString(16).padStart(8, "0")}`);
}

/** A read function over an unzipped folder, matching the signature
 *  loadAzpack and usePack expect. Throws for missing paths. */
export function readUnzipped(
    files: Map<string, Uint8Array>,
): (path: string) => Promise<Uint8Array> {
  return async (path: string) => {
    const data = files.get(path);
    if (!data) throw new Error(`pack file missing: ${path}`);
    return data;
  };
}
