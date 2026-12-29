import { describe, expect, it } from "vitest";
import { WELCOME_TEXT, listNames } from "./welcome.js";

describe("WELCOME_TEXT", () => {
  it("does not reference AquaZone, which a newcomer has never heard of", () => {
    expect(WELCOME_TEXT.toLowerCase()).not.toContain("aquazone");
  });

  it("names the concrete payoff: real fish, plants, scenery, sounds", () => {
    const lower = WELCOME_TEXT.toLowerCase();
    expect(lower).toContain("fish");
    expect(lower).toContain("plant");
  });

  it("is short enough for a small-window alert", () => {
    expect(WELCOME_TEXT.length).toBeLessThan(200);
  });
});

describe("listNames", () => {
  it("formats failed starter items without Array.at", () => {
    const descriptor =
      Object.getOwnPropertyDescriptor(Array.prototype, "at")!;
    Object.defineProperty(Array.prototype, "at", { ...descriptor,
      value: undefined });
    try {
      expect(listNames(["fish", "sounds"])).toBe("fish and sounds");
      expect(listNames(["fish", "plants", "sounds"]))
        .toBe("fish, plants and sounds");
      expect(listNames(["solo"])).toBe("solo");
      expect(listNames([])).toBe("");
    } finally {
      Object.defineProperty(Array.prototype, "at", descriptor);
    }
  });
});
