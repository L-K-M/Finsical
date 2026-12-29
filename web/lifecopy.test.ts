import { describe, expect, it } from "vitest";
import { conditionLabel, eventText, isWeak, moodLine, noticeText,
         WEAK_HEALTH } from "./lifecopy.js";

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

  it("isWeak flags low-health fish that are not yet sick or dead", () => {
    expect(isWeak({ health: WEAK_HEALTH - 1 })).toBe(true);
    expect(isWeak({ health: WEAK_HEALTH })).toBe(false);
    expect(isWeak({ health: WEAK_HEALTH + 1 })).toBe(false);
    // Sick or dead fish are past "weak" — their condition label says more.
    expect(isWeak({ health: 10, sick: 0 })).toBe(false);
    expect(isWeak({ health: 10, dead: 1 })).toBe(false);
    // No health reading, or a malformed one, is not a warning.
    expect(isWeak({})).toBe(false);
    expect(isWeak({ health: NaN })).toBe(false);
    expect(isWeak({ health: Infinity })).toBe(false);
  });
  it("moodLine is empty for a body, the disease for the sick, the swim state otherwise", () => {
    // A dead fish: the health line already carries "Dead: <cause>" —
    // repeating "Dead" on the mood line was redundant.
    expect(moodLine({ dead: 1 }, "Dead")).toBe("");
    // A fish that was sick and then died: still empty, dead wins.
    expect(moodLine({ sick: 0, dead: 1 }, "Dead")).toBe("");
    // A sick fish shows its disease.
    expect(moodLine({ sick: 0 }, "Swimming")).toBe("Sick: White Spot");
    expect(moodLine({ health: 50, sick: 3 }, "Swimming"))
      .toBe("Sick: Chilodonella");
    // A healthy fish shows its swim state, passed in by the caller.
    expect(moodLine({ health: 80 }, "Swimming")).toBe("Swimming");
    expect(moodLine({}, "Looking for food")).toBe("Looking for food");
  });
});
