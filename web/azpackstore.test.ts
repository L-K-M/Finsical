import { describe, expect, it } from "vitest";
import { zipFiles, unzipFiles, azpackLocalUrl,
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
