import { describe, expect, it } from "vitest";
import { packResources } from "./rsrc.js";
import { buildPack } from "./rsrc.fixture.js";

describe("packResources", () => {
  it("reads types, ids, names and payloads from the map", () => {
    const d = buildPack([
      { type: "FsTH", id: 600, name: "AngelFish", payload: [1, 2, 3] },
      { type: "FsTI", id: 600, name: "AngelFish", payload: [4, 5] },
      { type: "FsTI", id: 601, payload: [6] },
    ]);
    const r = packResources(d);
    expect(r.map((x) => [x.type, x.id, x.name, [...x.payload]])).toEqual([
      ["FsTH", 600, "AngelFish", [1, 2, 3]],
      ["FsTI", 600, "AngelFish", [4, 5]],
      ["FsTI", 601, null, [6]],
    ]);
  });

  it("falls back to type order when refs are not standard", () => {
    const d = buildPack([
      { type: "DrgI", id: 1100, payload: [9, 9] },
      { type: "DrgH", id: 1100, payload: [8] },
    ], { refSize: 10 });
    const r = packResources(d);
    expect(r.map((x) => [x.type, x.id, [...x.payload]]))
      .toEqual([["DrgI", -1, [9, 9]], ["DrgH", -1, [8]]]);
  });

  it("returns nothing for data without a readable map", () => {
    expect(packResources(new Uint8Array(8))).toEqual([]);
    const d = buildPack([{ type: "SicI", id: 400, payload: [1] }]);
    d[4] = 0xff; d[5] = 0xff; // map offset past the end
    expect(packResources(d)).toEqual([]);
  });

  it("never throws on a truncated prefix", () => {
    const d = buildPack([
      { type: "FsTH", id: 600, name: "AngelFish", payload: [1, 2, 3] },
      { type: "FsTI", id: 601, payload: [4, 5] },
    ]);
    for (let n = 0; n < d.length; n++)
      expect(() => packResources(d.subarray(0, n)), `prefix ${n}`)
        .not.toThrow();
  });

  it("rejects a type table that runs past the input", () => {
    const d = buildPack([
      { type: "FsTI", id: 600, payload: [1] },
      { type: "FsTI", id: 601, payload: [2] },
    ]);
    const v = new DataView(d.buffer);
    const m = v.getUint32(4, true);
    const types = m + 30;
    v.setUint16(m + 28, 1, true); // claim a second type entry
    v.setUint16(types + 4, 0, true); // the first type claims one ref
    // Keep both payload chunks, but cut off the type table before its refs.
    // Without the bounds check, the fallback would mistake the missing
    // second type for another chunk and return resources instead of [].
    expect(packResources(d.subarray(0, types + 8))).toEqual([]);
  });

  it("turns an out-of-range Pascal name into null", () => {
    const d = buildPack([
      { type: "FsTH", id: 600, name: "AngelFish", payload: [1, 2, 3] },
    ]);
    const v = new DataView(d.buffer);
    const m = v.getUint32(4, true);
    const types = m + 30;
    const ref = types + v.getUint16(types + 6, true);
    const names = m + v.getUint16(m + 26, true);
    // Point at the last byte, whose value is a length beyond the input.
    v.setUint16(ref + 2, d.length - 1 - names, true);
    const r = packResources(d);
    expect(r).toHaveLength(1);
    expect(r[0]!.name).toBeNull();
    expect([...r[0]!.payload]).toEqual([1, 2, 3]);
  });

  it("falls back when a resource reference is invalid", () => {
    const d = buildPack([
      { type: "DrgI", id: 1100, payload: [9, 9] },
      { type: "DrgH", id: 1100, payload: [8] },
    ]);
    const v = new DataView(d.buffer);
    const m = v.getUint32(4, true);
    const types = m + 30;
    const ref = types + v.getUint16(types + 6, true);
    v.setUint32(ref + 4, 0xffffff, true);
    const r = packResources(d);
    expect(r.map((x) => [x.type, x.id, x.name, [...x.payload]])).toEqual([
      ["DrgI", -1, null, [9, 9]],
      ["DrgH", -1, null, [8]],
    ]);
  });
});
