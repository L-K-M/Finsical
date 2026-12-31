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

  it("cuts off a map whose types share one ref list", () => {
    // Crafted map: many types, each pointing at the same in-bounds ref
    // list that lands on the one chunk. Without a size-derived bound
    // the parser would push types x refs records (here 8191 x 5000 =
    // ~41M) from a ~126 KB file.
    const N_TYPES = 8191, N_REFS = 5000;
    const bytes = new Array<number>(0x100).fill(0);
    const u16 = (o: number, v: number) => {
      bytes[o] = v & 0xff; bytes[o + 1] = (v >> 8) & 0xff;
    };
    const u32 = (o: number, v: number) => {
      for (let i = 0; i < 4; i++) bytes[o + i] = (v >>> (8 * i)) & 0xff;
    };
    u32(0, 0x100);
    u32(0x100, 1); // one chunk: u32 length 1
    bytes.push(7);
    const m = bytes.length;
    u32(4, m);
    const typeList = m + 30;
    const refBase = typeList + N_TYPES * 8; // fits a u16 ref offset
    bytes.length = refBase + N_REFS * 12;
    bytes.fill(0, m);
    u16(m + 28, N_TYPES - 1);
    for (let i = 0; i < N_TYPES; i++) {
      const e = typeList + i * 8;
      bytes[e] = 0x46; bytes[e + 1] = 0x73; // "FsTI", byte-reversed
      bytes[e + 2] = 0x54; bytes[e + 3] = 0x49;
      u16(e + 4, N_REFS - 1);
      u16(e + 6, refBase - typeList);
    }
    for (let j = 0; j < N_REFS; j++) {
      const r = refBase + j * 12;
      u16(r, 600); u16(r + 2, 0xffff); u32(r + 4, 0); // -> the one chunk
    }
    u16(m + 26, bytes.length - m);
    const d = Uint8Array.from(bytes);
    expect(d.length).toBeLessThan(200_000);
    // Bounded scan: falls back (counts don't add up to the chunk count)
    // instead of pushing 41M records.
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
