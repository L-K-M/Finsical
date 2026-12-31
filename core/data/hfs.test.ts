import { describe, expect, it } from "vitest";
import { HfsBudgetError, HFS_READ_CAP, isHfsImageHead, isHfsPlusImageHead,
         openHfs } from "./hfs.js";
import { buildHfsImage, SparseSource, toBytes } from "./hfs.fixture.js";
import type { FixtureFile, HfsImage } from "./hfs.fixture.js";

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

  it("opens a raw volume with its MDB at byte 1024, no partition map", async () => {
    const img = buildHfsImage(standardFiles(), { name: "Floppy", raw: true });
    const head = toBytes(img).subarray(0, 65536);
    expect(isHfsImageHead(head)).toBe(true);       // "BD" at 1024
    expect(isHfsPlusImageHead(head)).toBe(false);
    const src = new SparseSource(img);
    const vol = await openHfs(src);
    expect(vol).not.toBeNull();
    expect(vol!.name).toBe("Floppy");
    const entries = await vol!.list();
    expect(entries.map((e) => e.name)).toContain("Étoile.pct");
    const guppy = entries.find((e) => e.name === "Guppy.fsh")!;
    expect([...await vol!.readFork(guppy, "data")])
      .toEqual([...pattern(900, 5)]);
    expect(src.maxReadEnd).toBeLessThanOrEqual(img.size);
  });

  it("refuses HFS+ in words' worth of signatures: raw and partitioned", async () => {
    // raw "H+" at byte 1024
    const raw = toBytes(buildHfsImage(standardFiles(), { raw: true }));
    raw[1024] = 0x48; raw[1025] = 0x2b; // "H+"
    const rawHead = raw.subarray(0, 65536);
    expect(isHfsImageHead(rawHead)).toBe(false);
    expect(isHfsPlusImageHead(rawHead)).toBe(true);
    expect(await openHfs(new SparseSource({ size: raw.length,
      chunks: [[0, raw]] }))).toBeNull();
    // partitioned: Apple_HFS map, "H+" volume header inside the partition
    const part = toBytes(standardImage());
    const at = 4 * 512 + 1024; // partition starts at block 4, header +1024
    part[at] = 0x48; part[at + 1] = 0x2b;
    const partHead = part.subarray(0, 65536);
    expect(isHfsImageHead(partHead)).toBe(true); // the map still matches
    expect(isHfsPlusImageHead(partHead)).toBe(true);
    expect(await openHfs(new SparseSource({ size: part.length,
      chunks: [[0, part]] }))).toBeNull();
  });

  it("throws HfsBudgetError when reads pass the one byte limit", async () => {
    // Five sparse 32 MB forks: the fifth read would pass HFS_READ_CAP.
    const files: FixtureFile[] = [];
    for (let i = 0; i < 5; i++)
      files.push({ path: `big/f${i}.bmp`, data: pattern(600, i),
                   dataLen: 32 * 1024 * 1024, atBlock: 2000 + i * 3000 });
    const img = buildHfsImage(files, { name: "Big", allocBlk: 16 * 1024,
      volumeBlocks: 20000, imageSize: 400 * 1024 * 1024 });
    const src = new SparseSource(img);
    const vol = await openHfs(src);
    expect(vol).not.toBeNull();
    const entries = await vol!.list();
    let budgetHits = 0;
    for (const e of entries) {
      if (e.deleted || e.isDir) continue;
      try { await vol!.readFork(e, "data"); }
      catch (err) {
        expect(err).toBeInstanceOf(HfsBudgetError);
        budgetHits++;
      }
    }
    expect(budgetHits).toBe(1); // the fifth fork, and only it
    expect(vol!.bytesRead).toBeLessThanOrEqual(HFS_READ_CAP);
    expect(src.maxReadEnd).toBeLessThanOrEqual(img.size);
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

/** 200 deterministic damaged variants of each volume shape — the
 *  partitioned image and the raw volume (MDB at byte 1024): byte flips,
 *  truncations, zeroed ranges, signature damage. Each must finish (no
 *  endless loop), never read past the image, and stay within the
 *  reader's budgets. */
describe("400 damaged images (partitioned and raw)", () => {
  function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it("all 400 stay bounded: no hang, no out-of-image read, caps hold", async () => {
    const goods = [
      toBytes(standardImage()),
      toBytes(buildHfsImage(standardFiles(), { raw: true })),
    ];
    let opened = 0, refused = 0, readErrors = 0, n = 0;
    for (const good of goods) {
      const rnd = mulberry32(20261229);
      for (let i = 0; i < 200; i++) {
        n++;
        let d = good.slice();
        const kind = i % 4;
        if (kind === 0) { // flip 1-8 bytes at random offsets
          const k = 1 + Math.floor(rnd() * 8);
          for (let j = 0; j < k; j++)
            d[Math.floor(rnd() * d.length)] = Math.floor(rnd() * 256);
        } else if (kind === 1) { // truncate
          d = d.slice(0, Math.max(512, Math.floor(rnd() * d.length)));
        } else if (kind === 2) { // zero a random range
          const a = Math.floor(rnd() * d.length);
          const b = Math.min(d.length, a + Math.floor(rnd() * 4096));
          d.fill(0, a, b);
        } else { // damage a signature area (driver desc, map, MDB, nodes)
          const spots = [0, 512, 1024, 3072, 3072 + 512, 4096];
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
        // Never read past the image, never blew the one read budget.
        expect(src.maxReadEnd).toBeLessThanOrEqual(d.length);
        expect(vol.bytesRead).toBeLessThanOrEqual(HFS_READ_CAP);
      }
    }
    console.log(`damaged variants: ${n} total, ${opened} opened, ` +
      `${refused} refused at open, ${readErrors} fork reads refused`);
    expect(opened + refused).toBe(n);
  }, 30000);
});
