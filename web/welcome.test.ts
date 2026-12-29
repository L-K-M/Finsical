import { describe, expect, it } from "vitest";
import { listNames, welcomeGate } from "./welcome.js";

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
