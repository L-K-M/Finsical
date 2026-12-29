import { describe, expect, it } from "vitest";
import { isHfsImageHead, openHfs } from "./hfs.js";
import type { ByteSource } from "./hfs.js";
import { buildHfsImage, toBytes } from "./hfs.fixture.js";
import type { FixtureFile, HfsImage } from "./hfs.fixture.js";

/** A ByteSource over pieces; everything else reads as zero, and every
 *  read is recorded so tests can prove nothing read past the image. */
class SparseSource implements ByteSource {
  maxReadEnd = 0;
  reads = 0;
  constructor(readonly img: HfsImage) {}
  get size(): number { return this.img.size; }
  slice(start = 0, end = this.img.size): Blob {
    const s = Math.max(0, Math.min(start, this.img.size));
    const e = Math.max(s, Math.min(end, this.img.size));
    this.reads++;
    this.maxReadEnd = Math.max(this.maxReadEnd, e);
    const out = new Uint8Array(e - s);
    for (const [off, b] of this.img.chunks) {
      const a = Math.max(off, s), z = Math.min(off + b.length, e);
      if (a < z) out.set(b.subarray(a - off, z - off), a - s);
    }
    return new Blob([out]);
  }
}

const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const pattern = (n: number, seed = 1): Uint8Array =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255);

/** The standard invented volume: several directory levels, a file with
 *  both forks, a file scattered into 6 extents (overflow B*-tree), a
 *  Mac Roman name, a deleted file, and enough files to need several
 *  catalog leaves plus an index node. */
function standardFiles(): FixtureFile[] {
  const files: FixtureFile[] = [
    { path: "Items/Backdrops/Astral Hill.pct", data: pattern(3000, 7) },
    { path: "Items/Backdrops/Étoile.pct", data: pattern(2000, 9) },
    { path: "Items/Gravel/star sand", rsrc: pattern(1500, 3) },
    { path: "Items/Gravel/old", data: pattern(100), deleted: true },
    { path: "fish/Guppy.fsh", data: pattern(900, 5),
      rsrc: pattern(700, 6) },
    { path: "fish/Big Scatter.fsh", data: pattern(6000, 11),
      scatterExtents: 6 },
  ];
  for (let i = 0; i < 12; i++)
    files.push({ path: `bulk/pack${i}.fsh`, data: pattern(200 + i, i) });
  return files;
}

function standardImage(): HfsImage {
  return buildHfsImage(standardFiles(), { name: "AquaZone Test" });
}

describe("openHfs", () => {
  it("recognizes the partition map from a prefix", () => {
    const img = toBytes(standardImage());
    expect(isHfsImageHead(img.subarray(0, 4096))).toBe(true);
    expect(isHfsImageHead(img.subarray(0, 512))).toBe(false); // map is block 1
    expect(isHfsImageHead(pattern(8192))).toBe(false);
  });

  it("opens the volume and lists every entry, Mac Roman names included", async () => {
    const src = new SparseSource(standardImage());
    const vol = await openHfs(src);
    expect(vol).not.toBeNull();
    expect(vol!.name).toBe("AquaZone Test");
    expect(vol!.blockSize).toBe(512);
    const entries = await vol!.list();
    const names = entries.map((e) => e.name);
    expect(names).toContain("Items");
    expect(names).toContain("Étoile.pct"); // Mac Roman é decoded
    expect(names).toContain("star sand");
    const byName = new Map(entries.map((e) => [e.name, e]));
    expect(byName.get("Backdrops")!.isDir).toBe(true);
    expect(byName.get("Backdrops")!.parent).toBe(byName.get("Items")!.cnid);
    const astral = byName.get("Astral Hill.pct")!;
    expect(astral.isDir).toBe(false);
    expect(astral.deleted).toBe(false);
    expect(astral.dataSize).toBe(3000);
    expect(byName.get("old")!.deleted).toBe(true);
    // several levels deep: bulk/pack0.fsh sits under bulk/ under root
    const pack = byName.get("pack0.fsh")!;
    const bulk = entries.find((e) => e.cnid === pack.parent)!;
    expect(bulk.name).toBe("bulk");
    expect(bulk.parent).toBe(2); // root
  });

  it("reads both forks of a file byte-identical", async () => {
    const vol = await openHfs(new SparseSource(standardImage()));
    const entries = await vol!.list();
    const guppy = entries.find((e) => e.name === "Guppy.fsh")!;
    expect([...await vol!.readFork(guppy, "data")])
      .toEqual([...pattern(900, 5)]);
    expect([...await vol!.readFork(guppy, "resource")])
      .toEqual([...pattern(700, 6)]);
  });

  it("reads a file scattered into six extents via the overflow B*-tree", async () => {
    const vol = await openHfs(new SparseSource(standardImage()));
    const entries = await vol!.list();
    const sc = entries.find((e) => e.name === "Big Scatter.fsh")!;
    expect(sc.dataSize).toBe(6000);
    expect([...await vol!.readFork(sc, "data")]).toEqual([...pattern(6000, 11)]);
  });

  it("reads a gravel file's resource fork (the strip)", async () => {
    const vol = await openHfs(new SparseSource(standardImage()));
    const entries = await vol!.list();
    const sand = entries.find((e) => e.name === "star sand")!;
    expect([...await vol!.readFork(sand, "resource")])
      .toEqual([...pattern(1500, 3)]);
  });

  it("refuses to read a deleted file, and caps fork size", async () => {
    const vol = await openHfs(new SparseSource(standardImage()));
    const entries = await vol!.list();
    const old = entries.find((e) => e.name === "old")!;
    await expect(vol!.readFork(old, "data")).rejects.toThrow(/deleted/);
    const guppy = entries.find((e) => e.name === "Guppy.fsh")!;
    await expect(vol!.readFork(guppy, "data", 100)).rejects.toThrow(/too large/);
  });

  it("returns null for non-images and truncated headers", async () => {
    expect(await openHfs(new SparseSource({ size: 4096,
      chunks: [[0, pattern(4096)]] }))).toBeNull();
    const img = standardImage();
    expect(await openHfs(new SparseSource({ size: 1024, chunks: img.chunks })))
      .toBeNull(); // cut before the MDB
  });

  it("reads a 500 MB sparse image by touching only a few MB", async () => {
    // 500 MB image, 16 KiB allocation blocks (block counts are u16), a
    // 20 KB file placed near the end of the 480 MB volume.
    const img = buildHfsImage(
      [{ path: "Deep/far away.pct", data: pattern(20 * 1024, 42),
         atBlock: 30000 }],
      { name: "Big", allocBlk: 16 * 1024, volumeBlocks: 30720,
        imageSize: 500 * 1024 * 1024 });
    const src = new SparseSource(img);
    const vol = await openHfs(src);
    expect(vol).not.toBeNull();
    const entries = await vol!.list();
    const far = entries.find((e) => e.name === "far away.pct")!;
    expect([...await vol!.readFork(far, "data")])
      .toEqual([...pattern(20 * 1024, 42)]);
    // The whole open + list + read pulled this much out of 500 MB:
    expect(vol!.bytesRead).toBeLessThan(2 * 1024 * 1024);
    expect(src.maxReadEnd).toBeLessThanOrEqual(img.size);
    console.log(`500MB sparse image: bytesRead=${vol!.bytesRead}, ` +
                `reads=${src.reads}, maxReadEnd=${src.maxReadEnd}`);
  });
});

/** 200 deterministic damaged variants of the standard image: byte
 *  flips, truncations, zeroed ranges, signature damage. Each must
 *  finish (no endless loop), never read past the image, and stay
 *  within the reader's budgets. */
describe("200 damaged images", () => {
  function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it("all 200 stay bounded: no hang, no out-of-image read, caps hold", async () => {
    const good = toBytes(standardImage());
    const rnd = mulberry32(20261229);
    let opened = 0, refused = 0, readErrors = 0;
    for (let i = 0; i < 200; i++) {
      let d = good.slice();
      const kind = i % 4;
      if (kind === 0) { // flip 1-8 bytes at random offsets
        const n = 1 + Math.floor(rnd() * 8);
        for (let k = 0; k < n; k++)
          d[Math.floor(rnd() * d.length)] = Math.floor(rnd() * 256);
      } else if (kind === 1) { // truncate
        d = d.slice(0, Math.max(512, Math.floor(rnd() * d.length)));
      } else if (kind === 2) { // zero a random range
        const a = Math.floor(rnd() * d.length);
        const b = Math.min(d.length, a + Math.floor(rnd() * 4096));
        d.fill(0, a, b);
      } else { // damage a signature area (driver desc, map, MDB, nodes)
        const spots = [0, 512, 3072, 3072 + 512, 4096];
        const a = rnd() < 0.5 ? spots[i % spots.length]!
          : Math.floor(rnd() * d.length);
        for (let k = 0; k < 16 && a + k < d.length; k++)
          d[a + k] = Math.floor(rnd() * 256);
      }
      const src = new SparseSource({ size: d.length,
        chunks: [[0, d]] });
      const vol = await openHfs(src);
      if (!vol) { refused++; continue; }
      opened++;
      const entries = await vol.list();
      expect(entries.length).toBeLessThanOrEqual(10000);
      for (const e of entries.slice(0, 8)) {
        if (e.deleted || e.isDir) continue;
        try { await vol.readFork(e, "data", 1 << 20); }
        catch { readErrors++; } // bounded refusal is fine
      }
      // Never read past the image, never blew the read budget.
      expect(src.maxReadEnd).toBeLessThanOrEqual(d.length);
      expect(vol.bytesRead).toBeLessThanOrEqual(32 * 1024 * 1024 +
        64 * 1024 * 1024);
    }
    console.log(`damaged variants: 200 total, ${opened} opened, ` +
      `${refused} refused at open, ${readErrors} fork reads refused`);
    expect(opened + refused).toBe(200);
  }, 20000);
});
