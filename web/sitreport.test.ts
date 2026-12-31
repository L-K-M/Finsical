import { describe, expect, it } from "vitest";
import { SIT_MIN_AWAY_MS, sitDue, sitFitsScreen, sitReportLines }
  from "./sitreport.js";
import type { SitFacts, SitWater } from "./sitreport.js";

// Deterministic wordings: rand()=0 picks the first variant of every
// table, rand()=0.999 the last.
const first = () => 0;
const last = () => 0.999;

const wellWater: SitWater = {
  chlorine: 0, ammonia: 0.2, nitrate: 5, filterDirt: 10,
  oxygenDeficit: 0.1, temp: 26.5, heaterTarget: 26.5,
};

function facts(over: Partial<SitFacts> = {}): SitFacts {
  return {
    awayMs: 3 * 86400000,
    paused: false,
    events: [],
    agedMinutes: 3 * 1440,
    hadRoster: true,
    feederOn: false,
    begging: 0,
    liveCount: 4,
    water: { ...wellWater },
    ...over,
  };
}

describe("sitDue", () => {
  it("stays away after short absences", () => {
    expect(sitDue(SIT_MIN_AWAY_MS - 1, true)).toBe(false);
    expect(sitDue(SIT_MIN_AWAY_MS, true)).toBe(false); // "more than a day"
    expect(sitDue(SIT_MIN_AWAY_MS + 1, true)).toBe(true);
    expect(sitDue(3 * 86400000, true)).toBe(true);
  });

  it("never shows for an empty tank or a broken clock", () => {
    expect(sitDue(3 * 86400000, false)).toBe(false);
    expect(sitDue(NaN, true)).toBe(false);
    expect(sitDue(-5, true)).toBe(false);
  });
});

describe("sitFitsScreen", () => {
  it("holds the report on the 1000x760 window's screen", () => {
    expect(sitFitsScreen(421, 263)).toBe(true);
    expect(sitFitsScreen(400, 240)).toBe(true); // the boundary
  });

  it("sends it to the viewport on the phone and the small window", () => {
    expect(sitFitsScreen(286, 179)).toBe(false); // 390x844
    expect(sitFitsScreen(176, 110)).toBe(false); // 340x330
    expect(sitFitsScreen(399, 240)).toBe(false);
    expect(sitFitsScreen(400, 239)).toBe(false);
  });
});

describe("a quiet absence", () => {
  it("greets, ages, reports the feeder and the water — four short lines", () => {
    const lines = sitReportLines(facts(), first);
    expect(lines).toEqual([
      "While you were away — 3 days — I looked in on the tank.",
      "Everyone who was here grew 3 days older.",
      "No feeder was set, but everyone is content all the same.",
      "The water is in good shape.",
    ]);
  });

  it("reads a 25-hour absence as 'a day'", () => {
    const lines = sitReportLines(facts({ awayMs: 25 * 3600000,
      agedMinutes: 25 * 60 }), first);
    expect(lines[0]).toBe("While you were away — a day — I looked in on the tank.");
    expect(lines[1]).toBe("Everyone who was here grew a day older.");
  });

  it("picks other wordings by the seed", () => {
    const a = sitReportLines(facts(), first);
    const b = sitReportLines(facts(), last);
    expect(b[0]).toBe("I've been minding the tank for 3 days.");
    expect(b[1]).toBe("All the old fish grew 3 days older.");
    expect(b).not.toEqual(a);
  });

  it("keeps every line short enough for a small window", () => {
    for (const rand of [first, last, () => 0.5]) {
      for (const line of sitReportLines(facts({
        events: [
          { kind: "died", name: "Bubbles", detail: "Starvation" },
          { kind: "sick", name: "Finny", detail: "White Spot" },
          { kind: "born", name: "A fry", detail: "Guppy" },
        ],
        begging: 4, feederOn: true,
        water: { ...wellWater, chlorine: 1 },
      }), rand)) {
        expect(line.length).toBeLessThanOrEqual(80);
      }
    }
  });
});

describe("event lines", () => {
  it("tells deaths with their recorded cause, first", () => {
    const lines = sitReportLines(facts({ events: [
      { kind: "born", name: "A fry", detail: "Guppy" },
      { kind: "died", name: "Bubbles", detail: "Starvation" },
    ] }), first);
    expect(lines[1]).toBe("Bubbles died — starvation.");
    expect(lines[2]).toBe("A fry was born — Guppy.");
  });

  it("names the disease for sickness and recovery, a proper name", () => {
    const lines = sitReportLines(facts({ events: [
      { kind: "sick", name: "Finny", detail: "White Spot" },
      { kind: "recovered", name: "Finny", detail: "White Spot" },
    ] }), first);
    expect(lines).toContain("Finny fell ill with White Spot.");
    expect(lines).toContain("Finny pulled through White Spot.");
  });

  it("lower-cases a recorded cause mid-sentence, keeping its tokens", () => {
    const lines = sitReportLines(facts({ events: [
      { kind: "died", name: "Bubbles", detail: "Old age" },
    ] }), last);
    expect(lines[1]).toBe("Bubbles didn't make it — old age.");
    const co2 = sitReportLines(facts({ events: [
      { kind: "died", name: "Bubbles", detail: "Bad CO2 level" },
    ] }), first);
    expect(co2[1]).toBe("Bubbles died — bad CO2 level.");
  });

  it("reads the anonymous fallback naturally mid-sentence", () => {
    // rand 0.5 picks the second of three wordings: "We lost …".
    const lines = sitReportLines(facts({ events: [
      { kind: "died", name: "A fish", detail: "Starvation" },
    ] }), () => 0.5);
    expect(lines[1]).toBe("We lost a fish — starvation.");
  });

  it("caps a busy absence with a more-line", () => {
    const lines = sitReportLines(facts({ events: [
      { kind: "died", name: "A", detail: "Old age" },
      { kind: "died", name: "B", detail: "Old age" },
      { kind: "sick", name: "C", detail: "Tailrot" },
      { kind: "born", name: "D", detail: "Guppy" },
    ] }), first);
    expect(lines).toContain("…and 2 more.");
    expect(lines.length).toBeLessThanOrEqual(7);
  });
});

describe("the feeder lines", () => {
  it("says plainly that the feeder cannot run in a closed tank", () => {
    const on = sitReportLines(facts({ feederOn: true, begging: 3 }), first);
    expect(on).toContain(
      "The feeder never ran — the tank was closed — and they're begging now.");
    const off = sitReportLines(facts({ feederOn: false, begging: 3 }), first);
    expect(off).toContain("No feeder was set, and they're begging now.");
  });

  it("skips the feeder line when no fish are left", () => {
    const lines = sitReportLines(facts({ liveCount: 0, begging: 0,
      events: [{ kind: "died", name: "Bubbles", detail: "Starvation" }] }),
      first);
    expect(lines.some((l) => /feeder|food/i.test(l))).toBe(false);
  });
});

describe("the water line", () => {
  const withWater = (w: Partial<SitWater>) =>
    sitReportLines(facts({ water: { ...wellWater, ...w } }), first);

  it("puts chlorine ahead of everything", () => {
    expect(withWater({ chlorine: 1, ammonia: 5 })).toContain(
      "There's chlorine in the water — it wants treating.");
  });
  it("then ammonia, nitrate, the filter, oxygen, temperature", () => {
    expect(withWater({ ammonia: 5 })).toContain(
      "Ammonia is building up — the water wants a change.");
    expect(withWater({ nitrate: 30 })).toContain(
      "Nitrate is high — a water change would do them good.");
    expect(withWater({ filterDirt: 90 })).toContain(
      "The filter is clogging — it wants a clean.");
    expect(withWater({ oxygenDeficit: 0.8 })).toContain(
      "The oxygen is low — the water could use more air.");
    expect(withWater({ temp: 20, heaterTarget: 26.5 })).toContain(
      "The water is still catching up to the heater's setting.");
  });
  it("says the water is fine when nothing needs doing", () => {
    expect(withWater({})).toContain("The water is in good shape.");
  });
  it("skips the line when there are no readings", () => {
    const lines = sitReportLines(facts({ water: null }), first);
    expect(lines.some((l) => /water/i.test(l))).toBe(false);
  });
});

describe("a paused tank", () => {
  it("says time stood still and skips the catch-up lines", () => {
    const lines = sitReportLines(facts({ paused: true }), first);
    expect(lines[0]).toBe(
      "The tank was paused, so time stood still while you were away.");
    expect(lines.some((l) => /grew|older/.test(l))).toBe(false);
    expect(lines.some((l) => /feeder|food/i.test(l))).toBe(false);
  });
});

describe("what the catch-up did not record", () => {
  it("skips the aging line when the save predates the aquarium model", () => {
    const lines = sitReportLines(facts({ agedMinutes: null }), first);
    expect(lines.some((l) => /older/.test(l))).toBe(false);
  });
  it("skips it when less than a day of tank time passed", () => {
    const lines = sitReportLines(facts({ agedMinutes: 600 }), first);
    expect(lines.some((l) => /older/.test(l))).toBe(false);
  });
  it("skips it when no fish from the save are left", () => {
    const lines = sitReportLines(facts({ liveCount: 0, hadRoster: true,
      events: [{ kind: "died", name: "Bubbles", detail: "Old age" }] }),
      first);
    expect(lines.some((l) => /older/.test(l))).toBe(false);
  });
});

describe("after a death, nothing cheerful follows", () => {
  const death = { kind: "died" as const, name: "Bubbles", detail: "Old age" };

  it("skips the aging line", () => {
    const lines = sitReportLines(facts({ events: [death] }), first);
    expect(lines.some((l) => /grew|older/.test(l))).toBe(false);
  });

  it("skips the content feeder line", () => {
    const lines = sitReportLines(facts({
      events: [death], begging: 0, feederOn: false,
    }), first);
    expect(lines.some((l) => /content|seems to mind/i.test(l))).toBe(false);
  });

  it("keeps the begging feeder line (a need, not cheerful)", () => {
    const lines = sitReportLines(facts({
      events: [death], begging: 3, feederOn: false,
    }), first);
    expect(lines.some((l) => /begging|hungry/i.test(l))).toBe(true);
  });

  it("skips the 'water is fine' line", () => {
    const lines = sitReportLines(facts({ events: [death] }), first);
    expect(lines.some((l) => /good shape|just fine/i.test(l))).toBe(false);
  });

  it("keeps water problem lines (a need, not cheerful)", () => {
    const lines = sitReportLines(facts({
      events: [death],
      water: { ...wellWater, chlorine: 1 },
    }), first);
    expect(lines.some((l) => /chlorine/i.test(l))).toBe(true);
  });
});

describe("long absences read naturally", () => {
  it("365 days reads 'a year', not '365 days'", () => {
    const lines = sitReportLines(facts({
      awayMs: 365 * 86400000, agedMinutes: 365 * 1440,
    }), first);
    expect(lines[0]).toContain("a year");
    expect(lines[0]).not.toContain("365");
  });

  it("60 days reads '2 months'", () => {
    const lines = sitReportLines(facts({
      awayMs: 60 * 86400000, agedMinutes: 60 * 1440,
    }), first);
    expect(lines[0]).toContain("2 months");
  });

  it("2 years reads '2 years'", () => {
    const lines = sitReportLines(facts({
      awayMs: 730 * 86400000, agedMinutes: 730 * 1440,
    }), first);
    expect(lines[0]).toContain("2 years");
  });
});
