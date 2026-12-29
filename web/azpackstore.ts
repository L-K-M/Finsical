/**
 * Persistence for dropped .azpack folders: a folder drop is zipped into
 * a single blob and stored under a local: URL, so it survives a restart
 * like every other add-on. The zip round-trip lives here so the drop
 * handler and the launch restore in main.ts stay thin.
 */
import { zipSync, unzipSync } from "fflate";
import type { Zippable } from "fflate";
import { LOCAL_PREFIX } from "./store.js";

/** Zip a folder's files into a single blob for packPut. */
export function zipFiles(files: Map<string, Uint8Array>): Uint8Array {
  const zippable: Zippable = {};
  for (const [path, data] of files)
    zippable[path] = data;
  return zipSync(zippable);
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
