import type { Fish } from "../core/sim.js";
import type { SavedAquarium } from "../core/aquarium/aquarium.js";
import type { SpeciesCare } from "../core/data/species.js";
import type { DiaryEntry } from "./diary.js";
import { isSavedAddon } from "./import.js";
import type { Importable } from "./import.js";
import { SAVE_VERSION } from "./tanksave.js";

export type SceneryChoice = Partial<Record<"backdrop" | "gravel", string>>;

export interface SavedTank {
  // v=1 predates fish spawning on install: its addons list can hold fish
  // packs the roster never gained. v=2 rosters are authoritative.
  v: 1 | 2;
  tickCount: number;
  waterQuality: number;
  fish: Partial<Fish>[];
  addons: Importable[];
  /** The chosen scenery (see sceneryChoice) — add-on urls. */
  scenery?: SceneryChoice;
  /** Water, equipment and medicine (core/aquarium); absent in saves
   * from before the life model, which start with fresh aged water. */
  aquarium?: SavedAquarium;
  /** When this was saved (ms since 1970): the time the tank was away,
   * which the aquarium catches up on the next launch. */
  savedAt?: number;
  /** Each installed fish pack's care needs, by pack url, so catch-up
   * can run before the packs themselves have restored. */
  care?: Record<string, SpeciesCare>;
  /** Last live plant area, px². Catch-up runs before asynchronous decor
   * art has restored; without it the plants miss the whole absence. */
  plantArea?: number;
  journal?: DiaryEntry[];
}
/** The structural check shared by loadTank and tank-file import:
 * unknown keys ride along — save fields this build doesn't know yet
 * belong to a newer version, not to us. */
export function parseTank(raw: unknown): SavedTank | null {
  const s = raw as SavedTank;
  if ((s?.v !== 1 && s?.v !== SAVE_VERSION) ||
      !Array.isArray(s.fish) || !Array.isArray(s.addons))
    return null;
  // Fish entries only need to be objects: the restore path's filter +
  // restoredFish drop or clamp anything malformed. Add-on records
  // are fetched by URL, so a malformed one is dropped here; it must
  // not cost the whole tank.
  const addons = s.addons.filter(isSavedAddon);
  if (addons.length < s.addons.length)
    console.warn("tank save: dropped",
                 s.addons.length - addons.length, "malformed add-on(s)");
  return { ...s, addons };
}
