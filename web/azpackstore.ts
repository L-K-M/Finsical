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

/** The storage key for a dropped .azpack folder, keyed by the pack's
 *  own tag as well as the folder name — two different packs in
 *  same-named folders must not overwrite each other. When the base key
 *  is already owned by a different pack (its add-on record carries a
 *  different tag), a numbered suffix is tried until a key that is
 *  either free or already owned by the same tag is found — so the same
 *  pack re-dropped keeps its key instead of accumulating copies.
 *  `taken` maps existing keys to the tag that owns them (from
 *  installedAddons' inner field). Tags that clean to the same
 *  characters (two Japanese names of the same length, say) share a
 *  base key; the suffix keeps them apart. */
export function azpackStorageKey(
    tag: string, folderName: string,
    taken: ReadonlyMap<string, string>): string {
  const base = azpackLocalUrl(`${tag} ${folderName}`);
  const owner = taken.get(base);
  if (owner === undefined || owner === tag) return base;
  for (let i = 2; ; i++) {
    const candidate = azpackLocalUrl(`${tag} ${folderName} ${i}`);
    const candidateOwner = taken.get(candidate);
    if (candidateOwner === undefined || candidateOwner === tag)
      return candidate;
  }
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
