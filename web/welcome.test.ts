import { describe, expect, it } from "vitest";
import { SLOW_LISTING_MS, WELCOME_TEXT, listNames, listingText } from "./welcome.js";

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
