import { describe, expect, it } from "vitest";
import { restoredFish } from "./tankmodel.js";
import type { SavedFish } from "./tankmodel.js";
import { isSavedAddon } from "./import.js";
import { Aquarium } from "../core/aquarium/aquarium.js";

// A museum of old tanks. Each fixture is a real save written by a
// released version's own code (git tags v0.2.0 through v0.10.0 and the
// 2.3.0 line), harvested by running that tag's build in a browser and
// letting it save. Every change to the save format or the restore
// path must keep loading these: otherwise tanks owned since those
// releases silently lose fish, names, health, decorations or add-ons.
const FIXTURES = import.meta.glob<string>("./fixtures/tanks/*.fins.json", {
  query: "?raw", import: "default", eager: true,
});

interface FixtureTank {
  v: number;
  tickCount?: number;
  waterQuality?: number;
  fish: Array<Partial<SavedFish> & Record<string, unknown>>;
  addons: unknown[];
  scenery?: Record<string, unknown>;
  aquarium?: unknown;
  savedAt?: number;
  journal?: unknown[];
}

function tank(name: string): FixtureTank {
  const raw = FIXTURES[`./fixtures/tanks/${name}.fins.json`];
  expect(raw, `fixture ${name} missing`).toBeTypeOf("string");
  return JSON.parse(raw as string) as FixtureTank;
}

// The structural check of parseTank() in main.ts, which cannot be
// imported here (main.ts wires the DOM at import time).
function parseTank(raw: unknown): FixtureTank | null {
  const s = raw as Partial<FixtureTank> | null;
  if ((s?.v !== 1 && s?.v !== 2) ||
      !Array.isArray(s?.fish) || !Array.isArray(s?.addons))
    return null;
  return s as FixtureTank;
}

const asSaved = (f: FixtureTank["fish"][number]) =>
  f as Partial<SavedFish> & { x: number; y: number };

const rand = () => 0.5;

const NAMES = Object.keys(FIXTURES)
  .map((k) => k.replace("./fixtures/tanks/", "").replace(".fins.json", ""))
  .sort();

describe("museum tank fixtures", () => {
  it("has the expected fixtures", () => {
    expect(NAMES).toEqual([
      "v0.10.0-addons", "v0.10.0-empty", "v0.10.0-old", "v0.10.0-sickdead",
      "v0.2.0-addons", "v0.2.0-fish6", "v0.4.0-sickdead", "v0.5.0-addons",
      "v2.3.0-fish6",
    ]);
  });

  // Every fixture, whatever its age: the structural check accepts it,
  // no add-on is malformed, every fish restores to finite coordinates,
  // and the aquarium block (when the version wrote one) loads.
  for (const name of NAMES) {
    it(`${name} loads whole`, () => {
      const t = parseTank(tank(name));
      expect(t, `${name} rejected by the structural check`).not.toBeNull();
      expect(t!.addons.every(isSavedAddon), `${name} has a malformed add-on`)
        .toBe(true);
      const ids = new Set<number>();
      for (const f of t!.fish) {
        const r = restoredFish(asSaved(f));
        expect(Number.isFinite(r.x) && Number.isFinite(r.y)).toBe(true);
        if (r.id !== undefined) {
          expect(ids.has(r.id), `duplicate fish id ${r.id}`).toBe(false);
          ids.add(r.id);
        }
      }
      if (t!.aquarium !== undefined) {
        const a = Aquarium.fromJSON(t!.aquarium, rand);
        expect(Number.isFinite(a.water.o2)).toBe(true);
        expect(Number.isFinite(a.water.temp)).toBe(true);
        expect(Number.isFinite(a.minutes)).toBe(true);
      }
      if (t!.savedAt !== undefined)
        expect(Number.isFinite(t!.savedAt)).toBe(true);
    });
  }

  it("v0.2.0-fish6: six fish, pre-life-model (no life, no name)", () => {
    const t = tank("v0.2.0-fish6");
    expect(t.fish).toHaveLength(6);
    expect(t.addons).toEqual([]);
    expect(t.aquarium).toBeUndefined(); // predates the life model
    const restored = t.fish.map((f) => restoredFish(asSaved(f)));
    expect(restored.map((r) => r.id)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(restored.every((r) => r.species === "neon")).toBe(true);
    expect(restored.every((r) => r.life === undefined)).toBe(true);
  });

  it("v0.2.0-addons: installed add-ons and their placed decorations", () => {
    const t = tank("v0.2.0-addons");
    expect(t.fish).toHaveLength(2);
    expect(t.addons).toHaveLength(2);
    const addons = t.addons as Array<
      { url: string; section: string; inner: string; places?: number[] }>;
    const fishPack = addons[0]!;
    const gravel = addons[1]!;
    expect(fishPack.section).toBe("fish");
    expect(fishPack.inner).toBe("angel");
    expect(fishPack.url).toContain("fish.zip#angel.fsh");
    expect(gravel.section).toBe("gravel");
    expect(gravel.inner).toBe("brownsand");
    expect(gravel.places).toEqual([70, 200, 260]);
  });

  it("v0.4.0-sickdead: a sick fish keeps its disease on restore", () => {
    const t = tank("v0.4.0-sickdead");
    expect(t.fish).toHaveLength(2); // v0.4.0 culled the dead body at save
    const sick = restoredFish(asSaved(t.fish[0]!));
    expect(sick.id).toBe(1);
    expect(sick.life?.sick?.disease).toBe(2);
    expect(sick.life?.sick?.amount).toBeCloseTo(0.5);
    const healthy = restoredFish(asSaved(t.fish[1]!));
    expect(healthy.id).toBe(3);
    expect(healthy.life?.sick).toBeNull();
    expect(healthy.life?.health).toBe(90);
  });

  it("v0.5.0-addons: names, scenery and add-ons survive", () => {
    const t = tank("v0.5.0-addons");
    const restored = t.fish.map((f) => restoredFish(asSaved(f)));
    expect(restored.map((r) => r.name)).toEqual(["Fish1", "Fish2"]);
    expect(t.addons).toHaveLength(2);
    expect(t.scenery?.backdrop).toContain("gravel.zip#brownsand");
    expect(t.scenery?.gravel).toContain("gravel.zip#brownsand");
    expect(Aquarium.fromJSON(t.aquarium, rand).minutes).toBe(0);
  });

  it("v0.10.0-sickdead: sick and dead fish keep their state", () => {
    const t = tank("v0.10.0-sickdead");
    expect(t.fish).toHaveLength(3);
    const r = t.fish.map((f) => restoredFish(asSaved(f)));
    const sick = r[0]!;
    const dead = r[1]!;
    const healthy = r[2]!;
    expect(sick.life?.sick?.disease).toBe(2);
    expect(dead.id).toBe(2);
    expect(dead.life?.dead?.cause).toBe(1);
    expect(dead.state).toBe("dead");   // a restored body must not re-announce
    expect(dead.corpse).toBe("sink");   // and it settles on the bottom
    expect(healthy.life?.health).toBe(90);
    expect(Array.isArray(t.journal)).toBe(true);
  });

  it("v0.10.0-old: a tank away for 30 days keeps its catch-up state", () => {
    const t = tank("v0.10.0-old");
    expect(t.fish).toHaveLength(1);
    const f = restoredFish(asSaved(t.fish[0]!));
    expect(f.life?.dead?.cause).toBe(12); // starved while the tank was away
    expect(f.life?.age).toBeGreaterThan(900_000);
    const a = Aquarium.fromJSON(t.aquarium, rand);
    expect(a.minutes).toBe(86_400); // the month away ran as catch-up
    expect(t.journal).toHaveLength(1);
  });

  it("v0.10.0-empty: an empty tank with aged water", () => {
    const t = tank("v0.10.0-empty");
    expect(t.fish).toEqual([]);
    expect(t.addons).toEqual([]);
    const a = Aquarium.fromJSON(t.aquarium, rand);
    expect(a.water.o2).toBe(786);
    expect(a.water.chlorine).toBe(0); // aged, not fresh tap
    expect(a.minutes).toBe(0);
  });

  it("v0.10.0-addons: current-release add-ons, scenery and journal", () => {
    const t = tank("v0.10.0-addons");
    expect(t.fish.map((f) => restoredFish(asSaved(f)).name))
      .toEqual(["Fish1", "Fish2"]);
    expect(t.addons).toHaveLength(2);
    const gravel = t.addons[1] as { places?: number[] };
    expect(gravel.places).toEqual([70, 200, 260]);
    expect(t.scenery?.backdrop).toContain("gravel.zip#brownsand");
    expect(Aquarium.fromJSON(t.aquarium, rand).water.o2).toBe(786);
  });

  it("v2.3.0-fish6: saves from the newer 2.3.0 line load on this build", () => {
    const t = tank("v2.3.0-fish6");
    expect(t.v).toBe(2);
    expect(t.fish).toHaveLength(6);
    const restored = t.fish.map((f) => restoredFish(asSaved(f)));
    expect(restored.map((r) => r.name))
      .toEqual(["Fish1", "Fish2", "Fish3", "Fish4", "Fish5", "Fish6"]);
    expect(restored.every((r) => r.life !== undefined &&
      Number.isFinite(r.life.health))).toBe(true);
  });
});
