import { describe, expect, it } from "vitest";
import { conditionLabel, eventText, noticeText } from "./lifecopy.js";

describe("life copy", () => {
  it("words each event", () => {
    expect(eventText({ kind: "died", fish: 1, cause: 12 }, "Angelfish"))
      .toBe("Angelfish has died. Cause: Starvation.");
    expect(eventText({ kind: "sick", fish: 1, disease: 0 }, "Guppy"))
      .toBe("Guppy is sick with White Spot.");
    expect(eventText({ kind: "recovered", fish: 1, disease: 4 }, "Guppy"))
      .toBe("Guppy has recovered from Water Mold.");
  });

  it("folds a long list into a count", () => {
    expect(noticeText(["a", "b"])).toBe("a\nb");
    expect(noticeText(["a", "b", "c", "d", "e", "f"], 4))
      .toBe("a\nb\nc\nd\n…and 2 more events.");
  });

  it("labels a fish's condition, worst first", () => {
    expect(conditionLabel({ health: 80 })).toBe("Healthy");
    expect(conditionLabel({ health: 10 })).toBe("Weak");
    expect(conditionLabel({ health: 10, sick: 1 })).toBe("Sick: Tailrot");
    expect(conditionLabel({ sick: 1, dead: 13 })).toBe("Dead: Disease");
    expect(conditionLabel({ dead: 99 })).toBe("Dead: Unknown");
  });

  it("labels an old fish as Old, not Weak", () => {
    // Past 80% of life span with low health: old age, not a problem.
    expect(conditionLabel({ health: 20, age: 900, lifeSpan: 1000 }))
      .toBe("Old");
    // Before 80%: still just Weak.
    expect(conditionLabel({ health: 20, age: 700, lifeSpan: 1000 }))
      .toBe("Weak");
    // Old but healthy: still Healthy (old age hasn't taken health yet).
    expect(conditionLabel({ health: 80, age: 900, lifeSpan: 1000 }))
      .toBe("Healthy");
    // Sick and old: sickness wins (it is treatable).
    expect(conditionLabel({ health: 20, sick: 0, age: 900, lifeSpan: 1000 }))
      .toBe("Sick: White Spot");
    // Dead and old: death wins.
    expect(conditionLabel({ dead: 13, age: 900, lifeSpan: 1000 }))
      .toBe("Dead: Disease");
    // No age data: falls back to Weak.
    expect(conditionLabel({ health: 20 })).toBe("Weak");
  });
});
