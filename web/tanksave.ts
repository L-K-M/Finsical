/**
 * Where the tank save lives in localStorage, kept out of main.ts so vitest
 * can drive it with a fake store (the tankclaim.test.ts LeaseStore pattern).
 * main.ts owns the schema (SavedTank/parseTank); this module owns the keys
 * and whether a write actually landed.
 *
 * The keys are part of the on-disk contract — verify scripts and older
 * builds read the same literals, so they stay here, defined once.
 */
export const SAVE_KEY = "finsical:tank";
/** A partly-unreadable save kept aside, so a parser bug or a corrupt
 * write can't destroy the user's tank for good. */
export const UNREADABLE_KEY = SAVE_KEY + ".unreadable";
/** The outgoing tank, kept when an imported .fins replaces it. */
export const BACKUP_KEY = SAVE_KEY + ".bak";

/** The newest save version this build writes — main.ts's parseTank
 * accepts v 1 and SAVE_VERSION. A save with a higher numeric v was
 * written by a newer Finsical. Bump this whenever a new persisted
 * field is added to SavedTank: an older build drops fields it does not
 * know at its first save, so the version must go up with every
 * persisted field to let older builds recognize the save as newer. */
export const SAVE_VERSION = 2;

/** True when `raw` parses as JSON with a numeric v above SAVE_VERSION:
 * a tank saved by a newer Finsical. This build must show its own new
 * tank instead, never write over that save, and keep it aside. */
export function isNewerSave(raw: string | null): boolean {
  if (raw === null) return false;
  try {
    const v = (JSON.parse(raw) as { v?: unknown } | null)?.v;
    return typeof v === "number" && Number.isFinite(v) && v > SAVE_VERSION;
  } catch { return false; }
}

/** localStorage narrowed to the save's operations — injectable for
 * tests. setItem may throw (quota exceeded, storage blocked); the reads
 * never do, but a hostile environment can, so callers still guard. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The page's localStorage as a StorageLike. Reads swallow storage-off
 * errors (private mode); writes propagate, so writeSave can report them. */
export function localStore(): StorageLike {
  return {
    getItem: (k) => {
      try { return localStorage.getItem(k); } catch { return null; }
    },
    setItem: (k, v) => { localStorage.setItem(k, v); },
    removeItem: (k) => { try { localStorage.removeItem(k); }
                         catch { /* storage off */ } },
  };
}

/** Read a raw value; null when absent or unreadable. */
export function readRaw(store: StorageLike, key: string): string | null {
  try { return store.getItem(key); } catch { return null; }
}

/** Write `json` at `key`. False when the write threw — a full or blocked
 * store must read as "not saved", never as success. */
export function writeSave(store: StorageLike, key: string,
                          json: string): boolean {
  try { store.setItem(key, json); return true; }
  catch { return false; }
}

/** Keep a partly-unreadable save aside under UNREADABLE_KEY. Best-effort:
 * the sidecar is a courtesy copy, its failure changes nothing. */
export function stashUnreadable(store: StorageLike, raw: string): void {
  try { store.setItem(UNREADABLE_KEY, raw); } catch { /* best-effort */ }
}

/** Drop the sidecar once the live save reads clean again, so a recovered
 * tank doesn't leave the ghost copy behind forever. */
export function clearUnreadable(store: StorageLike): void {
  try { store.removeItem(UNREADABLE_KEY); } catch { /* storage off */ }
}

export type InstallResult = "written" | "failed";

/** Install an imported tank: the outgoing save stays recoverable under
 * BACKUP_KEY (skipped when there is none — an empty string isn't valid
 * JSON and would need special-casing later), then the new JSON goes in.
 * "failed" means SAVE_KEY still holds the outgoing tank. */
export function installSave(store: StorageLike,
                            json: string): InstallResult {
  try {
    const prior = store.getItem(SAVE_KEY);
    if (prior !== null) store.setItem(BACKUP_KEY, prior);
  } catch { /* backup is best-effort */ }
  return writeSave(store, SAVE_KEY, json) ? "written" : "failed";
}

// ---- the autosave ring behind Revert to… -------------------------------
// The last AUTOSAVE_CAP snapshots, oldest first, as one JSON array under
// AUTOSAVE_KEY. One atomic write per push: a crash mid-write leaves the
// previous ring intact. The ring is as untrusted as localStorage itself —
// readAutosaves checks each entry's shape, and a revert validates through
// parseTank before installing.
export const AUTOSAVE_KEY = "finsical:tank:autosaves";
export const AUTOSAVE_CAP = 20;

export interface Autosave { at: number; json: string }

/** True when an autosave should be written now: forced always; else
 * only once `everyMs` has passed since `lastAt` — except when the
 * wall clock went back (now < lastAt), which counts as the interval
 * having passed, so a set-back clock can't freeze the ring until wall
 * time catches up. */
export function autosaveDue(now: number, lastAt: number, force: boolean,
                            everyMs: number): boolean {
  if (force) return true;
  if (now < lastAt) return true;
  return now - lastAt >= everyMs;
}

/** The ring in time order, oldest first — a clock set back or a
 * revert can leave the stored order otherwise. The input is not
 * mutated. */
export function autosavesInTimeOrder(ring: readonly Autosave[]):
    Autosave[] {
  return [...ring].sort((a, b) => a.at - b.at);
}

/** The ring as stored; [] when absent or damaged. */
export function readAutosaves(store: StorageLike): Autosave[] {
  const raw = readRaw(store, AUTOSAVE_KEY);
  if (raw === null) return [];
  try {
    const a: unknown = JSON.parse(raw);
    if (!Array.isArray(a)) return [];
    const out: Autosave[] = [];
    for (const e of a) {
      if (e !== null && typeof e === "object" &&
          typeof (e as Autosave).at === "number" &&
          Number.isFinite((e as Autosave).at) &&
          typeof (e as Autosave).json === "string")
        out.push({ at: (e as Autosave).at, json: (e as Autosave).json });
    }
    return out;
  } catch { return []; }
}

/** Append one snapshot, dropping the oldest past `cap`. A snapshot
 * identical to the newest entry adds nothing and is skipped. On a store
 * that refuses the write, drop the oldest entries and try again, down
 * to the newest entries that fit, so a nearly full origin doesn't freeze
 * the ring on day one. If nothing containing the new snapshot fits,
 * leave no stale ring behind to hold space the tank needs; false means
 * the copy wasn't kept (autosaves are best-effort). */
export function pushAutosave(store: StorageLike, json: string, at: number,
                             cap = AUTOSAVE_CAP): boolean {
  const ring = readAutosaves(store);
  if (ring.length > 0 && ring[ring.length - 1]!.json === json) return true;
  ring.push({ at, json });
  while (ring.length > cap) ring.shift();
  for (let keep = ring.length; keep > 0; keep--) {
    if (writeSave(store, AUTOSAVE_KEY,
                  JSON.stringify(ring.slice(ring.length - keep))))
      return true;
  }
  // Even the new snapshot alone does not fit. A failed write leaves the
  // stored ring untouched, so drop a stale one only when removal works.
  try { store.removeItem(AUTOSAVE_KEY); } catch { /* blocked */ }
  return false;
}

/** Write the tank save, giving the autosave ring up when the store
 * refuses it: drop the ring and write the tank once more, then keep the
 * newest ring entries that still fit beside it. The tank matters more
 * than its autosaves. True when SAVE_KEY now holds `json`. */
export function writeSaveGivingUpRing(store: StorageLike,
                                      json: string): boolean {
  if (writeSave(store, SAVE_KEY, json)) return true;
  const ring = readAutosaves(store);
  if (ring.length === 0) return false;
  try { store.removeItem(AUTOSAVE_KEY); } catch { return false; }
  if (!writeSave(store, SAVE_KEY, json)) {
    // Even alone the tank does not fit: put the old ring back.
    writeSave(store, AUTOSAVE_KEY, JSON.stringify(ring));
    return false;
  }
  for (let keep = ring.length; keep > 0; keep--) {
    if (writeSave(store, AUTOSAVE_KEY,
                  JSON.stringify(ring.slice(ring.length - keep))))
      break;
  }
  return true;
}

/** What a snapshot holds, for the Revert sheet's labels — read shallowly
 * from the raw JSON; null when it isn't a tank shape at all. */
export function autosaveSummary(json: string):
    { fish: number; water: number | null } | null {
  try {
    const s = JSON.parse(json) as { fish?: unknown;
                                     waterQuality?: unknown } | null;
    if (!s || !Array.isArray(s.fish)) return null;
    const w = s.waterQuality;
    return { fish: s.fish.length,
             water: typeof w === "number" && Number.isFinite(w)
               ? Math.min(1, Math.max(0, w)) : null };
  } catch { return null; }
}

/** "Tuesday, 4:12 PM" for a sheet row, the Mac's default long form.
 * Weekday and time format separately: some ICU builds drop the comma
 * between them in the combined pattern. */
export function autosaveWhen(at: number, d = new Date(at)): string {
  const day = new Intl.DateTimeFormat("en-US", { weekday: "long" })
    .format(d);
  const time = new Intl.DateTimeFormat("en-US",
    { hour: "numeric", minute: "2-digit" }).format(d);
  return `${day}, ${time}`;
}

/** One sheet row: "Tuesday, 4:12 PM — 14 fish, water 78%". With
 * `short`, the date alone ("Tue, 4:12 PM") — for alert boxes too
 * narrow for a summary to fit a button. */
export function autosaveLabel(at: number,
                              summary: { fish: number;
                                         water: number | null } | null,
                              d?: Date, short = false): string {
  const date = d ?? new Date(at);
  const day = new Intl.DateTimeFormat("en-US",
    { weekday: short ? "short" : "long" }).format(date);
  const time = new Intl.DateTimeFormat("en-US",
    { hour: "numeric", minute: "2-digit" }).format(date);
  const when = `${day}, ${time}`;
  if (short || !summary) return when;
  const bits = [`${summary.fish} fish`];
  if (summary.water !== null)
    bits.push(`water ${Math.round(summary.water * 100)}%`);
  return `${when} — ${bits.join(", ")}`;
}
