import { describe, expect, it } from "vitest";
import { diseaseIndex, dissolveRate, medicineById } from "./disease.js";

describe("disease and medicine rules", () => {
  it("maps disease ids to their table indexes", () => {
    expect(diseaseIndex(400)).toBe(0);
    expect(diseaseIndex(407)).toBe(7);
    expect(diseaseIndex(999)).toBe(-1);
  });

  it("keeps Green Remedy's strength and cure mask", () => {
    expect(medicineById(1100)).toMatchObject({
      kind: 1, strength: 6, cures: 0b11111,
    });
  });

  it("dissolves medicines faster than water treatments", () => {
    expect(dissolveRate(1)).toBe(1.2);
    expect(dissolveRate(2)).toBe(0.2);
  });
});
