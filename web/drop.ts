/**
 * Drag-dropped raw pack containers (.fsh/.grv/.plt/.acc/.azn/.REZ),
 * 256-color BMP backdrops and Mac pictures: PICT files and resource
 * forks that carry pictures. The drop handlers in web/main.ts and
 * web/addons.ts decode each file they were handed here, one at a time.
 * The decode itself lives in web/packdecode.ts — DOM-free so a Worker
 * can run it off the tank's thread and a thread without workers can
 * slice it; this module re-exports that surface and keeps the
 * Import-window sorting that also pulls in the sound records.
 */
import { isBmp } from "../core/data/bmp.js";
import { isPack } from "../core/data/fsh.js";
import { hasMacPictures, isPictFile } from "../core/data/macpics.js";
import { fileSoundRecords } from "../core/data/snd.js";
import { isPict } from "../core/data/pict.js";
import { openFork } from "../core/data/resfork.js";
import { decodeDroppedPack } from "./packdecode.js";
import type { DroppedPack } from "./packdecode.js";

export { BACKDROP_MIN, decodeDroppedPack, dropSection }
  from "./packdecode.js";
export type { DroppedPack } from "./packdecode.js";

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
