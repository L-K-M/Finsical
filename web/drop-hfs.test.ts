import { describe, expect, it } from "vitest";
import { ownBytes } from "../core/data/bytes.js";
import { buildPict, rect } from "../core/data/pict.fixture.js";
import { buildRsrc } from "../core/data/resfork.fixture.js";
import { buildBmp8, buildChunkPack, cat, PAL, u16le, u32le }
  from "../core/data/fsh.fixture.js";
import { buildHfsImage, toBytes } from "../core/data/hfs.fixture.js";
import type { FixtureFile } from "../core/data/hfs.fixture.js";
import { hfsUnreadableNote, sortClientDrop, unpackHfsImage }
  from "./drop.js";

type Entry = [number, string | null, number, Uint8Array];
const CLUT: [number, number, number][] = [[255, 255, 255], [40, 80, 160]];

/** A w x h PICT data-fork file, big enough to be a backdrop. */
const pict = (w: number, h: number) => buildPict({
  file: true, frame: rect(0, 0, h, w),
  ops: [{ kind: "indexed", depth: 8, w, h, clut: CLUT,
          px: Array.from({ length: w * h }, (_, i) => i < w ? 0 : 1) }],
});

/** A gravel add-on's resource fork: strip, catalog picture, Grvl. */
const gravelFork = () => buildRsrc(new Map<string, Entry[]>([
  ["Grvl", [[4020, null, 0, Uint8Array.of(0, 53, 0, 52, 0, 0, 0, 0)]]],
  ["BADP", [[4020, null, 0, pict(320, 240)]]],
  ["BAPC", [[4020, null, 0, pict(500, 60)]]],
]));

/** A one-sheet fish pack. */
const fishPack = () => {
  const px = new Uint8Array(16).fill(1);
  const stream = cat(u16le(-4), new Uint8Array([1]));
  return buildChunkPack(buildBmp8(PAL),
    cat(u16le(1), u16le(1), u32le(0), u16le(4), u16le(4), u16le(0),
        u32le(stream.length), stream));
};

/** An 8-bit BMP a drop takes as a backdrop. */
function bmpImage(w: number, h: number): Uint8Array {
  const hdr = buildBmp8(PAL);
  const stride = ((w * 8 + 31) >> 5) * 4;
  const out = cat(hdr, new Uint8Array(stride * h).fill(1));
  const v = new DataView(out.buffer);
  v.setUint32(2, out.length, true);
  v.setInt32(18, w, true);
  v.setInt32(22, h, true);
  return out;
}

const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const blobOf = (img: ReturnType<typeof buildHfsImage>): Blob =>
  new Blob([ownBytes(toBytes(img))]);

/** A small invented CD image: a backdrop, a gravel fork, a fish pack,
 *  a text file and a deleted file. */
function cdImage(): { img: ReturnType<typeof buildHfsImage>;
                      parts: Record<string, Uint8Array> } {
  const reef = pict(320, 240);
  const gravel = gravelFork();
  const guppy = fishPack();
  const files: FixtureFile[] = [
    { path: "Items/Backdrops/Reef.pct", data: reef },
    { path: "Items/Gravel/star sand", rsrc: gravel },
    { path: "fish/Guppy.fsh", data: guppy },
    { path: "Read Me.txt", data: text("hello from 1996") },
    { path: "Items/Gravel/old", data: text("gone"), deleted: true },
  ];
  return { img: buildHfsImage(files, { name: "Test CD" }),
           parts: { "Items/Backdrops/Reef.pct": reef,
                    "Items/Gravel/star sand": gravel,
                    "fish/Guppy.fsh": guppy } };
}

describe("unpackHfsImage", () => {
  it("takes the decodable files, byte-identical, and names the rest", async () => {
    const { img, parts } = cdImage();
    const r = await unpackHfsImage(blobOf(img));
    expect(r).not.toBeNull();
    expect(r!.volume).toBe("Test CD");
    expect(r!.deleted).toBe(1);
    expect(r!.truncated).toBe(false);
    const byName = new Map(r!.files.map((f) => [f.name, f.data]));
    expect([...byName.keys()].sort()).toEqual(
      ["Items/Backdrops/Reef.pct", "Items/Gravel/star sand",
       "fish/Guppy.fsh"]);
    for (const [name, data] of Object.entries(parts))
      expect([...byName.get(name)!]).toEqual([...data]);
    expect(r!.unreadable).toEqual(["Read Me.txt"]);
    // The whole open pulled this much out of the image:
    expect(r!.bytesRead).toBeLessThan(img.size);
    console.log(`CD image: size=${img.size} bytesRead=${r!.bytesRead} ` +
                `files=${r!.files.length} unreadable=${r!.unreadable.length}`);
  });

  it("feeds the extracted files through sortClientDrop unchanged", async () => {
    const { img } = cdImage();
    const r = await unpackHfsImage(blobOf(img));
    const sorted = sortClientDrop(r!.files);
    const picNames = sorted.pictures.map((p) => p.name).sort();
    expect(picNames).toEqual(["Items/Backdrops/Reef.pct",
                              "Items/Gravel/star sand"]);
    const sections = sorted.pictures.map((p) => p.pack.section).sort();
    expect(sections).toEqual(["backgrounds", "gravel"]);
    expect(sorted.refused).toBe(0);
  });

  it("returns null for a file that is no HFS image", async () => {
    expect(await unpackHfsImage(new Blob([ownBytes(text("just text"))])))
      .toBeNull();
    expect(await unpackHfsImage(blobOf(cdImage().img).slice(0, 1024)))
      .toBeNull();
  });

  it("caps the extraction and says so", async () => {
    const files: FixtureFile[] = [];
    for (let i = 0; i < 600; i++)
      files.push({ path: `Backdrops/b${i}.bmp`, data: bmpImage(170, 110) });
    const r = await unpackHfsImage(blobOf(buildHfsImage(files)));
    expect(r).not.toBeNull();
    expect(r!.files.length).toBe(512);
    expect(r!.truncated).toBe(true);
    expect(r!.unreadable.length).toBe(600 - 512);
  });

  it("20 damaged images: never throws, stays bounded", async () => {
    const good = toBytes(cdImage().img);
    let rnd = 20261230 >>> 0;
    const rand = () => {
      rnd = (rnd + 0x6d2b79f5) | 0;
      let t = Math.imul(rnd ^ (rnd >>> 15), 1 | rnd);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < 20; i++) {
      const d = good.slice();
      const n = 1 + Math.floor(rand() * 16);
      for (let k = 0; k < n; k++)
        d[Math.floor(rand() * d.length)] = Math.floor(rand() * 256);
      const r = await unpackHfsImage(new Blob([ownBytes(d)]));
      if (!r) continue;
      expect(r.files.length + r.unreadable.length + r.deleted)
        .toBeLessThanOrEqual(10000);
      expect(r.bytesRead).toBeLessThanOrEqual(96 * 1024 * 1024);
      for (const f of r.files.slice(0, 4))
        expect(f.data.length).toBeLessThanOrEqual(32 * 1024 * 1024);
    }
  }, 20000);
});

describe("hfsUnreadableNote", () => {
  it("names what is not readable yet", () => {
    expect(hfsUnreadableNote("AquaZone CD.dmg", ["Read Me.txt"]))
      .toBe('1 file is in AquaZone CD.dmg but not readable yet ' +
            '(“Read Me.txt”).');
    expect(hfsUnreadableNote("AquaZone CD.dmg", ["a", "b", "c", "d", "e", "f"]))
      .toBe('6 files are in AquaZone CD.dmg but not readable yet ' +
            '(“a”, “b”, “c”, “d”, “e”, …).');
  });
});
