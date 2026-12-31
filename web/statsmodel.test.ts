import { describe, expect, it } from "vitest";
import { Aquarium } from "../core/aquarium/aquarium.js";
import { MEDICINES } from "../core/aquarium/disease.js";
import { curesFor, deriveStats, deriveWater, hungerLabel,
         HUNGER_STARVING, milestone, SPARK_H, SPARK_SLOT_MS, SPARK_W,
         OUTSIDE_ACTIONS, sparkColumns, sparkRow, summaryText, tabIndex,
         trend, uptime }
  from "./statsmodel.js";
import { DAY_TICKS, Sim } from "../core/sim.js";
import { hourLabel } from "../core/light.js";
import { HUNGER_SEEK, QUALITY_SEEK } from "../core/tuning.js";
import { DEFAULT_CARE, tightestLimits } from "../core/data/species.js";
import type { SpeciesCare } from "../core/data/species.js";
import type { StatsInput } from "./statsmodel.js";

const base = {
  fish: [
    { species: "Guppy", hunger: 0.2, state: "drift" },
    { species: "Angel", hunger: 0.6, state: "seek" },
  ],
  waterQuality: 0.9, food: 0, foodSettled: 0,
  light: 1, tickCount: 30 * 60 * 90, // 90 min
};

describe("deriveStats", () => {
  it("keeps the latest valid diary event when an imported entry is corrupt", () => {
    const journal = [
      { date: "2026-10-03 12:00:00", event: "Golden meal!", fishId: 4 },
      null,
    ] as unknown as StatsInput["journal"];
    expect(deriveStats({ ...base, journal }).latestDiary)
      .toBe("Golden meal!");
  });

  it("keeps a golden meal off the diary line when a death came before it", () => {
    const journal = [
      { date: "2026-10-03 12:00:00", event: "New fry: guppy", fishId: 9 },
      { date: "2026-10-04 08:00:00", event: "Nemo has died. Cause: Old age.", fishId: 4 },
      { date: "2026-10-04 09:00:00", event: "Golden meal!", fishId: 2 },
    ];
    const s = deriveStats({ ...base, journal });
    expect(s.latestDiary).toBe("Nemo has died. Cause: Old age.");
    // The window lists the diary newest first, corrupt entries gone.
    expect(s.diary.map((e) => e.event)).toEqual([
      "Golden meal!", "Nemo has died. Cause: Old age.", "New fry: guppy",
    ]);
    // Until the first entry, the tank-age milestone stands in.
    expect(deriveStats(base).latestDiary).toBeNull();
    expect(deriveStats(base).diary).toEqual([]);
  });

  it("averages hunger across fish and finds the hungriest", () => {
    const s = deriveStats(base);
    expect(s.fishCount).toBe(2);
    expect(s.avgHunger).toBeCloseTo(0.4);
    expect(s.hungriest).toEqual({ name: "Angel", hunger: 0.6 });
    expect(s.seeking).toBe(1);
    expect(s.waterPct).toBe(90);
    expect(s.phase).toBe("day");
    expect(s.uptimeMin).toBe(90);
  });

  it("handles an empty tank", () => {
    const s = deriveStats({ ...base, fish: [] });
    expect(s.avgHunger).toBeNull();
    expect(s.hungriest).toBeNull();
    expect(s.advice[0]).toMatch(/No fish/);
  });

  it("tolerates missing fields", () => {
    const s = deriveStats({});
    expect(s.fishCount).toBe(0);
    expect(s.waterPct).toBe(100);
    expect(s.food).toBe(0);
  });

  it("warns about foul water before hunger advice", () => {
    const s = deriveStats({ ...base, waterQuality: 0.2 });
    expect(s.advice[0]).toMatch(/foul/);
    expect(s.advice[0]).toMatch(/won't eat/);
  });

  it("suppresses feeding advice while water is foul", () => {
    const s = deriveStats({
      ...base, waterQuality: 0.2,
      fish: [{ species: "Guppy", hunger: 0.9, state: "drift" }],
    });
    expect(s.advice.join(" ")).not.toMatch(/hungry|starving/);
  });

  it("flags rotting food as an overfeeding hint", () => {
    const s = deriveStats({ ...base, waterQuality: 0.6, foodSettled: 2 });
    expect(s.advice.some((a) => /rotting/.test(a))).toBe(true);
  });

  it("doesn't contradict itself when foul water sank the food", () => {
    // Below QUALITY_SEEK the advice is already "stop feeding" — the
    // portion-size hint must not stack a "feed a little less" beside it.
    const s = deriveStats({ ...base, waterQuality: 0.2, foodSettled: 2 });
    expect(s.advice.join(" ")).toMatch(/Stop feeding/);
    expect(s.advice.join(" ")).not.toMatch(/rotting/);
  });

  it("matches the sim at exactly QUALITY_SEEK: fish won't eat", () => {
    // The sim refuses food at waterQuality <= QUALITY_SEEK, so at the
    // boundary the advice must already say stop feeding — not invite
    // a meal the fish will ignore.
    const s = deriveStats({ ...base, waterQuality: QUALITY_SEEK,
                            foodSettled: 2,
                            fish: [{ hunger: 0.9, state: "seek" }] });
    expect(s.advice.join(" ")).toMatch(/Stop feeding/);
    expect(s.advice.join(" ")).not.toMatch(/hungry|rotting/);
    // One step above the boundary the feeding and portion hints both
    // come back — the shared gate re-enables every check at once.
    const ok = deriveStats({ ...base,
      waterQuality: QUALITY_SEEK + 0.01, foodSettled: 2,
      fish: [{ hunger: 0.9, state: "seek" }] });
    expect(ok.advice.join(" ")).toMatch(/hungry/);
    expect(ok.advice.join(" ")).toMatch(/rotting/);
  });

  it("advises feeding when the tank is hungry", () => {
    const s = deriveStats({
      ...base,
      fish: [{ hunger: 0.7, state: "seek" }, { hunger: 0.5, state: "drift" }],
    });
    expect(s.advice[0]).toMatch(/hungry/);
  });

  it("feeding hints name the amount and the cap, never 'until they stop begging'", () => {
    // One press of F drops a single pinch, and begging ends at hunger
    // 0.75 — one pellet for a small fish — which measured to underfeed.
    // Three or four pellets a day rot and foul the water (16-63 % alive
    // at 12-24 fish after 90 days). So the hint
    // must name the amount (about two pellets per fish) and the cap
    // (more only rots), not the begging stop.
    const s = deriveStats({
      ...base,
      fish: [{ hunger: 0.7, state: "seek" }, { hunger: 0.5, state: "drift" }],
    });
    expect(s.advice[0]).toMatch(/two pellets per fish/);
    expect(s.advice[0]).toMatch(/rots on the gravel/);
    expect(s.advice[0]).not.toMatch(/until they stop begging/);
    const starving = deriveStats({
      ...base,
      fish: [{ species: "Betta", hunger: 0.95, state: "drift" },
             { hunger: 0.1, state: "drift" }],
    });
    expect(starving.advice[0]).toMatch(/two pellets per fish/);
    expect(starving.advice[0]).toMatch(/rot on the gravel/);
    expect(starving.advice[0]).not.toMatch(/until it stops begging/);
  });

  it("names a starving fish even when the average is fine", () => {
    const s = deriveStats({
      ...base,
      fish: [{ species: "Betta", hunger: 0.95, state: "drift" },
             { hunger: 0.1, state: "drift" }],
    });
    expect(s.advice[0]).toMatch(/Betta.*starving/);
  });

  it("reports healthy when nothing needs doing", () => {
    expect(deriveStats(base).advice[0]).toMatch(/healthy/);
  });

  it("warns about depleted oxygen even while fish can still eat", () => {
    const s = deriveStats({ ...base, waterQuality: 0.4,
                           aquarium: { oxygenSat: 0.4 } });
    expect(s.advice[0]).toMatch(/Oxygen.*filter/);
    expect(s.advice.join(" ")).not.toMatch(/healthy/);
  });

  it("combines chlorine and low oxygen into one sentence when both are true", () => {
    const s = deriveStats({ ...base, waterQuality: 0.4,
      fish: [{ hunger: 0.6, state: "drift" }],
      aquarium: { oxygenSat: 0.2, chlorine: 0.5, filterDirt: 95 },
    });
    expect(s.advice).toHaveLength(2);
    // One combined water hint, not two separate ones.
    expect(s.advice[0]).toMatch(/[Cc]hlorine/);
    expect(s.advice[0]).toMatch(/oxygen/i);
    expect(s.advice[1]).toMatch(/hungry/i);
  });

  it("#403: chlorine and oxygen are never hidden by a starving fish", () => {
    // The acute water danger takes the first slot; the fish problem
    // takes the second. Neither hides the other.
    const s = deriveStats({ ...base, waterQuality: 0.4,
      fish: [
        { species: "Betta", hunger: 0.95, state: "drift" },
        { species: "Guppy", hunger: 0.1, state: "drift" },
        { species: "Tetra", hunger: 0.1, state: "drift" },
      ],
      aquarium: { oxygenSat: 0.2, chlorine: 0.5, filterDirt: 95 },
    });
    expect(s.advice).toHaveLength(2);
    expect(s.advice[0]).toMatch(/[Cc]hlorine/);
    expect(s.advice[0]).toMatch(/oxygen/i);
    expect(s.advice[1]).toMatch(/Betta.*starving/);
  });

  it("#403: chlorine and oxygen are never hidden by a sick fish", () => {
    const s = deriveStats({ ...base, waterQuality: 0.2,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 }],
      aquarium: { oxygenSat: 0.2, chlorine: 0.5 },
    });
    expect(s.advice).toHaveLength(2);
    expect(s.advice[0]).toMatch(/[Cc]hlorine/);
    expect(s.advice[0]).toMatch(/oxygen/i);
    expect(s.advice[1]).toMatch(/Guppy.*White Spot/);
  });

  it("fish/water split: dead fish (water) and sick fish (fish) share the two slots", () => {
    // No chlorine or oxygen: dead fish is the worst water problem,
    // sick fish is the worst fish problem. Dead (urgency 2) ties with
    // sick (urgency 2); water wins the tie.
    const s = deriveStats({ ...base,
      fish: [
        { species: "Guppy", hunger: 0.3, sick: 0 },
        { species: "Tetra", hunger: 0.3, dead: 12 },
      ],
    });
    expect(s.advice).toHaveLength(2);
    expect(s.advice[0]).toMatch(/dead/i);
    expect(s.advice[1]).toMatch(/Guppy.*White Spot/);
  });

  it("fish/water split: chlorine (water) and sick fish (fish) share the slots", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 }],
      aquarium: { chlorine: 0.5 },
    });
    expect(s.advice).toHaveLength(2);
    expect(s.advice[0]).toMatch(/[Cc]hlorine/);
    expect(s.advice[1]).toMatch(/Guppy.*White Spot/);
  });

  it("fish/water split: when only fish have problems, fish gets both slots", () => {
    const s = deriveStats({ ...base,
      fish: [
        { species: "Guppy", hunger: 0.3, sick: 0 },
        { species: "Betta", hunger: 0.95, state: "drift" },
        { species: "Tetra", hunger: 0.1, state: "drift" },
      ],
    });
    // avgHunger = (0.3 + 0.95 + 0.1) / 3 = 0.45 < HUNGER_FEED, so the
    // starving hint fires. Sick (urgency 2) beats starving (urgency 3).
    expect(s.advice).toHaveLength(2);
    expect(s.advice[0]).toMatch(/Guppy.*White Spot/);
    expect(s.advice[1]).toMatch(/Betta.*starving/);
  });

  it("fish/water split: when only water has problems, water gets both slots", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, state: "drift" }],
      aquarium: { chlorine: 0.5, ammonia: 3 },
    });
    expect(s.advice).toHaveLength(2);
    expect(s.advice[0]).toMatch(/[Cc]hlorine/);
    expect(s.advice[1]).toMatch(/[Aa]mmonia/);
  });

  it("combination of three problems: chlorine, sick, and starving", () => {
    const s = deriveStats({ ...base, waterQuality: 0.4,
      fish: [
        { species: "Guppy", hunger: 0.3, sick: 0 },
        { species: "Betta", hunger: 0.95, state: "drift" },
        { species: "Tetra", hunger: 0.1, state: "drift" },
        { species: "Molly", hunger: 0.1, state: "drift" },
      ],
      aquarium: { chlorine: 0.5 },
    });
    // avgHunger = (0.3+0.95+0.1+0.1)/4 = 0.36 < HUNGER_FEED → starving fires.
    // Water: [chlorine(1)]. Fish: [sick(2), starving(3)].
    // Slot 1 = chlorine (water, 1 <= 2), slot 2 = sick (worst fish).
    expect(s.advice).toHaveLength(2);
    expect(s.advice[0]).toMatch(/[Cc]hlorine/);
    expect(s.advice[1]).toMatch(/Guppy.*White Spot/);
    // Starving is third and hidden — but chlorine and sick are both visible.
    expect(s.advice.join(" ")).not.toMatch(/starving/);
  });

  it("combination of four problems: chlorine, oxygen, dead, sick", () => {
    const s = deriveStats({ ...base,
      fish: [
        { species: "Guppy", hunger: 0.3, sick: 0 },
        { species: "Tetra", hunger: 0.3, dead: 12 },
      ],
      aquarium: { chlorine: 0.5, oxygenSat: 0.2 },
    });
    // Slot 1 = chlorine+oxygen. Slot 2 = the dead fish: one click takes
    // it out, and then the sick fish has the place.
    expect(s.advice).toHaveLength(2);
    expect(s.advice[0]).toMatch(/[Cc]hlorine/);
    expect(s.advice[0]).toMatch(/oxygen/i);
    expect(s.advice[1]).toMatch(/dead fish/);
  });

  it("a dead fish is never hidden behind hints that stay for days", () => {
    const body = { species: "Tetra", hunger: 0.3, dead: 12 };
    const cases: Parameters<typeof deriveStats>[0][] = [
      // Chlorine gasses off slowly, and a hungry fish is hungry again
      // tomorrow.
      { fish: [body, { species: "Guppy", hunger: 0.95, state: "drift" }],
        aquarium: { chlorine: 0.5 } },
      // Low oxygen, and a fish whose medicine is still dissolving.
      { fish: [body, { species: "Guppy", hunger: 0.3, sick: 0 }],
        aquarium: { oxygenSat: 0.2, doses: [{ id: 1100, ml: 150 }] } },
      // One starving fish among fed ones.
      { fish: [body, { species: "Betta", hunger: 0.95, state: "drift" },
               { species: "Guppy", hunger: 0.1, state: "drift" },
               { species: "Molly", hunger: 0.1, state: "drift" }],
        aquarium: { chlorine: 0.5 } },
    ];
    for (const c of cases) {
      const { advice } = deriveStats({ ...base, ...c });
      expect(advice).toHaveLength(2);
      expect(advice[0]).toMatch(/[Cc]hlorine|[Oo]xygen/);
      expect(advice[1]).toMatch(/A dead fish is fouling the water/);
    }
  });

  it("F9: all sick fish are named, not just the first", () => {
    const s = deriveStats({ ...base,
      fish: [
        { species: "Guppy", hunger: 0.3, sick: 0 },
        { species: "Tetra", hunger: 0.3, sick: 0 },
        { species: "Molly", hunger: 0.3, sick: 0 },
      ],
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/Guppy/);
    expect(hint).toMatch(/Tetra/);
    expect(hint).toMatch(/Molly/);
    expect(hint).toMatch(/White Spot/);
  });

  it("F9: sick fish with different diseases are all named", () => {
    const s = deriveStats({ ...base,
      fish: [
        { species: "Guppy", hunger: 0.3, sick: 0 },
        { species: "Tetra", hunger: 0.3, sick: 1 },
      ],
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/Guppy/);
    expect(hint).toMatch(/White Spot/);
    expect(hint).toMatch(/Tetra/);
    expect(hint).toMatch(/Tailrot/);
  });

  it("F9: two sick fish with the same disease share one hint", () => {
    const s = deriveStats({ ...base,
      fish: [
        { species: "Guppy", hunger: 0.3, sick: 0 },
        { species: "Tetra", hunger: 0.3, sick: 0 },
      ],
    });
    const sickHints = s.advice.filter((a) => /White Spot/.test(a));
    expect(sickHints).toHaveLength(1);
    expect(sickHints[0]).toMatch(/Guppy/);
    expect(sickHints[0]).toMatch(/Tetra/);
  });

  it("cures: one medicine treats all diseases present — name only the safe one", () => {
    // White Spot (0) and Tailrot (1): Green Remedy and Methylene Blue
    // both cure both, but Methylene Blue at the label dose costs
    // 13.5 mg/L of oxygen at 100 L — naming it makes
    // an obedient owner lose fish to the remedy. Only the cheap cure
    // may be named.
    const s = deriveStats({ ...base,
      fish: [
        { species: "Guppy", hunger: 0.3, sick: 0 },
        { species: "Tetra", hunger: 0.3, sick: 1 },
      ],
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/Green Remedy/);
    expect(hint).not.toMatch(/Methylene Blue/);
    // Must NOT name Rust Remedy — it cures neither disease.
    expect(hint).not.toMatch(/Rust Remedy/);
  });

  it("cures: diseases needing different medicines name cures per disease", () => {
    // White Spot (0): Green Remedy or Methylene Blue.
    // Red Rust (5): only Rust Remedy. No single medicine cures both.
    const s = deriveStats({ ...base,
      fish: [
        { species: "Guppy", hunger: 0.3, sick: 0 },
        { species: "Molly", hunger: 0.3, sick: 5 },
      ],
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/White Spot/);
    expect(hint).toMatch(/Red Rust/);
    expect(hint).toMatch(/Rust Remedy/);
    // The hint must not imply Green Remedy treats Red Rust.
    expect(hint).toMatch(/White Spot: Green Remedy/);
    expect(hint).toMatch(/Red Rust: Rust Remedy/);
  });

  it("cures: every pair of the seven curable diseases", () => {
    // Diseases 0-6 all have at least one cure. For each pair, either
    // one medicine cures both (name it) or the hint names cures per
    // disease. The hint must never join incompatible cures with "or".
    for (let d1 = 0; d1 < 7; d1++) {
      for (let d2 = d1 + 1; d2 < 7; d2++) {
        const s = deriveStats({ ...base,
          fish: [
            { species: "FishA", hunger: 0.3, sick: d1 },
            { species: "FishB", hunger: 0.3, sick: d2 },
          ],
        });
        const hint = s.advice.join(" ");
        // Only cheap (low oxygen cost) cures may be named — a costly
        // cure next to a cheap one costs an obedient owner's fish.
        const cheap = (names: string[]) => names.filter((n) =>
          (MEDICINES.find((m) => m.name === n)?.perMl.o2 ?? 0) > -1);
        const cures1 = cheap(curesFor(d1));
        const cures2 = cheap(curesFor(d2));
        const common = cures1.filter((c) => cures2.includes(c));
        if (common.length > 0) {
          // One medicine treats both: it must be named.
          for (const c of common)
            expect(hint, `pair ${d1},${d2} should name ${c}`).toMatch(
              new RegExp(c));
          // And no costly cure may be named alongside.
          for (const c of curesFor(d1).filter((c) => !common.includes(c)))
            expect(hint, `pair ${d1},${d2} must not name ${c}`).not.toMatch(
              new RegExp(c));
        } else {
          // No common cure: each disease's cures must be named
          // separately, not joined with "or".
          for (const c of cures1)
            expect(hint, `pair ${d1},${d2} should name ${c} for d${d1}`)
              .toMatch(new RegExp(c));
          for (const c of cures2)
            expect(hint, `pair ${d1},${d2} should name ${c} for d${d2}`)
              .toMatch(new RegExp(c));
        }
      }
    }
  });

  it("cures: ARDS has no known cure and says so", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 7 }],
    });
    expect(s.advice.join(" ")).toMatch(/no known cure/i);
  });

  it("an incurable fish never gets half a cure while a medicine dissolves", () => {
    const greenRemedy = { doses: [{ id: 1100, ml: 150 }] };
    // Alone: nothing to wait for, nothing to use afterwards.
    const alone = deriveStats({ ...base, aquarium: greenRemedy,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 7 }],
    }).advice.join(" ");
    expect(alone).toMatch(/Guppy has ARDS/);
    expect(alone).toMatch(/no known cure/i);
    expect(alone).not.toMatch(/use no|wait/i);

    // Beside a fish the dose does cure: that one's hint stays whole.
    const mixed = deriveStats({ ...base, aquarium: greenRemedy,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 },
             { species: "Tetra", hunger: 0.3, sick: 7 }],
    }).advice.join(" ");
    expect(mixed).toMatch(/Tetra has ARDS/);
    expect(mixed).toMatch(/Green Remedy is in the water and working/);
    expect(mixed).toMatch(/ARDS has no known cure/);
    expect(mixed).not.toMatch(/needs/);

    // Beside a fish that needs another medicine.
    const wrong = deriveStats({ ...base, aquarium: greenRemedy,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 5 },
             { species: "Tetra", hunger: 0.3, sick: 7 }],
    }).advice.join(" ");
    expect(wrong).toMatch(/then use Rust Remedy\./);
    expect(wrong).toMatch(/doesn't treat Red Rust\./);
    expect(wrong).toMatch(/ARDS has no known cure/);

    // Nothing in the water: one medicine for the curable fish.
    const dry = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 },
             { species: "Tetra", hunger: 0.3, sick: 7 }],
    }).advice.join(" ");
    expect(dry).toMatch(/treat the tank with Green Remedy/);
    expect(dry).toMatch(/ARDS has no known cure/);
  });

  it("says which illness needs which medicine while one is working", () => {
    const hint = (sick: number[], id: number): string =>
      deriveStats({ ...base, aquarium: { doses: [{ id, ml: 150 }] },
        fish: sick.map((d) => ({ species: `Fish ${d}`, hunger: 0.3, sick: d })),
      }).advice.join(" ");
    // Green Remedy works on White Spot; one medicine for both the others.
    expect(hint([0, 5, 6], 1100))
      .toMatch(/Red Rust and Red Rust B need Rust Remedy; wait/);
    // Methylene Blue works on White Spot; two medicines for the others.
    expect(hint([0, 2, 5], 1200))
      .toMatch(/Bellworm needs Green Remedy; Red Rust needs Rust Remedy; wait/);
  });

  it("name cap: more than three sick fish with the same disease shows 'and N more'", () => {
    const s = deriveStats({ ...base,
      fish: [
        { species: "Alpha", hunger: 0.3, sick: 0 },
        { species: "Beta", hunger: 0.3, sick: 0 },
        { species: "Gamma", hunger: 0.3, sick: 0 },
        { species: "Delta", hunger: 0.3, sick: 0 },
        { species: "Epsilon", hunger: 0.3, sick: 0 },
      ],
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/Alpha/);
    expect(hint).toMatch(/Beta/);
    expect(hint).toMatch(/Gamma/);
    expect(hint).toMatch(/and 2 more/);
    // Delta and Epsilon are NOT named individually.
    expect(hint).not.toMatch(/Delta/);
    expect(hint).not.toMatch(/Epsilon/);
    // No Oxford comma, no "— and": "Alpha, Beta, Gamma and 2 more".
    expect(hint).toMatch(/Alpha, Beta, Gamma and 2 more/);
    expect(hint).not.toMatch(/, and/);
    expect(hint).not.toMatch(/— and/);
  });

  it("does not report low oxygen at half saturation or without fish", () => {
    expect(deriveStats({ ...base, aquarium: { oxygenSat: 0.5 } })
      .advice.join(" ")).not.toMatch(/Oxygen/);
    expect(deriveStats({ ...base, fish: [], aquarium: { oxygenSat: 0.1 } })
      .advice.join(" ")).not.toMatch(/Oxygen/);
  });

  it("caps advice at two lines, most urgent first", () => {
    const s = deriveStats({ ...base, waterQuality: 0.2, foodSettled: 3 });
    expect(s.advice[0]).toMatch(/foul/); // most urgent first
    expect(s.advice.length).toBeLessThanOrEqual(2);
  });

  it("counts night phase", () => {
    const s = deriveStats({ ...base, light: 0.3 });
    expect(s.phase).toBe("night");
  });

  it("reads night for a real share of the demo cycle", () => {
    const sim = new Sim({ width: 100, height: 100 }, 1);
    let night = 0;
    for (let i = 0; i < DAY_TICKS; i++) {
      sim.tick();
      if (deriveStats({ ...base, light: sim.light }).phase === "night")
        night++;
    }
    expect(night / DAY_TICKS).toBeGreaterThanOrEqual(0.3);
  });

  it("names the next switch under the light timer", () => {
    const timer = { mode: "timer", on: 8, off: 22 };
    expect(deriveStats({ ...base, light: 0.45, lighting: timer }).lightLabel)
      .toBe(`Night (lights on at ${hourLabel(8)})`);
    expect(deriveStats({ ...base, light: 1, lighting: timer }).lightLabel)
      .toBe(`Day (lights off at ${hourLabel(22)})`);
    for (const lighting of [undefined, { ...timer, mode: "demo" },
                            { ...timer, mode: "always" },
                            { ...timer, on: 9, off: 9 }])
      expect(deriveStats({ ...base, light: 0.3, lighting }).lightLabel)
        .toBe("Night");
  });

  // ---- Dissolving-medicine hint (third stretch) ----

  it("dissolving curing medicine: says it is working, gives time, says wait", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 }],
      aquarium: { doses: [{ id: 1100, ml: 150 }] }, // Green Remedy, cures disease 0
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/Green Remedy/);
    expect(hint).toMatch(/working|in the water/i);
    expect(hint).toMatch(/wait/i);
    expect(hint).toMatch(/hour|min/i);
    // Must NOT say "treat the tank with" — that would invite a second dose.
    expect(hint).not.toMatch(/treat the tank with/i);
  });

  it("dissolving wrong medicine: names the right one, says wait for the wrong one to finish", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 }], // White Spot
      aquarium: { doses: [{ id: 2500, ml: 120 }] }, // Rust Remedy, cures 5,6 only
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/Rust Remedy/);
    expect(hint).toMatch(/doesn.t treat|does not treat|won.t treat/i);
    expect(hint).toMatch(/Green Remedy|Methylene Blue/);
    expect(hint).toMatch(/wait/i);
    expect(hint).not.toMatch(/treat the tank with Rust Remedy/i);
  });

  it("water treatment dissolving does not change the sick hint", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 }],
      aquarium: { doses: [{ id: 1000, ml: 50 }] }, // Chlorine Remover, kind 2
    });
    const hint = s.advice.join(" ");
    // Still says to treat — water treatments don't act on fish.
    expect(hint).toMatch(/treat/i);
  });

  it("dissolution time: 300ml at 1.2ml/min is about 4 hours", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 }],
      aquarium: { doses: [{ id: 1100, ml: 300 }] },
    });
    const hint = s.advice.join(" ");
    // 300 / 1.2 = 250 min = 4.2h → "about 4 hours"
    expect(hint).toMatch(/4\s*hour|250\s*min|4h/i);
  });

  it("dissolving medicine covering all diseases: says it covers them all", () => {
    const s = deriveStats({ ...base,
      fish: [
        { species: "Guppy", hunger: 0.3, sick: 0 }, // White Spot
        { species: "Tetra", hunger: 0.3, sick: 1 }, // Tailrot
      ],
      aquarium: { doses: [{ id: 1100, ml: 200 }] }, // Green Remedy cures 0-4
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/Green Remedy/);
    expect(hint).toMatch(/working|in the water/i);
    expect(hint).toMatch(/wait/i);
    expect(hint).not.toMatch(/treat the tank with/i);
  });

  it("no medicine dissolving: keeps the treat-with hint", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 }],
      aquarium: { doses: [] },
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/treat/i);
    expect(hint).toMatch(/Green Remedy|Methylene Blue/);
  });

  // ---- Oxygen-safety wording (fourth stretch) ----

  it("never names Methylene Blue when Green Remedy covers the disease", () => {
    // Methylene Blue at the label dose costs 13.5 mg/L of oxygen at
    // 100 L and has suffocated fish in simulated runs; naming it
    // next to Green Remedy made obedient owners dose it. Only the
    // cheap cure may appear.
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 }], // White Spot
      aquarium: { doses: [] },
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/Green Remedy/);
    expect(hint).not.toMatch(/Methylene Blue/);
  });

  it("chlorine from a normal water change stays silent; a big change says 'nothing to do', never a dose", () => {
    // A 20-25% change of 1.1 mg/L tap chlorine leaves 0.22-0.28 mg/L,
    // which gasses off within a day and measured kills no fish in any
    // 90-day run, even at 50-90% changes — the hint must stay silent
    // there. Chlorine Remover at the label dose adds 1.25 mg/L ammonia
    // and costs 2.5 mg/L oxygen per dose at 100 L, so the hint must
    // never advise it; that dose killed the twice-daily owners' fish.
    const mild = deriveStats({ ...base,
      fish: [{ hunger: 0.2, state: "drift" }],
      aquarium: { chlorine: 0.25 },
    });
    expect(mild.advice.join(" ")).not.toMatch(/[Cc]hlorine/);
    const strong = deriveStats({ ...base,
      fish: [{ hunger: 0.2, state: "drift" }],
      aquarium: { chlorine: 0.5 },
    });
    expect(strong.advice[0]).toMatch(/[Cc]hlorine/);
    expect(strong.advice[0]).toMatch(/gasses off/);
    expect(strong.advice[0]).toMatch(/nothing to do/);
    expect(strong.advice.join(" ")).not.toMatch(/Chlorine Remover/);
    // Combined with low oxygen: the oxygen advice stays, still no dose.
    const both = deriveStats({ ...base, waterQuality: 0.4,
      fish: [{ hunger: 0.6, state: "drift" }],
      aquarium: { oxygenSat: 0.2, chlorine: 0.5 },
    });
    expect(both.advice[0]).toMatch(/oxygen/i);
    expect(both.advice[0]).toMatch(/gasses off/);
    expect(both.advice.join(" ")).not.toMatch(/Chlorine Remover/);
  });

  it("every medicine a hint names exists in the medicine cabinet", () => {
    // Fails if a hint names a remedy the program does not have.
    const names = MEDICINES.map((m) => m.name);
    const named = /([A-Z][a-z]+(?: [A-Z][a-z]+)*) (Remedy|Blue|Remover|Conditioner|Minus|Up|Down)\b/g;
    const states: StatsInput[] = [];
    for (let d = 0; d <= 7; d++)
      for (const dose of [null, ...MEDICINES.map((m) => m.id)])
        states.push({ ...base,
          fish: [{ species: "Guppy", hunger: 0.3, sick: d },
                 { species: "Tetra", hunger: 0.3, sick: (d + 3) % 8 }],
          aquarium: { doses: dose === null ? [] : [{ id: dose, ml: 120 }],
                      chlorine: 0.5, oxygenSat: 0.2, ammonia: 2 } });
    for (const st of states) {
      const hint = deriveStats(st).advice.join(" ");
      for (const m of hint.matchAll(named))
        expect(names, `hint names unknown medicine "${m[0]}"`)
          .toContain(`${m[1]} ${m[2]}`);
    }
  });

  it("wrong-medicine case: 'Wait about X hours, then use Green Remedy'", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 }], // White Spot
      aquarium: { doses: [{ id: 2500, ml: 120 }] }, // Rust Remedy
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/Rust Remedy/);
    expect(hint).toMatch(/doesn't treat/i);
    expect(hint).toMatch(/Wait.*then use/i);
    expect(hint).toMatch(/Green Remedy/);
  });

  it("Rust Remedy alone (Red Rust) carries no oxygen warning", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 5 }], // Red Rust
      aquarium: { doses: [] },
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/Rust Remedy/);
    expect(hint).not.toMatch(/uses up oxygen/i);
  });

  // ---- Re-dosing advice and computed O2 cost (sixth stretch) ----

  it("White Spot needs a second dose: the hint says so", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 }], // White Spot
      aquarium: { doses: [] },
    });
    const hint = s.advice.join(" ");
    // Measured over 20 seeds: White Spot needs 2 doses of
    // Green Remedy, 2-3 of Methylene Blue. One dose is not enough.
    expect(hint).toMatch(/one dose isn't enough|second dose|next dose|again|another dose/i);
  });

  it("Red Rust needs a second dose: the hint says so", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 5 }], // Red Rust
      aquarium: { doses: [] },
    });
    const hint = s.advice.join(" ");
    // Measured: Red Rust needs 2-3 doses of Rust Remedy.
    expect(hint).toMatch(/one dose isn't enough|second dose|next dose|again|another dose/i);
  });

  it("Bellworm is cured in one dose: no re-dosing advice", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 2 }], // Bellworm
      aquarium: { doses: [] },
    });
    const hint = s.advice.join(" ");
    expect(hint).not.toMatch(/one dose isn't enough|second dose|next dose|another dose/i);
  });

  it("when a dose is dissolving, says to give the next when it has dissolved", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 }], // White Spot
      aquarium: { doses: [{ id: 1100, ml: 150 }] }, // Green Remedy dissolving
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/wait/i);
    // For a multi-dose disease, the hint should say to re-dose after.
    expect(hint).toMatch(/next|again|another|second/i);
  });

  it("O2 cost is computed from medicine perMl data, not a hand-written list", () => {
    // Green Remedy perMl.o2 = -0.05, Methylene Blue = -4.5, Rust Remedy = none.
    // curesFor must order by the perMl data itself, not a literal list:
    const byCost = [...MEDICINES]
      .filter((m) => m.kind === 1 && (m.cures >> 0 & 1))
      .sort((a, b) => Math.abs(a.perMl.o2 ?? 0) - Math.abs(b.perMl.o2 ?? 0))
      .map((m) => m.name);
    expect(curesFor(0)).toEqual(byCost);
    expect(curesFor(0)[0]).toBe("Green Remedy"); // 0.05 < 4.5, from data
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3, sick: 0 }], // White Spot
      aquarium: { doses: [] },
    });
    const hint = s.advice.join(" ");
    // Green Remedy (0.05) is safe, Methylene Blue (4.5) costs oxygen.
    // #595's safe-only rule: the costly cure is not named when a safe
    // one exists (curesFor still orders by the computed O2 cost).
    expect(hint).toMatch(/Green Remedy/);
    expect(hint).not.toMatch(/Methylene Blue/);
  });
});

describe("labels", () => {
  it("uptime", () => {
    expect(uptime(0)).toBe("0m");
    expect(uptime(59)).toBe("59m");
    expect(uptime(90)).toBe("1h 30m");
    // Past a day the hour count rolls over instead of running long.
    expect(uptime(1440)).toBe("1d 0h");
    expect(uptime(2943)).toBe("2d 1h");
  });
  it("hungerLabel", () => {
    expect(hungerLabel(0.1)).toBe("full");
    expect(hungerLabel(0.5)).toBe("peckish");
    expect(hungerLabel(0.8)).toBe("hungry");
    expect(hungerLabel(0.9)).toBe("starving");
    // "peckish" starts where the sim's fish start looking for food.
    expect(hungerLabel(HUNGER_SEEK - 0.01)).toBe("full");
    expect(hungerLabel(HUNGER_SEEK)).toBe("peckish");
    // Pin the starving edge the same way.
    expect(hungerLabel(HUNGER_STARVING - 0.01)).toBe("hungry");
    expect(hungerLabel(HUNGER_STARVING)).toBe("starving");
  });
  it("trend", () => {
    expect(trend(null, 0.5)).toBe("→");
    expect(trend(0.5, 0.51)).toBe("→"); // dead zone
    expect(trend(0.5, 0.6)).toBe("↑");
    expect(trend(0.5, 0.4)).toBe("↓");
    expect(trend(0.5, NaN)).toBe("→"); // malformed sample reads steady
  });

  it("treats NaN waterQuality as missing", () => {
    const s = deriveStats({ ...base, waterQuality: NaN });
    expect(s.waterPct).toBe(100);
    expect(s.advice.join()).not.toMatch(/foul|rotting/);
  });

  it("treats NaN light as day", () => {
    expect(deriveStats({ ...base, light: NaN }).phase).toBe("day");
  });

  it("treats NaN counters as zero", () => {
    const s = deriveStats({ ...base, foodSettled: NaN, tickCount: NaN });
    expect(s.foodSettled).toBe(0);
    expect(s.uptimeMin).toBe(0);
    expect(s.milestone).toBeNull();
    // A NaN must not silently suppress the rotting-food hint — zero
    // genuinely means none settled, so this just mustn't read "NaN".
  });

  it("carries the tank-age milestone", () => {
    // 90 min in the base fixture: past the first hour.
    expect(deriveStats(base).milestone).toMatch(/First hour/);
  });

  it("old fish with low health: hint explains age without ruling out problems", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", name: "Bubbles", hunger: 0.3,
               health: 20, age: 900, lifeSpan: 1000 }],
    });
    const hint = s.advice.join(" ");
    expect(hint).toMatch(/old/i);
    expect(hint).not.toMatch(/nothing is wrong/i);
    expect(s.old).toHaveLength(1);
    expect(s.old[0]?.name).toMatch(/Bubbles|Guppy/);
  });

  it("young fish with low health: no old-age hint", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3,
               health: 20, age: 500, lifeSpan: 1000 }],
    });
    const hint = s.advice.join(" ");
    expect(hint).not.toMatch(/old age|is old/i);
    expect(s.old).toHaveLength(0);
  });

  it("old fish with good health: no old-age hint", () => {
    const s = deriveStats({ ...base,
      fish: [{ species: "Guppy", hunger: 0.3,
               health: 80, age: 900, lifeSpan: 1000 }],
    });
    const hint = s.advice.join(" ");
    expect(hint).not.toMatch(/old age|is old/i);
    expect(s.old).toHaveLength(0);
  });
});

describe("milestone", () => {
  it("stays quiet before the first hour", () => {
    expect(milestone(0)).toBeNull();
    expect(milestone(59)).toBeNull();
  });

  it("names the highest anniversary reached", () => {
    expect(milestone(60)).toMatch(/First hour/);
    expect(milestone(24 * 60)).toMatch(/full day/);
    expect(milestone(7 * 24 * 60)).toMatch(/week/);
    expect(milestone(30 * 24 * 60)).toMatch(/month/);
    // A veteran tank keeps its senior title, not the junior ones —
    // and "or more": a year-old tank isn't exactly one month old.
    expect(milestone(365 * 24 * 60)).toMatch(/month or more/);
  });
});

describe("sparkline", () => {
  it("keeps a full-scale line off the frame's top edge", () => {
    // Row 0 sits under the 1 px border: 100% water vanished into it.
    expect(sparkRow(1)).toBe(1);
    expect(sparkRow(0)).toBe(SPARK_H - 2);
    expect(sparkRow(7)).toBe(1); // clamped
  });

  it("lays samples out by time, not by push", () => {
    const now = 100_000;
    // Two pushes in one slot (another window said hello) draw one
    // column, the later one; a column holds until the next sample.
    const cols = sparkColumns([
      { t: now - 10_500, v: 0.2 }, { t: now - 10_100, v: 0.4 },
      { t: now, v: 0.5 },
    ], now);
    expect(cols).toHaveLength(SPARK_W);
    const first = SPARK_W - 1 - Math.floor(10_000 / SPARK_SLOT_MS);
    expect(cols[first - 1]).toBeUndefined(); // before the first sample
    expect(cols[first]).toBe(0.4);
    expect(cols[first + 1]).toBe(0.4);
    expect(cols[SPARK_W - 1]).toBe(0.5);
  });

  it("shows a missing sample as a gap", () => {
    const now = 100_000;
    const cols = sparkColumns([
      { t: now - 2 * SPARK_SLOT_MS, v: 0.5 },
      { t: now - SPARK_SLOT_MS, v: null }, { t: now, v: 0.5 },
    ], now);
    expect(cols[SPARK_W - 2]).toBeNull();
  });
});

describe("care from the life model", () => {
  const water = { litres: 100, temp: 26, pH: 7, gH: 4, o2: 8, oxygenSat: 1,
                  co2: 15, nitrate: 0, ammonia: 0, chlorine: 0,
                  filterDirt: 10, speed: 1, days: 3 };

  it("reads the water, checking every number", () => {
    const w = deriveWater({ ...water, pH: NaN, organics: 1.234,
                            doses: [{ id: 1100, ml: 30.4 }, { id: 1 }] })!;
    expect(w.pH).toBe(7);
    expect(w.organics).toBe(1.234);
    expect(deriveWater({ ...water, organics: NaN })!.organics).toBe(0);
    expect(w.doses).toEqual([{ name: "Green Remedy", ml: 30, kind: 1,
      cures: 0b11111, minutesLeft: 25 }]);
    expect(deriveWater(undefined)).toBeNull();
  });

  it("puts the dead first, then the sick with their cure", () => {
    const s = deriveStats({ ...base, aquarium: water, fish: [
      { species: "Guppy", hunger: 0.2, state: "drift", sick: 3 },
      { species: "Angel", hunger: 0, state: "dead", dead: 12 },
    ] });
    expect(s.fishCount).toBe(1);
    expect(s.dead).toBe(1);
    expect(s.advice[0]).toMatch(/dead fish/);
    expect(s.advice[1]).toBe(
      "Guppy has Chilodonella — treat the tank with Green Remedy.");
  });

  it("warns about chlorine, ammonia, nitrate and a clogged filter", () => {
    const hint = (a: object): string =>
      deriveStats({ ...base, aquarium: { ...water, ...a } }).advice[0]!;
    expect(hint({ chlorine: 1.1 })).toMatch(/Chlorine/);
    // Ammonia fires at the edge of the ideal range.
    expect(hint({ ammonia: 2 })).toMatch(/Ammonia/);
    expect(hint({ nitrate: 30 })).toMatch(/Nitrate/);
    expect(hint({ filterDirt: 90 })).toMatch(/clogging/);
  });

  it("ammonia warns at its ideal edge, nitrate at 37.5% past it", () => {
    const hint = (a: object): string =>
      deriveStats({ ...base, aquarium: { ...water, ...a } }).advice.join(" ");
    // Ammonia: idealMax=2.
    expect(hint({ ammonia: 1.9 })).not.toMatch(/Ammonia/);
    expect(hint({ ammonia: 2 })).toMatch(/Ammonia/);
    // Nitrate: idealMax=8, liveMax=40; 37.5% of the way is 20.
    expect(hint({ nitrate: 19.9 })).not.toMatch(/Nitrate/);
    expect(hint({ nitrate: 20 })).toMatch(/Nitrate/);
    // No hint at nitrate's ideal edge.
    expect(hint({ nitrate: 8 })).not.toMatch(/Nitrate/);
  });

  it("follows the most sensitive fish, hardy tanks included", () => {
    const care = (ammonia: number, nitrate: [number, number]) => ({
      ...DEFAULT_CARE, tolerance: { ...DEFAULT_CARE.tolerance,
        ammonia: { ...DEFAULT_CARE.tolerance.ammonia, idealMax: ammonia },
        nitrate: { ...DEFAULT_CARE.tolerance.nitrate, idealMax: nitrate[0],
                   liveMax: nitrate[1] } } });
    const catfish = care(7, [400, 700]); // the Leopard Catfish's own limits
    const hint = (cares: SpeciesCare[], a: object): string =>
      deriveStats({ ...base, aquarium: { ...water, ...a,
        ...tightestLimits(cares) } }).advice.join(" ");
    // A tank of hardy fish hears nothing inside their ideal range.
    expect(hint([catfish], { ammonia: 6.9 })).not.toMatch(/Ammonia/);
    expect(hint([catfish], { ammonia: 7 })).toMatch(/Ammonia/);
    expect(hint([catfish], { nitrate: 512 })).not.toMatch(/Nitrate/);
    expect(hint([catfish], { nitrate: 513 })).toMatch(/Nitrate/);
    // One ordinary fish among them sets the limit.
    expect(hint([catfish, DEFAULT_CARE], { ammonia: 2 })).toMatch(/Ammonia/);
    expect(hint([catfish, DEFAULT_CARE], { nitrate: 20 })).toMatch(/Nitrate/);
    // Without a living fish the default fish's limits stand.
    expect(hint([], { ammonia: 1.9 })).not.toMatch(/Ammonia/);
    expect(hint([], { ammonia: 2 })).toMatch(/Ammonia/);
  });

  it("knows which medicines cure what", () => {
    expect(curesFor(0)).toEqual(["Green Remedy", "Methylene Blue"]);
    expect(curesFor(5)).toEqual(["Rust Remedy"]);
    expect(curesFor(7)).toEqual([]);
  });
});

describe("summaryText", () => {
  it("compresses the window rows into a few plain-text lines", () => {
    const text = summaryText(deriveStats({
      ...base, food: 3, foodSettled: 1, waterQuality: 0.5,
    }));
    const lines = text.split("\n");
    expect(lines[0]).toBe(
      "Tank Stats — 2 fish, 1 seeking food; water 50%; " +
      "avg hunger 40%; up 1h 30m");
    expect(lines[1]).toBe("Hungriest: Angel — peckish");
    expect(lines[2]).toBe("Food: 3 pellets, 1 rotting · Light: Day");
    expect(lines[3]).toMatch(/^Care: /);
  });

  it("includes sick and dead counts in the fish line", () => {
    const text = summaryText(deriveStats({
      ...base,
      fish: [
        { species: "Guppy", hunger: 0.2, state: "drift" },
        { species: "Angel", hunger: 0.6, state: "seek", sick: 0 },
        { species: "Tetra", hunger: 0.3, state: "dead", dead: 1 },
      ],
    }));
    // fishCount is living fish; sick and dead are called out separately,
    // matching the Stats window's own Fish row.
    expect(text.split("\n")[0]).toContain("2 fish, 1 sick, 1 dead");
  });

  it("omits sick and dead when there are none", () => {
    const text = summaryText(deriveStats({
      ...base,
      fish: [{ species: "Guppy", hunger: 0.2, state: "drift" }],
    }));
    const line = text.split("\n")[0]!;
    expect(line).toContain("1 fish;");
    expect(line).not.toContain("sick");
    expect(line).not.toContain("dead");
  });

  it("handles an empty tank", () => {
    const text = summaryText(deriveStats({ fish: [], tickCount: 0 }));
    expect(text.split("\n")[0]).toContain("0 fish");
    expect(text).toContain("no hunger data");
    expect(text).toContain("Hungriest: —");
  });

  it("leaves Hungriest blank when nobody is even peckish", () => {
    // "Hungriest: Guppy — full" reads like an alarm on a fed tank.
    const text = summaryText(deriveStats({
      ...base,
      fish: [{ species: "Guppy", hunger: 0.2, state: "drift" }],
    }));
    expect(text).toContain("Hungriest: —");
  });

  it("labels the starving band on the Hungriest line", () => {
    const text = summaryText(deriveStats({
      ...base,
      fish: [{ species: "Betta", hunger: 0.9, state: "seek" }],
    }));
    expect(text).toContain("Hungriest: Betta — starving");
  });

  it("pins the Hungriest seek edge against hungerLabel", () => {
    // At exactly HUNGER_SEEK both comparisons must agree: the row
    // appears and reads "peckish", not blank and not "full".
    const text = summaryText(deriveStats({
      ...base,
      fish: [{ species: "Guppy", hunger: HUNGER_SEEK, state: "seek" }],
    }));
    expect(text).toContain("Hungriest: Guppy — peckish");
    const under = summaryText(deriveStats({
      ...base,
      fish: [{ species: "Guppy", hunger: HUNGER_SEEK - 0.01, state: "drift" }],
    }));
    expect(under).toContain("Hungriest: —");
  });
});

describe("tabIndex", () => {
  const ids = ["stab-general", "stab-water", "stab-keeping"];
  it("reopens on the saved tab", () => {
    expect(tabIndex(ids, "stab-keeping")).toBe(2);
    expect(tabIndex(ids, "stab-general")).toBe(0);
  });
  it("falls back to the first tab", () => {
    expect(tabIndex(ids, null)).toBe(0);
    expect(tabIndex(ids, "stab-removed")).toBe(0);
    expect(tabIndex(ids, "")).toBe(0);
  });
});

describe("out-of-band care hint", () => {
  it("names the fish and the reading when water leaves its ideal band", () => {
    const s = deriveStats({ ...base, fish: [
      { species: "Discus", name: "Dizzy", hunger: 0.2, state: "drift",
        outside: { key: "temp", value: 20, pct: 66.7, low: true } },
      { species: "Guppy", hunger: 0.3, state: "drift" },
    ] });
    expect(s.outOfBand).toEqual(
      { name: "Dizzy", key: "temp", value: 20, pct: 66.7, low: true });
    expect(s.advice.join(" ")).toMatch(/The water is too cold for Dizzy \(20\.0 °C\)/);
  });

  it("gives the affected fish's own heater range in a mixed tank", () => {
    const fish = [
      { species: "Guppy", outside: { key: "temp", value: 25, pct: 25,
        low: false, idealMin: 20, idealMax: 24 } },
      { species: "Discus", name: "Dizzy", outside: { key: "temp", value: 25,
        pct: 50, low: true, idealMin: 26.5, idealMax: 30 } },
    ];
    expect(deriveStats({ ...base, fish }).advice[0]).toContain(
      "too cold for Dizzy (25.0 °C, ideal 26.5–30 °C). Raise the heater");
    expect(deriveStats({ ...base, fish: fish.slice(0, 1) }).advice[0]).toContain(
      "too warm for Guppy (25.0 °C, ideal 20–24 °C). Lower the heater");
  });

  it("keeps the warning without an invalid temperature range", () => {
    for (const idealMin of [NaN, "22", 29, undefined]) {
      const s = deriveStats({ ...base, fish: [
        { species: "Guppy", outside: { key: "temp", value: 30, pct: 50,
          low: false, idealMin, idealMax: 28 } },
      ] });
      expect(s.advice[0]).toContain("too warm for Guppy (30.0 °C). Lower the heater");
    }
  });

  it("marks readings past the survivable edge as lethal", () => {
    const s = deriveStats({ ...base, fish: [
      { species: "Discus", hunger: 0.2, state: "drift",
        outside: { key: "temp", value: 18, pct: 133.3, low: true } },
    ] });
    expect(s.advice.join(" ")).toMatch(/too cold for Discus \(18\.0 °C\) — past what it can survive/);
  });

  it("ignores readings only a little outside the band, and garbage fields", () => {
    const s = deriveStats({ ...base, fish: [
      { species: "Guppy", hunger: 0.2, state: "drift",
        outside: { key: "temp", value: 21.9, pct: 3, low: true } },
    ] });
    // The reading is carried, but too small to hint at.
    expect(s.outOfBand?.pct).toBe(3);
    expect(s.advice.join(" ")).not.toMatch(/too cold/);
    const g = deriveStats({ ...base, fish: [
      { species: "Guppy", hunger: 0.2, state: "drift",
        outside: { key: "nonsense", value: 1, pct: 90, low: true } },
      { species: "Angel", hunger: 0.3, state: "drift",
        outside: { key: "pH", value: NaN, pct: 90, low: false } },
      { species: "Molly", hunger: 0.3, state: "drift", outside: "junk" },
    ] });
    expect(g.outOfBand).toBeNull();
    expect(g.advice.join(" ")).not.toMatch(/water is too/);
  });

  it("works with payloads that carry no outside field (old tank) and skips the dead", () => {
    const s = deriveStats(base); // no outside anywhere
    expect(s.outOfBand).toBeNull();
    const d = deriveStats({ ...base, fish: [
      { species: "Guppy", hunger: 0.2, state: "dead", dead: 9,
        outside: { key: "temp", value: 18, pct: 133, low: true } },
    ] });
    expect(d.outOfBand).toBeNull();
  });

  it("picks the worst reading across fish and counts toward the two-hint cap", () => {
    const s = deriveStats({ ...base, waterQuality: 0.2, foodSettled: 3, fish: [
      { species: "Guppy", hunger: 0.2, state: "drift",
        outside: { key: "temp", value: 20, pct: 66.7, low: true } },
      { species: "Angel", hunger: 0.3, state: "drift",
        outside: { key: "CO2", value: 68, pct: 60, low: false } },
    ] });
    expect(s.outOfBand?.key).toBe("temp");
    expect(s.advice).toHaveLength(2);
    // #537's urgency order: foul water (3) outranks the out-of-band
    // reading (7); both are water problems and fill the two slots.
    expect(s.advice[0]).toMatch(/foul/);
    expect(s.advice[1]).toMatch(/too cold/);
  });
});

describe("out-of-band hint actions", () => {
  it("names only medicines and controls that really exist", () => {
    for (const [key, pair] of Object.entries(OUTSIDE_ACTIONS)) {
      for (const side of [0, 1] as const) {
        const a = pair[side]!;
        for (const m of a.meds ?? [])
          expect(MEDICINES.some((x) => x.name === m), `${key} med ${m}`)
            .toBe(true);
        for (const c of a.controls ?? [])
          expect(typeof (Aquarium.prototype as unknown as
            Record<string, unknown>)[c], `${key} control ${c}`)
            .toBe("function");
      }
    }
  });

  it("says what to do: cold water points at the heater, high pH at pH Down", () => {
    const cold = deriveStats({ ...base, fish: [
      { species: "Discus", hunger: 0.2, state: "drift",
        outside: { key: "temp", value: 20, pct: 66.7, low: true } },
    ] });
    expect(cold.advice[0]).toMatch(
      /too cold for Discus \(20\.0 °C\)\. Raise the heater/);
    const alk = deriveStats({ ...base, fish: [
      { species: "Discus", hunger: 0.2, state: "drift",
        outside: { key: "pH", value: 8.4, pct: 90, low: false } },
    ] });
    expect(alk.advice[0]).toMatch(/too alkaline.*Add pH Down/);
    const hard = deriveStats({ ...base, fish: [
      { species: "Discus", hunger: 0.2, state: "drift",
        outside: { key: "gH", value: 19, pct: 80, low: false } },
    ] });
    expect(hard.advice[0]).toMatch(/too hard.*Hardness Minus/);
  });

  it("says so where no control helps (low CO2) instead of inventing one", () => {
    const s = deriveStats({ ...base, fish: [
      { species: "Discus", hunger: 0.2, state: "drift",
        outside: { key: "CO2", value: 0, pct: 50, low: true } },
    ] });
    expect(s.advice[0]).toMatch(/No medicine changes CO2/);
  });
});
