import { describe, expect, it } from "vitest";
import { zipFiles, unzipFiles, azpackLocalUrl, azpackStorageKey,
         readUnzipped } from "./azpackstore.js";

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

describe("azpackStorageKey", () => {
  it("keys by tag and folder name", () => {
    const key = azpackStorageKey("Alpha", "Pack", new Map());
    expect(key).toBe("local:Alpha_Pack.azpack");
  });

  it("gives different tags in same-named folders different keys (H1)", () => {
    const taken = new Map<string, string>();
    const keyAlpha = azpackStorageKey("Alpha", "Pack", taken);
    taken.set(keyAlpha, "Alpha");
    const keyBeta = azpackStorageKey("Beta", "Pack", taken);
    expect(keyAlpha).not.toBe(keyBeta);
    expect(keyBeta).toBe("local:Beta_Pack.azpack");
  });

  it("same pack re-dropped keeps its key", () => {
    const taken = new Map<string, string>([
      ["local:Alpha_Pack.azpack", "Alpha"],
    ]);
    const key = azpackStorageKey("Alpha", "Pack", taken);
    expect(key).toBe("local:Alpha_Pack.azpack");
  });

  it("takes a numbered suffix when the base key is owned by another tag", () => {
    // Same tag string but the existing owner record carries a
    // different inner (e.g. the tag was edited between drops, or two
    // distinct packs share a tag and folder name).
    const taken = new Map<string, string>([
      ["local:Alpha_Pack.azpack", "OtherPack"],
    ]);
    const key = azpackStorageKey("Alpha", "Pack", taken);
    expect(key).toBe("local:Alpha_Pack_2.azpack");
  });

  it("increments the suffix until a free key is found", () => {
    const taken = new Map<string, string>([
      ["local:Alpha_Pack.azpack", "Other"],
      ["local:Alpha_Pack_2.azpack", "Other"],
      ["local:Alpha_Pack_3.azpack", "Other"],
    ]);
    const key = azpackStorageKey("Alpha", "Pack", taken);
    expect(key).toBe("local:Alpha_Pack_4.azpack");
  });

  it("reuses the suffix key the same tag already owns (no copy accumulation)", () => {
    // Two tags that clean to the same characters (e.g. two Japanese
    // names of the same length — every non-ASCII char becomes "_").
    // Drop A, then B three times: A keeps the base key, B keeps _2.
    // Without reusing the owned suffix, each B drop would mint a new
    // key and every copy would stay in the store.
    const tagA = "日本語"; // cleans to "___"
    const tagB = "한국어"; // also cleans to "___"
    const taken = new Map<string, string>();

    // Drop A.
    const keyA = azpackStorageKey(tagA, "Pack", taken);
    taken.set(keyA, tagA);

    // Drop B — base is owned by A, so B takes _2.
    const keyB1 = azpackStorageKey(tagB, "Pack", taken);
    taken.set(keyB1, tagB);
    expect(keyB1).not.toBe(keyA);

    // Drop B again — must reuse _2, not mint _3.
    const keyB2 = azpackStorageKey(tagB, "Pack", taken);
    expect(keyB2).toBe(keyB1);

    // Drop B a third time — still _2.
    const keyB3 = azpackStorageKey(tagB, "Pack", taken);
    expect(keyB3).toBe(keyB1);

    // Exactly two keys at the end.
    expect(taken.size).toBe(2);
  });

  it("sanitizes special characters in tag and folder name", () => {
    const key = azpackStorageKey("My Pack!", "Folder/Sub", new Map());
    expect(key.startsWith("local:")).toBe(true);
    expect(key.endsWith(".azpack")).toBe(true);
    expect(key).not.toContain("/");
    expect(key).not.toContain("!");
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
