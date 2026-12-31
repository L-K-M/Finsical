import { describe, expect, it } from "vitest";
import { azpackLocalUrl, azpackName, azpackStorageKey, readUnzipped,
         unzipFiles, zipFiles } from "./azpackstore.js";

describe("zipFiles / unzipFiles round-trip", () => {
  it("preserves file names and bytes", () => {
    const files = new Map<string, Uint8Array>([
      ["manifest.json", new TextEncoder().encode('{"format":"azpack/1"}')],
      ["sprites/fish.png", new Uint8Array([1, 2, 3, 4, 5])],
      ["sounds/bubble.wav", new Uint8Array([255, 0, 128])],
    ]);
    const zipped = zipFiles(files);
    expect(zipped.byteLength).toBeGreaterThan(0);
    const unzipped = unzipFiles(zipped);
    expect(unzipped.size).toBe(3);
    expect(new TextDecoder().decode(unzipped.get("manifest.json")!))
      .toBe('{"format":"azpack/1"}');
    expect([...unzipped.get("sprites/fish.png")!]).toEqual([1, 2, 3, 4, 5]);
    expect([...unzipped.get("sounds/bubble.wav")!]).toEqual([255, 0, 128]);
  });

  it("handles empty files", () => {
    const files = new Map<string, Uint8Array>([
      ["empty.txt", new Uint8Array(0)],
    ]);
    const unzipped = unzipFiles(zipFiles(files));
    expect(unzipped.get("empty.txt")!.byteLength).toBe(0);
  });

  it("handles nested paths", () => {
    const files = new Map<string, Uint8Array>([
      ["a/b/c/deep.bin", new Uint8Array([42])],
    ]);
    const unzipped = unzipFiles(zipFiles(files));
    expect([...unzipped.get("a/b/c/deep.bin")!]).toEqual([42]);
  });

  it("stores at level 0: blob stays within zip overhead of input size", () => {
    // 256 KB of pseudo-random data (already compressed — deflate would
    // only waste time and can grow it). Level 0 stores verbatim.
    const random = new Uint8Array(256 * 1024);
    let seed = 12345;
    for (let i = 0; i < random.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      random[i] = seed & 0xff;
    }
    const files = new Map<string, Uint8Array>([
      ["big.bin", random],
      ["manifest.json", new TextEncoder().encode('{"format":"azpack/1"}')],
    ]);
    const totalIn = random.length + 22; // manifest.json byte length
    const zipped = zipFiles(files);
    // Zip overhead is a few hundred bytes per file (headers, central
    // directory). Level 0 must not deflate, so the blob stays close.
    expect(zipped.byteLength).toBeLessThan(totalIn + 4096);
    expect(zipped.byteLength).toBeGreaterThanOrEqual(totalIn);
    // Round-trip still works.
    const unzipped = unzipFiles(zipped);
    expect(unzipped.get("big.bin")!.byteLength).toBe(random.length);
    expect([...unzipped.get("big.bin")!.slice(0, 16)])
      .toEqual([...random.slice(0, 16)]);
  });
});

describe("azpackLocalUrl", () => {
  it("prefixes with local: and .azpack extension", () => {
    expect(azpackLocalUrl("my-pack")).toBe("local:my-pack.azpack");
  });

  it("sanitizes path separators from the name", () => {
    const url = azpackLocalUrl("folder/subfolder");
    expect(url.startsWith("local:")).toBe(true);
    expect(url.endsWith(".azpack")).toBe(true);
    expect(url).not.toContain("/");
  });
});

describe("azpackName", () => {
  it("is the folder's own name without the extension", () => {
    expect(azpackName("NeonTetra.azpack")).toBe("NeonTetra");
    expect(azpackName("Leopard Catfish")).toBe("Leopard Catfish");
    expect(azpackName("魚.AZPACK")).toBe("魚");
  });

  it("falls back to the first name in the pack for loose files", () => {
    expect(azpackName("", [{ name: "Neon Tetra" }, { name: "David" }]))
      .toBe("Neon Tetra");
    expect(azpackName("", [])).toBe("Dropped folder");
    // An untrusted manifest can hold anything there.
    expect(azpackName("", [{ name: 7 }])).toBe("Dropped folder");
    expect(azpackName(".azpack", [{ name: "  " }])).toBe("Dropped folder");
  });

  it("takes the tag of a hand-made pack, never the original's file type", () => {
    expect(azpackName("", [], "Reef")).toBe("Reef");
    expect(azpackName("", [{ name: "Neon Tetra" }], "Reef")).toBe("Neon Tetra");
    expect(azpackName("out", [], "Reef")).toBe("out");
    expect(azpackName("", [], "XXXX")).toBe("Dropped folder");
    expect(azpackName("", [], "")).toBe("Dropped folder");
    expect(azpackName("", [], 7)).toBe("Dropped folder");
  });
});

describe("azpackStorageKey", () => {
  const manifest = (names: string): Uint8Array =>
    new TextEncoder().encode(`{"tag":"XXXX","names":["${names}"]}`);

  it("keeps the key of a pack that is dropped again", () => {
    const key = azpackStorageKey("NeonTetra", manifest("Neon Tetra"));
    expect(key).toMatch(/^local:NeonTetra-[0-9a-f]{8}\.azpack$/);
    expect(azpackStorageKey("NeonTetra", manifest("Neon Tetra"))).toBe(key);
  });

  it("tells packs in same-named folders apart", () => {
    expect(azpackStorageKey("out", manifest("Neon Tetra")))
      .not.toBe(azpackStorageKey("out", manifest("Angelfish")));
  });

  it("tells copies of a pack in differently named folders apart", () => {
    const same = manifest("Neon Tetra");
    expect(azpackStorageKey("Red", same))
      .not.toBe(azpackStorageKey("Blue", same));
    // Names that clean to the same characters, too.
    expect(azpackStorageKey("日本語", same))
      .not.toBe(azpackStorageKey("한국어", same));
  });

  it("sanitizes special characters in the folder name", () => {
    const key = azpackStorageKey("My Pack!/Sub", manifest("x"));
    expect(key).toMatch(/^local:My_Pack__Sub-[0-9a-f]{8}\.azpack$/);
  });
});

describe("readUnzipped", () => {
  it("returns a read function that reads from the map", async () => {
    const files = new Map<string, Uint8Array>([
      ["manifest.json", new TextEncoder().encode("{}")],
    ]);
    const read = readUnzipped(files);
    const data = await read("manifest.json");
    expect(new TextDecoder().decode(data)).toBe("{}");
  });

  it("throws for missing files", async () => {
    const read = readUnzipped(new Map());
    await expect(read("missing.png")).rejects.toThrow("missing");
  });
});
