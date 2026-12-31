import { describe, expect, it } from "vitest";
import { SLOW_LISTING_MS, WELCOME_TEXT, listNames, listingText,
         welcomeGate } from "./welcome.js";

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

describe("listingText", () => {
  it("shows the looking-up text before the slow threshold", () => {
    expect(listingText(0)).toBe(
      "Looking up the starter set on the Internet Archive…");
    expect(listingText(SLOW_LISTING_MS - 1)).toBe(
      "Looking up the starter set on the Internet Archive…");
  });

  it("acknowledges a slow connection at and after the threshold", () => {
    const slow = listingText(SLOW_LISTING_MS);
    expect(slow).toContain("slow");
    expect(slow).toContain("drop");
    expect(listingText(SLOW_LISTING_MS * 3)).toBe(slow);
  });

  it("offers the offline alternative in the slow hint", () => {
    expect(listingText(SLOW_LISTING_MS)).toContain("Import Add-ons");
  });
});

describe("welcomeGate", () => {
  it("keeps the dialog closed until a ticked frame has painted", () => {
    // Painted frames alone never open the gate: the dialog must not be
    // built before the tank has rendered a frame that ran a sim tick.
    expect(welcomeGate(0, false)).toBe(false);
    expect(welcomeGate(0, false)).toBe(false);
  });

  it("opens at the first ticked frame and stays open", () => {
    expect(welcomeGate(1, false)).toBe(true);
    expect(welcomeGate(2, false)).toBe(true);
    expect(welcomeGate(5, false)).toBe(true);
  });

  it("opens for a paused tank, where no tick will ever come", () => {
    expect(welcomeGate(0, true)).toBe(true);
    expect(welcomeGate(3, true)).toBe(true);

  });
});
