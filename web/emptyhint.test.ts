import { describe, expect, it } from "vitest";
import { EMPTY_HINT_TEXT, emptyHintVisible } from "./emptyhint.js";

describe("emptyHintVisible", () => {
  it("shows when the tank is empty and no real fish was ever added", () => {
    expect(emptyHintVisible(0, false)).toBe(true);
  });

  it("hides when the tank holds fish", () => {
    expect(emptyHintVisible(1, false)).toBe(false);
    expect(emptyHintVisible(4, false)).toBe(false);
  });

  it("never returns once a real fish has been in the tank", () => {
    expect(emptyHintVisible(0, true)).toBe(false);
  });

  it("hides when the tank has fish and had real fish before", () => {
    expect(emptyHintVisible(3, true)).toBe(false);
  });
});

describe("EMPTY_HINT_TEXT", () => {
  it("names the next step", () => {
    expect(EMPTY_HINT_TEXT).toContain("Import Add-ons");
  });

  it("mentions dropping files", () => {
    expect(EMPTY_HINT_TEXT.toLowerCase()).toContain("drop");
  });

  it("is one quiet sentence, not a wall of text", () => {
    expect(EMPTY_HINT_TEXT.length).toBeLessThan(120);
  });
});
