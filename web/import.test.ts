import { afterAll, describe, expect, it, vi } from "vitest";
import { browserGeometry, chooseStartSection, DECOR_COPIES_MAX, decorCopyRoom, decorRefusal, fetchInnerBlobs, fragDecode, fragEncode, importAddon, installProblem, isArchiveUrl, listAddons, loadProblem, readBody, transientFailure, isListed, orphanedSounds, installCancelReason, qualifySoundItemName, recordAddon, rememberSection, isSavedAddon, usablePacks, usableProblem }
  from "./import.js";
import type { Importable, PackResult } from "./import.js";
import type { IndexedImage, SpriteSheet } from "../core/data/azpack.js";
import { buildIs3 } from "../core/data/is3.fixture.js";

const enc = new TextEncoder();

/** Minimal multi-entry stored zip (method 0) — same layout as
 * core/data/zip.test.ts's buildZip, extended to N entries and raw
 * name bytes (for Shift_JIS archives). */
function buildZip(entries: { name: string | Uint8Array;
                             data: Uint8Array }[]): Uint8Array {
  const recs = entries.map((e) => ({
    n: typeof e.name === "string" ? enc.encode(e.name) : e.name,
    d: e.data,
  }));
  const lhLen = recs.reduce((s, r) => s + 30 + r.n.length + r.d.length, 0);
  const cdLen = recs.reduce((s, r) => s + 46 + r.n.length, 0);
  const out = new Uint8Array(lhLen + cdLen + 22);
  const v = new DataView(out.buffer);
  let p = 0;
  const offs: number[] = [];
  for (const r of recs) {
    offs.push(p);
    v.setUint32(p, 0x04034b50, true);
    v.setUint16(p + 4, 20, true);
    // flags (p+6) stay 0 — no UTF-8 marker, like the JPN archives
    v.setUint16(p + 8, 0, true);          // stored
    v.setUint32(p + 14, 0, true);         // crc (reader ignores it)
    v.setUint32(p + 18, r.d.length, true);
    v.setUint32(p + 22, r.d.length, true);
    v.setUint16(p + 26, r.n.length, true);
    out.set(r.n, p + 30);
    out.set(r.d, p + 30 + r.n.length);
    p += 30 + r.n.length + r.d.length;
  }
  const cd = p;
  recs.forEach((r, i) => {
    v.setUint32(p, 0x02014b50, true);
    v.setUint16(p + 10, 0, true);         // method: stored
    v.setUint32(p + 16, 0, true);         // crc
    v.setUint32(p + 20, r.d.length, true);
    v.setUint32(p + 24, r.d.length, true);
    v.setUint16(p + 28, r.n.length, true);
    v.setUint32(p + 42, offs[i]!, true);
    out.set(r.n, p + 46);
    p += 46 + r.n.length;
  });
  v.setUint32(p, 0x06054b50, true);
  v.setUint16(p + 8, recs.length, true);
  v.setUint16(p + 10, recs.length, true);
  v.setUint32(p + 12, cdLen, true);
  v.setUint32(p + 16, cd, true);
  return out;
}

// Real name bytes from the JPN set's bonus bundle — Shift_JIS, UTF-8
// flag unset. The inner Mac archive and the mp3 leaf inside it.
const MACZIP_NAME = new Uint8Array([
  65, 81, 85, 65, 90, 79, 78, 69, 32, 148, 241, 148, 132, 149, 105,
  139, 108, 130, 223, 141, 135, 130, 237, 130, 185, 47, 65, 81, 85,
  65, 90, 79, 78, 69, 32, 131, 125, 131, 98, 131, 76, 131, 147, 131,
  116, 131, 66, 131, 98, 131, 86, 131, 133, 129, 105, 77, 65, 67,
  144, 234, 151, 112, 129, 106, 46, 122, 105, 112]);
const MP3_LEAF = new Uint8Array([
  65, 81, 85, 65, 90, 79, 78, 69, 32, 131, 125, 131, 98, 131, 76, 131,
  147, 131, 116, 131, 66, 131, 98, 131, 86, 131, 133, 129, 105, 77, 65,
  67, 144, 234, 151, 112, 129, 106, 47, 77, 97, 99, 105, 110, 102, 105,
  115, 104, 46, 109, 112, 51]);
const MP3_BYTES = new Uint8Array([0x49, 0x44, 0x33, 0x04, 1, 2, 3]); // ID3

const innerZip = buildZip([
  { name: MP3_LEAF, data: MP3_BYTES },
  { name: "dup.mp3", data: MP3_BYTES },
  { name: "sub/dup.mp3", data: MP3_BYTES },
  // A literal '#' in an entry name — must not break the URL's
  // fragment chain.
  { name: "hash#tag.mp3", data: MP3_BYTES },
]);
const outerZip = buildZip([
  { name: "dir/", data: new Uint8Array(0) },
  { name: "dir/Tamatama.fsh", data: new Uint8Array([1, 2, 3]) },
  { name: "dir/notreally.zip", data: enc.encode("not a zip") },
  { name: MACZIP_NAME, data: innerZip },
]);

// The legacy accessory format: length-prefixed records starting
// `22 00 25 00`, not the 9003 pack container (B-44).
const LEGACY_BLOB = new Uint8Array(
  [0x22, 0x00, 0x25, 0x00, 0, 0, 0, 0, 0, 0x25, 0x00, 0x08]);
const legacyZip = buildZip([
  { name: "FOSSIL1.ACC", data: LEGACY_BLOB }]);

/** A structurally valid pack carrying no chunks — isPack only. */
const PACK_BLOB = (() => {
  const d = new Uint8Array(0x104);
  new DataView(d.buffer).setUint32(0, 0x100, true); // magic
  new DataView(d.buffer).setUint32(4, 0x100, true); // empty dir
  return d;
})();
const mixedZip = buildZip([
  { name: "FOSSIL1.ACC", data: LEGACY_BLOB },
  { name: "ok.fsh", data: PACK_BLOB }]);

/** The US Deluxe II disc's InstallShield cabinet, in miniature: a
 * tank, an accessory, a backdrop, and a med no section takes. */
const BMP_BLOB = (() => {
  const d = new Uint8Array(54 + 1024 + 4);
  const v = new DataView(d.buffer);
  d[0] = 0x42; d[1] = 0x4d;
  v.setUint32(2, d.length, true); v.setUint32(10, 54 + 1024, true);
  v.setUint32(14, 40, true); v.setInt32(18, 2, true); v.setInt32(22, 2, true);
  v.setUint16(26, 1, true); v.setUint16(28, 8, true);
  return d;
})();
const cabinet = buildIs3([[0, "Eden.azn", PACK_BLOB, false],
                          [0, "Anchor rock.acc", PACK_BLOB, false],
                          [0, "Wall.bmp", BMP_BLOB, true],
                          [0, "AZ_water.med", PACK_BLOB, false]]);

/** The fetch stub the listing/install tests run against. Named so a
 * test that re-stubs fetch can put it back. */
const fetchStub = async (u: string | URL) => {
  const s = String(u);
  const zip = s.endsWith("legacy.zip") ? legacyZip
            : s.endsWith("mixed.zip") ? mixedZip
            : s.endsWith("/data.z") ? cabinet : null;
  if (zip)
    return { ok: true,
             arrayBuffer: async () =>
               zip.buffer.slice(zip.byteOffset,
                                zip.byteOffset + zip.byteLength) };
  if (s.endsWith(".zip"))
    return { ok: true,
             arrayBuffer: async () =>
               outerZip.buffer.slice(outerZip.byteOffset,
                                     outerZip.byteOffset +
                                       outerZip.byteLength) };
  return { ok: false, status: 404,
           text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) };
};
vi.stubGlobal("fetch", fetchStub);
afterAll(() => vi.unstubAllGlobals());

describe("archive.org nested collections", () => {
  it("lists sounds two zips deep and fish in subdirectories", async () => {
    const items = await listAddons();
    const sounds = items.filter((i) => i.section === "sounds");
    expect(sounds).toHaveLength(4);
    expect(sounds[0]!.inner).toBe("Macinfish");
    // Same-stem leaves in different subdirs must not alias — the
    // colliding one keeps its path-qualified name.
    expect(sounds.map((i) => i.inner).sort())
      .toEqual(["Macinfish", "dup", "hash#tag", "sub/dup"]);
    // zipUrl#innerMacZip#leaf — the entry chain is the identity.
    expect(sounds[0]!.url.split("#")).toHaveLength(3);
    expect(sounds[0]!.url).toContain(
      encodeURIComponent("AQUAZONE 非売品詰め合わせ.zip"));
    const fish = items.filter((i) => i.section === "fish");
    expect(fish.some((i) => i.inner === "Tamatama")).toBe(true);
    expect(fish.find((i) => i.inner === "Tamatama")!.url.split("#"))
      .toHaveLength(2);
  });

  it("survives a .zip-named entry that isn't a zip", async () => {
    // dir/notreally.zip matches `inside` but can't parse — it must be
    // skipped, not sink the collection's whole listing.
    const items = await listAddons();
    expect(items.filter((i) => i.section === "sounds")).toHaveLength(4);
  });

  it("round-trips an entry name containing a '#'", async () => {
    const items = await listAddons();
    const snd = items.find((i) => i.inner === "hash#tag")!;
    // The escaped name keeps the fragment chain at three parts.
    expect(snd.url.split("#")).toHaveLength(3);
    expect(snd.url).toContain("hash%23tag.mp3");
    const rs = await importAddon(snd.url);
    expect(rs[0]!.sounds).toEqual([{ name: "hash#tag", wav: MP3_BYTES }]);
  });

  it("keeps non-escaped names raw so stored URLs stay identical", () => {
    // The URL is the add-on's persisted identity — names without # or
    // % must mint the same string installs recorded before escaping.
    for (const raw of ["マッキンフィッシュ（MAC専用）.zip", "a b.mp3",
                       "dup.mp3"]) {
      expect(fragEncode(raw)).toBe(raw);
      expect(fragDecode(raw)).toBe(raw);
    }
    // Round-trips through the escape.
    expect(fragEncode("a#b.mp3")).toBe("a%23b.mp3");
    expect(fragDecode("a%23b.mp3")).toBe("a#b.mp3");
    // A literal %23 encodes to %2523 and back — order matters.
    expect(fragEncode("a%23b.mp3")).toBe("a%2523b.mp3");
    expect(fragDecode("a%2523b.mp3")).toBe("a%23b.mp3");
  });

  it("imports the nested mp3 as a sound record", async () => {
    const items = await listAddons();
    const snd = items.find((i) => i.section === "sounds")!;
    const rs = await importAddon(snd.url);
    expect(rs).toHaveLength(1);
    expect(rs[0]!.sounds).toEqual([{ name: "Macinfish", wav: MP3_BYTES }]);
  });

  it("lists the US disc's cabinet by section and reads its members",
     async () => {
    const items = (await listAddons()).filter((i) => i.url.includes("data.z"));
    // In section order; the med has no section, so it isn't listed.
    expect(items.map((i) => [i.section, i.inner])).toEqual([
      ["accessories", "Anchor rock"], ["backgrounds", "Wall"],
      ["tanks", "Eden"]]);
    const eden = items.find((i) => i.inner === "Eden")!;
    expect(eden.url).toBe("https://archive.org/download/" +
      "aquazonewithguppiesandaddons/AQUAZONE.iso/Win/Items/data.z" +
      "#Items/Eden.azn");
    // The member comes back as the add-on, on install and restore.
    expect((await importAddon(eden.url)).map((r) => r.entry))
      .toEqual(["Items/Eden.azn"]);
    await expect(importAddon(eden.url.replace("Eden", "Gone")))
      .rejects.toThrow("entry missing");
  });

  it("a zip of only legacy-format accessories reads as unreadable",
     async () => {
    await expect(importAddon(
      "https://archive.org/download/x/legacy.zip"))
      .rejects.toThrow("unreadable legacy pack");
  });

  it("a legacy entry inside a readable zip doesn't block the rest",
     async () => {
    await expect(importAddon(
      "https://archive.org/download/x/mixed.zip"))
      .resolves.toHaveLength(1); // the real pack, legacy skipped
  });

  it("delivers each collection's items before the whole list resolves",
     async () => {
    // Progressive listing: the panel shows rows per landed collection
    // rather than waiting on the slowest one.
    const batches: Importable[][] = [];
    let resolved = false;
    const p = listAddons(undefined, (items) => {
      expect(resolved).toBe(false); // fires before the promise settles
      batches.push(items);
    }).then((items) => { resolved = true; return items; });
    const items = await p;
    expect(batches.length).toBeGreaterThan(0);
    expect(batches.flat().map((i) => i.url).sort())
      .toEqual(items.map((i) => i.url).sort());
    // Every delivered item carries its collection's section.
    expect(batches.flat().every((i) => i.section !== "")).toBe(true);
  });

  it("keeps the listing when the progressive callback throws", async () => {
    // A throwing UI callback must not reject Promise.all — that would
    // void every collection's items and masquerade as a fetch failure.
    let calls = 0;
    const items = await listAddons(undefined, () => {
      // Throw on every call: a regression that swallows the callback
      // inside the fetch try must void every collection, not just the
      // first — a single throw could miss that.
      calls++;
      throw new Error("ui bug");
    });
    expect(calls).toBeGreaterThan(0);
    expect(items.length).toBeGreaterThan(0);
    expect(items.some((i) => i.section === "sounds")).toBe(true);
  });

  it("keeps the listing when the callback returns a rejecting thenable",
     async () => {
    // A void-typed callback can still hand back a rejected promise at
    // runtime; a custom thenable covers the non-native-Promise case.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const items = await listAddons(undefined, () => ({
      then: (_ok: unknown, err: (e: unknown) => void) =>
        err(new Error("async ui bug")),
    }) as unknown as void);
    // Flush so a genuine unhandled rejection would have fired.
    await new Promise((r) => setTimeout(r, 0));
    expect(items.length).toBeGreaterThan(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("qualifySoundItemName", () => {
  const rec = (name: string) => ({ name, wav: new Uint8Array(4) });

  it("renames an audio record to a path-qualified inner", () => {
    // The listing disambiguated "dup" to "sub/dup" — the record must
    // carry that identity or a separately-installed sibling aliases it.
    const rs = qualifySoundItemName([rec("dup")], "sub/dup");
    expect(rs.map((r) => r.name)).toEqual(["sub/dup"]);
  });

  it("renames a numeric-suffix inner the same way", () => {
    const rs = qualifySoundItemName([rec("dup")], "dup (2)");
    expect(rs.map((r) => r.name)).toEqual(["dup (2)"]);
  });

  it("leaves unqualified names and fork records alone", () => {
    expect(qualifySoundItemName([rec("Macinfish")], "Macinfish")
      .map((r) => r.name)).toEqual(["Macinfish"]);
    // 'snd ' record names come from the resource, not the filename.
    expect(qualifySoundItemName([rec("tap"), rec("bloop")], "sounds")
      .map((r) => r.name)).toEqual(["tap", "bloop"]);
  });

  it("keeps fork record names under a path-qualified inner", () => {
    expect(qualifySoundItemName([rec("tap"), rec("bloop")], "sub/sounds")
      .map((r) => r.name)).toEqual(["tap", "bloop"]);
  });

  it("qualifies only the record matching the leaf stem", () => {
    // Mixed batch: the leaf-stem record takes the item identity while
    // a sibling 'snd ' record keeps its own name.
    expect(qualifySoundItemName([rec("dup"), rec("tap")], "dup (2)")
      .map((r) => r.name)).toEqual(["dup (2)", "tap"]);
    // Qualifier + extension both strip before the stem compare.
    expect(qualifySoundItemName([rec("dup")], "dup (2).mp3")
      .map((r) => r.name)).toEqual(["dup (2).mp3"]);
  });
});

describe("recordAddon", () => {
  const it0 = (url: string): Importable =>
    ({ url, inner: url, section: "sounds" }) as Importable;
  it("adds a new install and merges later sound names into it", () => {
    const list: Importable[] = [];
    expect(recordAddon(list, it0("a.zip"), ["x"], "install")).toBe(true);
    expect(recordAddon(list, it0("a.zip"), ["x", "y"], "install")).toBe(true);
    expect(list).toHaveLength(1);
    expect(list[0]!.sounds).toEqual(["x", "y"]);
  });
  it("lets a restore refresh a record but never re-add a removed one", () => {
    const list: Importable[] = [{ ...it0("a.zip"), sounds: ["x"] }];
    expect(recordAddon(list, it0("a.zip"), ["y"], "refresh")).toBe(true);
    expect(list[0]!.sounds).toEqual(["x", "y"]);
    // Removed while its restore was downloading: it stays removed.
    expect(recordAddon(list, it0("gone.zip"), ["z"], "refresh")).toBe(false);
    expect(list).toHaveLength(1);
  });
  it("counts Add Again copies on decor sections only", () => {
    const plant = (url: string): Importable =>
      ({ url, inner: url, section: "plants" });
    const list: Importable[] = [];
    recordAddon(list, plant("a.plt"), [], "install");
    recordAddon(list, plant("a.plt"), [], "install");
    recordAddon(list, plant("a.plt"), [], "install");
    expect(list[0]!.copies).toBe(3);
    // A restore refreshes the record — it isn't another copy.
    recordAddon(list, plant("a.plt"), [], "refresh");
    expect(list[0]!.copies).toBe(3);
    // Fish and sound packs never carry a count.
    recordAddon(list, it0("s.rez"), [], "install");
    recordAddon(list, it0("s.rez"), [], "install");
    expect(list[1]!.copies).toBeUndefined();
  });
  it("strips a caller-supplied copies field on first install", () => {
    const list: Importable[] = [];
    recordAddon(list, { url: "a.plt", inner: "a.plt",
                        section: "plants", copies: 99 }, [], "install");
    expect(list[0]!.copies).toBeUndefined();
  });
  it("strips caller-supplied places on first install", () => {
    // The tank places a new copy by free floor, not by a bus message.
    const list: Importable[] = [];
    recordAddon(list, { url: "a.plt", inner: "a.plt", section: "plants",
                        places: [1, 2, 3] }, [], "install");
    expect(list[0]!.places).toBeUndefined();
  });
  it("keeps saved places through Add Again and a restore", () => {
    const plant: Importable = { url: "a.plt", inner: "a.plt",
                                section: "plants" };
    const list: Importable[] = [{ ...plant, copies: 2, places: [40, 200] }];
    recordAddon(list, { ...plant, places: [9] }, [], "install");
    expect(list[0]!.copies).toBe(3);
    expect(list[0]!.places).toEqual([40, 200]);
    recordAddon(list, plant, [], "refresh");
    expect(list[0]!.places).toEqual([40, 200]);
  });
  it("caps the copy count and clamps corrupt values", () => {
    const plant = (url: string): Importable =>
      ({ url, inner: url, section: "plants" });
    const list: Importable[] = [];
    for (let i = 0; i < DECOR_COPIES_MAX + 2; i++)
      recordAddon(list, plant("a.plt"), [], "install");
    expect(list[0]!.copies).toBe(DECOR_COPIES_MAX);
    // A corrupt persisted count can't grow the record past the cap.
    list[0]!.copies = -7;
    recordAddon(list, plant("a.plt"), [], "install");
    expect(list[0]!.copies).toBe(2);
  });
});

describe("decorCopyRoom", () => {
  it("counts placed copies by pack and floors at zero", () => {
    const decors = Array.from({ length: DECOR_COPIES_MAX },
                              () => ({ pack: "p.plt" }));
    expect(decorCopyRoom(decors, "p.plt")).toBe(0);
    expect(decorCopyRoom(decors, "other.plt")).toBe(DECOR_COPIES_MAX);
    expect(decorCopyRoom([{ pack: "p.plt" }], "p.plt"))
      .toBe(DECOR_COPIES_MAX - 1);
    // More placed than the cap can't go negative.
    expect(decorCopyRoom([...decors, { pack: "p.plt" }], "p.plt"))
      .toBe(0);
  });
});

describe("decorRefusal", () => {
  const full = Array.from({ length: DECOR_COPIES_MAX },
                          () => ({ pack: "p.plt" }));
  it("refuses another copy once the pack fills its cap", () => {
    expect(decorRefusal(full, { section: "plants", url: "p.plt" }))
      .toBe(`This plant is already in the tank ${DECOR_COPIES_MAX} times.`);
    expect(decorRefusal(full, { section: "accessories", url: "p.plt" }))
      .toBe(`This accessory is already in the tank ${DECOR_COPIES_MAX} times.`);
  });
  it("lets a copy in while there is room, or for another pack", () => {
    expect(decorRefusal(full.slice(1), { section: "plants", url: "p.plt" }))
      .toBeNull();
    expect(decorRefusal(full, { section: "plants", url: "other.plt" }))
      .toBeNull();
  });
  it("leaves the other sections alone", () => {
    // A backdrop or gravel replaces the last one; nothing piles up.
    for (const section of ["fish", "gravel", "backgrounds", "sounds"])
      expect(decorRefusal(full, { section, url: "p.plt" })).toBeNull();
  });
});

describe("isListed", () => {
  const it0 = (url: string): Importable =>
    ({ url, inner: url, section: "fish" }) as Importable;
  it("tells a still-installed add-on from one removed since", () => {
    // Removed (or the tank emptied) while its restore or retry was
    // pending: the restore must not bring it back.
    const list = [it0("b.zip"), it0("a.zip")];
    expect(isListed(list, it0("a.zip"))).toBe(true);
    expect(isListed(list, it0("gone.zip"))).toBe(false);
    expect(isListed([], it0("a.zip"))).toBe(false);
  });
});

describe("orphanedSounds", () => {
  const addon = (url: string, sounds?: string[]): Importable =>
    ({ section: "sounds", inner: url, url, ...(sounds ? { sounds } : {}) });
  it("returns names only the leaving add-ons owned", () => {
    expect(orphanedSounds(
      [addon("a.zip", ["tap", "drop"])], [addon("b.zip", ["aqua"])]))
      .toEqual(["tap", "drop"]);
  });
  it("keeps a name a surviving add-on still claims", () => {
    // Two add-ons can ship a same-named record — the survivor's copy
    // is the one in the store, so the name must not be dropped.
    expect(orphanedSounds(
      [addon("a.zip", ["bubbles"])], [addon("b.zip", ["bubbles"])]))
      .toEqual([]);
  });
  it("treats add-ons without recorded sounds as contributing none", () => {
    expect(orphanedSounds([addon("a.zip")], [addon("b.zip")]))
      .toEqual([]);
  });
  it("keeps everything when the leaving add-on still sits in rest", () => {
    // Pins the caller contract: `rest` must already exclude `gone`,
    // otherwise removeAddon silently drops nothing.
    const a = addon("a.zip", ["tap"]);
    expect(orphanedSounds([a], [a, addon("b.zip")])).toEqual([]);
  });
});

describe("browserGeometry", () => {
  it("splits the Import Add-ons window on whole pixels", () => {
    // The 621 x 441 window's content box: 46% would be 284.28.
    expect(browserGeometry(618, 418)).toEqual({ listW: 284, previewH: 180 });
  });
  it("gives the preview's height to the text under it first", () => {
    // 150px of detail column: 55% is 82, but the text needs 99.
    expect(browserGeometry(560, 240)).toEqual({ listW: 257, previewH: 51 });
  });
  it("drops a preview too short to be worth a well", () => {
    expect(browserGeometry(560, 220).previewH).toBeNull();
  });
});

// A sheet stub: meta enough for pickSwimSheet, frame() returning one
// cell that is either opaque or blank — the drawable test's whole world.
const fakeSheet = (opaque: boolean): SpriteSheet => ({
  meta: { image: "", groups: 1, framesPerGroup: 1, cellW: 4, cellH: 4,
          dims: [[0, 0, 4, 4]] },
  frame: () => ({ w: 4, h: 4, palette: [] as [number, number, number][],
                  idx: new Uint8Array([opaque ? 1 : 0, 0, 0, 0, 0, 0, 0,
                                       0, 0, 0, 0, 0, 0, 0, 0, 0]) }),
} as unknown as SpriteSheet);
const fakeImage = (w: number, h: number): IndexedImage =>
  ({ w, h, palette: [] as [number, number, number][],
     idx: new Uint8Array(w * h) });
const res = (over: Partial<PackResult>): PackResult =>
  ({ entry: "e", sheets: new Map(), images: new Map(), sounds: [],
     ...over });

describe("usablePacks", () => {
  it("rejects a fish pack whose sheets can't draw", () => {
    const rs = [res({ sheets: new Map([["s", fakeSheet(false)]]) })];
    expect(usablePacks(rs, "fish")).toEqual([]);
    expect(usableProblem("fish")).toBe("no drawable fish inside");
  });
  it("keeps a fish pack with a drawable sheet", () => {
    const rs = [res({ sheets: new Map([["s", fakeSheet(true)]]) })];
    expect(usablePacks(rs, "fish")).toEqual(rs);
  });
  it("rejects a gravel add-on with no strip-shaped image", () => {
    const rs = [res({ images: new Map([["i", fakeImage(100, 50)]]) })];
    expect(usablePacks(rs, "gravel")).toEqual([]);
    expect(usableProblem("gravel")).toBe("no gravel art inside");
  });
  it("keeps gravel art that fits the strip", () => {
    const rs = [res({ images: new Map([["i", fakeImage(320, 60)]]) })];
    expect(usablePacks(rs, "gravel")).toEqual(rs);
  });
  it("doesn't count a fish pack's portraits as usable art", () => {
    const rs = [res({ images: new Map([["i", fakeImage(320, 200)]]) })];
    expect(usablePacks(rs, "fish")).toEqual([]);
  });
  it("rejects a backdrop too small to read as a scene", () => {
    // An icon-sized image in a "backgrounds" pack would install
    // successfully and change nothing — same dead end as blank fish.
    const rs = [res({ images: new Map([["i", fakeImage(100, 50)]]) })];
    expect(usablePacks(rs, "backgrounds")).toEqual([]);
    expect(usablePacks(rs, "tanks")).toEqual([]);
  });
  it("keeps a scene-sized backdrop", () => {
    const rs = [res({ images: new Map([["i", fakeImage(320, 200)]]) })];
    expect(usablePacks(rs, "backgrounds")).toEqual(rs);
  });
  it("counts a gravel strip a backgrounds pack would still install", () => {
    // pickBackdrop picks gravel art out of the same image set — a pack
    // with only a strip puts gravel in the tank, not a dead install.
    const rs = [res({ images: new Map([["i", fakeImage(320, 60)]]) })];
    expect(usablePacks(rs, "backgrounds")).toEqual(rs);
    expect(usablePacks(rs, "tanks")).toEqual(rs);
  });
  it("counts decor art for plants and accessories", () => {
    const art = fakeImage(40, 30);
    art.idx.fill(1); // 1 keys transparent at the corners...
    art.idx[15 * 40 + 20] = 7; // ...with a non-key pixel inside
    const rs = [res({ images: new Map([["i", art]]) })];
    expect(usablePacks(rs, "plants")).toEqual(rs);
    expect(usablePacks(rs, "accessories")).toEqual(rs);
  });
  it("rejects decor that is nothing but its transparent key", () => {
    const rs = [res({ images: new Map([["i", fakeImage(40, 30)]]) })];
    expect(usablePacks(rs, "plants")).toEqual([]);
    expect(usablePacks(rs, "accessories")).toEqual([]);
  });
  it("doesn't count sheets a non-fish section can't render", () => {
    // handleSheets only registers art for fish — sheets in a decor or
    // backdrop pack install nothing, so they must not pass validation.
    const rs = [res({ sheets: new Map([["s", fakeSheet(true)]]) })];
    expect(usablePacks(rs, "plants")).toEqual([]);
    expect(usablePacks(rs, "backgrounds")).toEqual([]);
  });
  it("counts sounds for any section", () => {
    const rs = [res({ sounds: [{ name: "a", wav: new Uint8Array(1) }] })];
    expect(usablePacks(rs, "fish")).toEqual(rs);
    expect(usablePacks(rs, "gravel")).toEqual(rs);
  });
  it("names the missing piece for scenery sections", () => {
    expect(usablePacks([res({})], "backgrounds")).toEqual([]);
    expect(usableProblem("backgrounds")).toBe("no scenery art inside");
    expect(usableProblem("tanks")).toBe("no scenery art inside");
    expect(usableProblem("plants")).toBe("no decor art inside");
    expect(usableProblem("accessories")).toBe("no decor art inside");
  });
});

describe("loadProblem", () => {
  it("names the HTTP status instead of the whole URL", () => {
    expect(loadProblem(new Error(
      "https://archive.org/download/x/y.zip: 404")))
      .toBe("archive.org answered with error 404.");
  });
  it("explains a download without an add-on", () => {
    expect(loadProblem(new Error("unreadable legacy pack")))
      .toContain("can't read");
    expect(loadProblem(new Error("no pack inside")))
      .toBe("The download has no add-on in it.");
  });
  it("falls back to the connection for network failures", () => {
    expect(loadProblem(new TypeError("Failed to fetch")))
      .toBe("Check the connection and try again.");
  });
  it("says plainly when a download is too big", () => {
    expect(loadProblem(new Error(
      "https://archive.org/download/x/y.zip: too large (over 10 bytes)")))
      .toBe("The download is too big for Finsical.");
  });
});

describe("transientFailure", () => {
  it("treats HTTP, empty, missing-entry and network errors as retriable", () => {
    expect(transientFailure(new Error("https://a/b.zip: 503"))).toBe(true);
    expect(transientFailure(new Error("https://a/b.zip: empty"))).toBe(true);
    expect(transientFailure(new Error("https://a/b.zip: entry missing")))
      .toBe(true);
    expect(transientFailure(new TypeError("Failed to fetch"))).toBe(true);
    expect(transientFailure(new Error("The user aborted a request.")))
      .toBe(true);
  });
  it("treats decode and validation failures as final", () => {
    expect(transientFailure(new Error("no pack inside"))).toBe(false);
    expect(transientFailure(new Error("png: bad signature"))).toBe(false);
    expect(transientFailure(new Error("bad pack format 9"))).toBe(false);
  });
  it("treats an over-cap download as final, not a hiccup", () => {
    expect(transientFailure(new Error(
      "https://a/b.zip: too large (over 4096 bytes)"))).toBe(false);
  });
});

describe("readBody byte cap", () => {
  /** A Response-shaped stub whose reader yields `chunks` chunks of
   * `size` bytes; `cancelled` reports whether cancel() ran. */
  function fakeResponse(chunks: number, size: number,
                        contentLength: string | null = null,
                        stream = true) {
    let i = 0, cancelled = false;
    const reader = {
      read: async () => i++ < chunks
        ? { done: false, value: new Uint8Array(size).fill(1) }
        : { done: true, value: undefined },
      cancel: async () => { cancelled = true; },
    };
    const r = {
      body: stream ? { getReader: () => reader } : null,
      headers: { get: (k: string) =>
        k === "content-length" ? contentLength : null },
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as Response;
    return { r, cancelled: () => cancelled };
  }

  it("caps the running total and cancels the reader", async () => {
    const { r, cancelled } = fakeResponse(100, 1024); // 100 KB offered
    await expect(readBody("https://a.test/f.zip", r, () => {}, 4096))
      .rejects.toThrow(/: too large/);
    expect(cancelled()).toBe(true);
  });

  it("returns an under-cap body whole and kicks per chunk", async () => {
    const { r } = fakeResponse(3, 1024);
    let kicks = 0;
    const out = await readBody("https://a.test/f.zip", r, () => { kicks++; },
                               4096);
    expect(out.length).toBe(3072);
    expect(kicks).toBe(3);
  });

  it("pre-checks a declared Content-Length when there is no stream", async () => {
    const { r } = fakeResponse(0, 0, "999999", false);
    await expect(readBody("https://a.test/f.zip", r, () => {}, 10))
      .rejects.toThrow(/: too large/);
  });

  it("reads a body-less response under the cap", async () => {
    const r = {
      body: null,
      headers: { get: () => null },
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    } as unknown as Response;
    const out = await readBody("https://a.test/f.zip", r, () => {}, 10);
    expect([...out]).toEqual([1, 2, 3]);
  });
});

describe("archive entry budget", () => {
  const budgetZip = () => {
    const zip = buildZip([
      { name: "a.fsh", data: PACK_BLOB },
      { name: "b.fsh", data: PACK_BLOB },
      { name: "c.fsh", data: PACK_BLOB },
    ]);
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      arrayBuffer: async () =>
        zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength),
    }));
  };

  it("reads every pack entry while the budget lasts", async () => {
    budgetZip();
    const url = "https://archive.org/download/test/budget1.zip";
    const packs = await fetchInnerBlobs(url, PACK_BLOB.length * 3);
    expect(packs.map((p) => p.name)).toEqual(["a.fsh", "b.fsh", "c.fsh"]);
    vi.stubGlobal("fetch", fetchStub);
  });

  it("refuses the archive once the budget is spent, saying how many " +
     "packs were left out", async () => {
    budgetZip();
    const url = "https://archive.org/download/test/budget1.zip";
    // One entry's worth of budget: a.fsh reads, then the budget is
    // spent with b.fsh and c.fsh unread — the whole archive is refused,
    // not silently cut to a subset, and the error names the two.
    await expect(fetchInnerBlobs(url, PACK_BLOB.length))
      .rejects.toThrow(/: too large \(archive entries over \d+ bytes; 2 more packs left out\)/);
    vi.stubGlobal("fetch", fetchStub);
  });

  it("the panel message carries the left-out count", () => {
    expect(installProblem(new Error(
      "https://archive.org/download/x/y.zip: too large " +
      "(archive entries over 536870912 bytes; 2 more packs left out)")))
      .toBe("The download is too big for Finsical — 2 packs in it left out.");
    expect(installProblem(new Error(
      "https://archive.org/download/x/y.zip: too large " +
      "(archive entries over 536870912 bytes; 1 more pack left out)")))
      .toBe("The download is too big for Finsical — 1 pack in it left out.");
  });
});

describe("installProblem", () => {
  it("explains archive.org failures in one line", () => {
    expect(installProblem(new Error(
      "https://archive.org/download/x/y.zip: 404")))
      .toBe("archive.org answered with error 404.");
    expect(installProblem(new Error("no pack inside")))
      .toBe("The download has no add-on in it.");
  });
  it("explains add-ons whose format Finsical can't read", () => {
    expect(installProblem(new Error("unreadable legacy pack")))
      .toBe("Finsical can't read this add-on yet.");
    expect(installProblem(new Error("unreadable picture")))
      .toBe("Finsical can't read this add-on's pictures.");
  });
  it("passes the tank's own messages through untouched", () => {
    expect(installProblem(
      new Error("cancelled — the tank was emptied mid-install")))
      .toBe("cancelled — the tank was emptied mid-install");
    expect(installProblem(
      new Error("cancelled — the add-on was removed mid-install")))
      .toBe("cancelled — the add-on was removed mid-install");
    expect(installProblem(new Error("png: bad signature")))
      .toBe("png: bad signature");
    expect(installProblem("The tank already has 12 fish."))
      .toBe("The tank already has 12 fish.");
  });
});

describe("installCancelReason", () => {
  it("returns null when nothing changed", () => {
    expect(installCancelReason({ epoch: 0, gen: 0 },
                               { epoch: 0, gen: 0 })).toBeNull();
    expect(installCancelReason({ epoch: 3, gen: 7 },
                               { epoch: 3, gen: 7 })).toBeNull();
  });

  it("reports the tank emptied when the epoch changed", () => {
    expect(installCancelReason({ epoch: 0, gen: 0 },
                               { epoch: 1, gen: 0 }))
      .toBe("cancelled — the tank was emptied mid-install");
  });

  it("reports the add-on removed when its generation changed", () => {
    expect(installCancelReason({ epoch: 0, gen: 0 },
                               { epoch: 0, gen: 1 }))
      .toBe("cancelled — the add-on was removed mid-install");
  });

  it("reports the tank emptied first when both changed", () => {
    // Empty Tank bumps every add-on's generation through removeAddon;
    // the tank-wide message is the more useful one.
    expect(installCancelReason({ epoch: 0, gen: 0 },
                               { epoch: 1, gen: 1 }))
      .toBe("cancelled — the tank was emptied mid-install");
  });

  it("ignores another add-on's generation change", () => {
    // The generation is per-URL: removing add-on B must not cancel
    // add-on A's in-flight install.
    expect(installCancelReason({ epoch: 0, gen: 5 },
                               { epoch: 0, gen: 5 })).toBeNull();
  });
});

describe("isSavedAddon", () => {
  it("accepts the records recordAddon saves", () => {
    // The launch path once demanded plain URL strings here, so every
    // tank with an add-on loaded as a fresh default tank.
    const list: Importable[] = [];
    recordAddon(list, { url: "https://archive.org/a.zip", inner: "a",
                        section: "sounds" }, ["plip"], "install");
    recordAddon(list, { url: "https://archive.org/b.zip", inner: "b",
                        section: "plants" }, [], "install");
    recordAddon(list, { url: "https://archive.org/b.zip", inner: "b",
                        section: "plants" }, [], "install");
    const saved: unknown[] = JSON.parse(JSON.stringify(list));
    expect(saved.every(isSavedAddon)).toBe(true);
  });

  it("rejects records the restore path can't use", () => {
    const ok = { url: "u", inner: "i", section: "fish" };
    for (const bad of [null, "u", 3, [], { ...ok, url: "" },
                       { ...ok, url: 7 }, { ...ok, inner: undefined },
                       { ...ok, section: "boats" },
                       { ...ok, sounds: "plip" },
                       { ...ok, sounds: [1] }])
      expect(isSavedAddon(bad)).toBe(false);
    expect(isSavedAddon(ok)).toBe(true);
    expect(isSavedAddon({ ...ok, section: "" })).toBe(true);
    expect(isSavedAddon({ ...ok, sounds: [] })).toBe(true);
  });
});

describe("chooseStartSection", () => {
  it("keeps the saved section once it has arrived", () => {
    expect(chooseStartSection("sounds", ["fish", "sounds"])).toBe("sounds");
  });

  it("shows the first arrived section until the saved one does", () => {
    expect(chooseStartSection("sounds", ["fish"])).toBe("fish");
    expect(chooseStartSection(null, ["fish", "sounds"])).toBe("fish");
  });
});

describe("rememberSection", () => {
  it("writes the user's pick through the injected store", () => {
    let wrote: string | null = null;
    rememberSection("sounds", {
      get: () => null, set: (s) => { wrote = s; },
    });
    expect(wrote).toBe("sounds");
  });
});

describe("isArchiveUrl", () => {
  it("accepts the site and its node mirrors over https", () => {
    expect(isArchiveUrl("https://archive.org/download/x/y.zip")).toBe(true);
    expect(isArchiveUrl("https://ia801504.us.archive.org/download/x/y.zip"))
      .toBe(true);
  });

  it("rejects other hosts, schemes, lookalikes and non-strings", () => {
    for (const bad of [
      "http://archive.org/x", "https://evilarchive.org/x",
      "https://archive.org@evil.com/x", "https://archive.org:8443/x",
      "https://archive.org.evil.com/x", "https://example.com/x",
      "https://notarchive.org/x", null, 7, "", undefined,
    ])
      expect(isArchiveUrl(bad),
             `isArchiveUrl(${JSON.stringify(bad)}) should be rejected`)
        .toBe(false);
  });
});
