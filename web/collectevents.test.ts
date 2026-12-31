import { describe, expect, it } from "vitest";
import { SIT_MIN_AWAY_MS, sitDue } from "./sitreport.js";

// main.ts wires the DOM at import time, so it cannot be loaded under
// vitest; the event collection is pinned by source (the
// announce.test.ts pattern).
const src = import.meta.glob<string>("./main.ts", {
  query: "?raw", import: "default", eager: true,
})["./main.ts"]!;

// The source of collectEvents only, from its definition to the feeder
// block that closes it.
const at = src.search(/function collectEvents\(\)/);
const collect = src.slice(at, src.indexOf("feederDrop()", at));

describe("collectEvents and the diary", () => {
  it("writes the diary line before the sit-report branch skips the event", () => {
    // Frame 0 after an absence of more than a day (sitDue: awayMs >
    // SIT_MIN_AWAY_MS) diverts every event to the sit report with
    // `continue`. The diary line must stand before that branch, or a
    // death in the catch-up gets no diary entry (#558 x #608/#575).
    const diary = collect.indexOf("recordMilestone(text, e.fish)");
    const branch = collect.indexOf("if (sitFrame === 0)");
    expect(diary, "recordMilestone in collectEvents").toBeGreaterThanOrEqual(0);
    expect(branch, "the sit-report branch").toBeGreaterThanOrEqual(0);
    expect(diary).toBeLessThan(branch);
    // The branch still diverts the notice: sitEvents is filled inside
    // it, after the diary line.
    const sit = collect.indexOf("sitEvents.push(");
    expect(sit).toBeGreaterThan(branch);
    expect(collect.indexOf("pendingNotices.push(text)")).toBeGreaterThan(branch);
  });

  it("a report is only due after an absence of more than a day", () => {
    // The frame-0 branch above is only reachable when sitDue fired at
    // boot, which needs a roster and awayMs > SIT_MIN_AWAY_MS.
    expect(SIT_MIN_AWAY_MS).toBe(24 * 60 * 60 * 1000);
    expect(sitDue(SIT_MIN_AWAY_MS, true)).toBe(false);
    expect(sitDue(SIT_MIN_AWAY_MS + 1, true)).toBe(true);
    expect(sitDue(3 * 86400000, true)).toBe(true); // three days
  });
});
