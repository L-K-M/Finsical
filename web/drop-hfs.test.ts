import { describe, expect, it } from "vitest";
import { ownBytes } from "../core/data/bytes.js";
import { HFS_READ_CAP } from "../core/data/hfs.js";
import { buildPict, rect } from "../core/data/pict.fixture.js";
import { buildRsrc } from "../core/data/resfork.fixture.js";
import { buildBmp8, buildChunkPack, cat, PAL, u16le, u32le }
  from "../core/data/fsh.fixture.js";
import { buildHfsImage, SparseSource, toBytes } from "../core/data/hfs.fixture.js";
import type { FixtureFile } from "../core/data/hfs.fixture.js";
import { hfsCompressedDmgNote, hfsImageNote, hfsLeftOutNote,
         hfsUnreadableNote, prepareDrop, sortClientDrop, unpackHfsImage } from "./drop.js";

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

describe("prepareDrop", () => {
  it("charges extracted files and regular files to one shared limit", async () => {
    const pack = fishPack();
    const disc = new SparseSource(buildHfsImage([{ path: "fish.fsh", data: pack }],
      { imageSize: 600 * 1024 * 1024 })) as unknown as File;
    const plain = new File(["abc"], "note");
    const { files, refusal, imageNotes } = await prepareDrop(
      [["one.iso", disc], ["two.iso", disc], ["note", plain]], pack.length + 3);
    expect(refusal).toBeNull();
    expect(files.map(([name]) => name).sort()).toEqual(["note", "one.iso/fish.fsh"]);
    expect(imageNotes.join(" ")).toContain("two.iso");
  });

  it("refuses a large ordinary file before reading it whole", async () => {
    const raw = new File(["abcd"], "raw");
    raw.arrayBuffer = () => { throw new Error("unexpected read"); };
    expect((await prepareDrop([["raw", raw]], 3)).refusal).toBeTruthy();
  });
});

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

  it("leaves out the files past the 512-file cap, and says so apart from unreadable", async () => {
    const files: FixtureFile[] = [
      // ranks first (a .pct name), but plain text: unreadable, not left out
      { path: "0 notes.pct", data: text("hello") },
    ];
    for (let i = 0; i < 600; i++)
      files.push({ path: `Backdrops/b${i}.bmp`, data: bmpImage(170, 110) });
    const r = await unpackHfsImage(blobOf(buildHfsImage(files)));
    expect(r).not.toBeNull();
    expect(r!.files.length).toBe(512);
    expect(r!.truncated).toBe(true);
    expect(r!.leftOutReason).toBe("files");
    expect(r!.leftOut.length).toBe(600 - 512);
    // The 512 taken are all claimed BMPs; the text file is unreadable,
    // not left out: the two lists never mix.
    expect(r!.unreadable).toEqual(["0 notes.pct"]);
    expect(r!.leftOut[0]).toBe("Backdrops/b512.bmp");
    expect(hfsLeftOutNote("Test.dmg", r!.files.length,
      r!.files.length + r!.unreadable.length + r!.leftOut.length,
      r!.leftOut.length, r!.leftOutReason!, r!.totalBytes))
      .toBe("One drop takes at most 512 files: 512 of 601 files in " +
            "Test.dmg were taken, 88 more were left out in the image.");
  });

  it("leaves out files past the one 160 MB byte cap (sparse big forks)", async () => {
    // Eight sparse 32 MB forks (only a real BMP prefix is stored): the
    // reader's single HFS_READ_CAP stops the fifth read.
    const files: FixtureFile[] = [];
    for (let i = 0; i < 8; i++)
      files.push({ path: `Big/b${i}.bmp`, data: bmpImage(170, 110),
                   dataLen: 32 * 1024 * 1024, atBlock: 2000 + i * 3000 });
    const img = buildHfsImage(files, { name: "Big", allocBlk: 16 * 1024,
      volumeBlocks: 30000, imageSize: 600 * 1024 * 1024 });
    const src = new SparseSource(img);
    const r = await unpackHfsImage(src);
    expect(r).not.toBeNull();
    expect(r!.files.length).toBe(4);
    expect(r!.totalBytes).toBe(4 * 32 * 1024 * 1024);
    expect(r!.leftOut.length).toBe(4);
    expect(r!.leftOutReason).toBe("bytes");
    expect(r!.truncated).toBe(true);
    expect(r!.unreadable).toEqual([]);
    expect(r!.bytesRead).toBeLessThanOrEqual(HFS_READ_CAP);
    expect(src.maxReadEnd).toBeLessThanOrEqual(img.size);
    // Every taken fork starts with the real BMP prefix.
    for (const f of r!.files)
      expect([f.data[0], f.data[1]]).toEqual([0x42, 0x4d]);
    expect(hfsLeftOutNote("Big.dmg", r!.files.length,
      r!.files.length + r!.leftOut.length, r!.leftOut.length,
      r!.leftOutReason!, r!.totalBytes))
      .toBe("One drop takes at most 160 MB of file bytes: 128 MB in 4 " +
            "files in Big.dmg were taken, 4 more were left out in the " +
            "image.");
  });

  it("sanitizes the names an image carries before the owner sees them", async () => {
    const files: FixtureFile[] = [
      // a name containing slashes (legal in HFS, impossible in a path)
      { path: "weird", rawName: "../../../etc/passwd", data: text("x") },
      { path: "evil\u0007bell.pct", data: text("x") },    // control char
      { path: "..", data: text("x") },                    // dot-dot name
      { path: "gone", rawName: "", data: text("x") },     // empty name
    ];
    const r = await unpackHfsImage(blobOf(buildHfsImage(files)));
    expect(r).not.toBeNull();
    expect(r!.unreadable.sort()).toEqual(
      ["evilbell.pct", "passwd", "untitled", "untitled"]);
    const note = hfsUnreadableNote("Test.dmg", r!.unreadable);
    expect(note).toContain("“passwd”");
    expect(note).not.toContain("../../../etc/passwd");
    expect(note).not.toContain("\u0007");
    // A deep path is clipped in the note instead of flooding the message.
    const deep = "a/".repeat(60) + "x.txt";
    const clipped = hfsUnreadableNote("Test.dmg", [deep]);
    expect(clipped.length).toBeLessThan(160);
    expect(clipped).toContain("…");
  });

  it("does not double a folder that is its own parent", async () => {
    const r = await unpackHfsImage(blobOf(buildHfsImage(
      [{ path: "Loop/inner.pct", data: pict(320, 240) }],
      { selfParentName: "Loop" })));
    expect(r).not.toBeNull();
    expect(r!.files.map((f) => f.name)).toEqual(["Loop/inner.pct"]);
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
      expect(r.files.length + r.unreadable.length + r.leftOut.length +
             r.deleted).toBeLessThanOrEqual(10000);
      expect(r.bytesRead).toBeLessThanOrEqual(HFS_READ_CAP);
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

describe("hfsCompressedDmgNote", () => {
  it("is two sentences: what is wrong, then the Disk Utility steps", () => {
    // The tank shows this as an alert with OK (the steps need action),
    // not as a passing note.
    expect(hfsCompressedDmgNote("AquaZone CD.dmg"))
      .toBe('“AquaZone CD.dmg” is a compressed disk image; Finsical ' +
            'reads raw images only. On a Mac, open Disk Utility and ' +
            'choose Images ▸ Convert…, pick this file, set Image Format ' +
            'to “DVD/CD master”, click Save, and drop the image it ' +
            'writes.');
  });
});

describe("hfsImageNote", () => {
  it("says an HFS+ volume is HFS+, in words (a passing note)", () => {
    const head = new Uint8Array(65536);
    head[1024] = 0x48; head[1025] = 0x2b; // "H+"
    expect(hfsImageNote("modern.dmg", head))
      .toBe('“modern.dmg” is an HFS+ (Mac OS Extended) volume; Finsical ' +
            'reads HFS (Mac OS Standard) images only.');
  });
  it("is null for anything else", () => {
    expect(hfsImageNote("notes.txt", new Uint8Array(65536))).toBeNull();
    expect(hfsImageNote("tiny", new Uint8Array(64))).toBeNull();
  });
});
