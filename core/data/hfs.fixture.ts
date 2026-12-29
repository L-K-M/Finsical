// Test fixtures: build small invented HFS volumes (Apple partition map,
// MDB, catalog B*-tree, extents overflow B*-tree), laid out per Inside
// Macintosh: Files ch. 2 / Inside Macintosh: Devices. Nothing here is
// copied from any existing implementation — the layouts are the published
// format. Shared by core/data/hfs.test.ts. No game data: all file
// contents are invented.

export const BLOCK = 512;

/** Mac Roman high-byte table for the characters test names use (the
 *  canonical Apple mapping); ASCII passes through, rest become '?'. */
const HIGH: Record<string, number> = {
  "à": 0x85, "á": 0x87, "â": 0x88, "ä": 0x8a, "å": 0x8c, "ç": 0x8d,
  "é": 0x8e, "ê": 0x90, "ë": 0x91, "í": 0x92, "î": 0x93, "ï": 0x94,
  "ì": 0x95, "ñ": 0x96, "ó": 0x97, "ò": 0x98, "ô": 0x99, "ö": 0x9a,
  "õ": 0x9d, "ù": 0x9c, "ú": 0x9e, "û": 0x9f, "ü": 0xa0, "ß": 0xa7,
  "É": 0x83, "Ä": 0x80, "Ö": 0x85, "Ü": 0x86, "Ñ": 0xa5,
};

export function macRomanEncode(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    out[i] = code < 128 ? code : (HIGH[s[i]!] ?? 0x3f);
  }
  return out;
}

export interface FixtureFile {
  /** Path with "/" separators, e.g. "Items/Étoile.pct". */
  path: string;
  data?: Uint8Array;
  rsrc?: Uint8Array;
  /** Write the catalog record with key length 0 (a deleted file). */
  deleted?: boolean;
  /** Force the data fork into this many extents, with gaps between
   *  them (non-contiguous), so the extents overflow B*-tree is used
   *  past three extents. */
  scatterExtents?: number;
  /** Place the data fork's first extent at this allocation block
   *  (for sparse big images). */
  atBlock?: number;
}

export interface HfsImage {
  readonly size: number;
  /** [offset, bytes] pieces; everything else reads as zero. */
  readonly chunks: [number, Uint8Array][];
}

/** Assemble the pieces into one array (small images only). */
export function toBytes(img: HfsImage): Uint8Array {
  const out = new Uint8Array(img.size);
  for (const [off, b] of img.chunks) out.set(b, off);
  return out;
}

const u16 = (n: number): Uint8Array => {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n & 0xffff, false);
  return b;
};
const u32 = (n: number): Uint8Array => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0, false);
  return b;
};
const cat = (...ps: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(ps.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of ps) { out.set(p, o); o += p.length; }
  return out;
};
const pascal = (s: string, width: number): Uint8Array => {
  const enc = macRomanEncode(s);
  const out = new Uint8Array(width);
  out[0] = Math.min(enc.length, width - 1);
  out.set(enc.subarray(0, out[0]!), 1);
  return out;
};
const zeros = (n: number): Uint8Array => new Uint8Array(n);

/** A B*-tree node under construction (512 bytes). */
class NodeBuilder {
  buf = new Uint8Array(BLOCK);
  recs: { off: number; bytes: Uint8Array }[] = [];
  end = 14;
  constructor(readonly kind: number, public height: number,
              public flink: number, public blink: number) {
    const v = new DataView(this.buf.buffer);
    v.setUint32(0, flink >>> 0, false);
    v.setUint32(4, blink >>> 0, false);
    this.buf[8] = kind & 0xff;
    this.buf[9] = height & 0xff;
  }
  add(bytes: Uint8Array): void {
    if (this.end & 1) this.end++; // records start on a word boundary
    this.recs.push({ off: this.end, bytes });
    this.end += bytes.length;
    new DataView(this.buf.buffer).setUint16(10, this.recs.length, false);
  }
  finish(): Uint8Array {
    for (const r of this.recs) this.buf.set(r.bytes, r.off);
    const v = new DataView(this.buf.buffer);
    const offs: number[] = this.recs.map((r) => r.off);
    offs.push(this.end);
    for (let i = 0; i < offs.length; i++)
      v.setUint16(BLOCK - 2 * (i + 1), offs[i]!, false);
    return this.buf;
  }
}

/** Catalog key (leaf form): keyLen + resrv + parID + nameLen + name.
 *  A deleted record zeroes only the key length; the name stays, as in
 *  a real volume. */
function catKey(parId: number, name: string, deleted: boolean): Uint8Array {
  const enc = macRomanEncode(name);
  return cat(Uint8Array.of(deleted ? 0 : 6 + enc.length, 0), u32(parId),
             Uint8Array.of(enc.length), enc);
}

/** File record data (102 bytes, per the published layout). */
function fileRecord(cnid: number, dataExt: [number, number][],
                    dataLen: number, dataPhys: number,
                    rsrcExt: [number, number][], rsrcLen: number,
                    rsrcPhys: number): Uint8Array {
  const b = new Uint8Array(102);
  const v = new DataView(b.buffer);
  b[0] = 2; // cdrFilRec
  v.setUint32(20, cnid, false);
  v.setUint16(24, dataExt[0]?.[0] ?? 0, false);
  v.setUint32(26, dataLen, false);
  v.setUint32(30, dataPhys, false);
  v.setUint16(34, rsrcExt[0]?.[0] ?? 0, false);
  v.setUint32(36, rsrcLen, false);
  v.setUint32(40, rsrcPhys, false);
  for (let i = 0; i < 3; i++) {
    v.setUint16(74 + i * 4, dataExt[i]?.[0] ?? 0, false);
    v.setUint16(74 + i * 4 + 2, dataExt[i]?.[1] ?? 0, false);
    v.setUint16(86 + i * 4, rsrcExt[i]?.[0] ?? 0, false);
    v.setUint16(86 + i * 4 + 2, rsrcExt[i]?.[1] ?? 0, false);
  }
  return b;
}

/** Directory record data (70 bytes). */
function dirRecord(cnid: number): Uint8Array {
  const b = new Uint8Array(70);
  new DataView(b.buffer).setUint32(6, cnid, false);
  b[0] = 1; // cdrDirRec
  return b;
}

/** Thread record data (46 bytes). */
function threadRecord(type: number, parId: number, name: string):
    Uint8Array {
  const enc = macRomanEncode(name);
  const b = new Uint8Array(46);
  const v = new DataView(b.buffer);
  b[0] = type;
  v.setUint32(10, parId, false);
  b[14] = enc.length;
  b.set(enc, 15);
  return b;
}

/** Extents overflow key (8 bytes). */
function extKey(forkType: number, fileId: number, fabn: number):
    Uint8Array {
  return cat(Uint8Array.of(7, forkType & 0xff), u32(fileId), u16(fabn));
}

/** Extents overflow record data: 3 extents (12 bytes). */
function extData(exts: [number, number][]): Uint8Array {
  const b = new Uint8Array(12);
  const v = new DataView(b.buffer);
  for (let i = 0; i < 3; i++) {
    v.setUint16(i * 4, exts[i]?.[0] ?? 0, false);
    v.setUint16(i * 4 + 2, exts[i]?.[1] ?? 0, false);
  }
  return b;
}

export interface BuildOptions {
  name?: string;
  /** Allocation block size; default 512. A big sparse image needs more
   *  (allocation block counts are u16). */
  allocBlk?: number;
  /** Total allocation blocks; default: just enough. */
  volumeBlocks?: number;
  /** Image byte size when bigger than the volume (sparse tail). */
  imageSize?: number;
}

interface Plan {
  name: string; cnid: number; parent: number; isDir: boolean;
  file?: FixtureFile;
  dataExt?: [number, number][]; dataLen: number; dataPhys: number;
  rsrcExt?: [number, number][]; rsrcLen: number; rsrcPhys: number;
}

/** Build an invented HFS image holding the given files. */
export function buildHfsImage(files: FixtureFile[],
                              opts: BuildOptions = {}): HfsImage {
  const blockSize = opts.allocBlk ?? BLOCK;
  const partStart = 4; // blocks 0-3: driver descriptor + partition map

  // --- plan the directory tree --------------------------------------
  const nodes: Plan[] = [];
  let nextCnid = 3;
  const dirCnid = new Map<string, number>([["", 2]]);
  for (const f of files) {
    const parts = f.path.split("/");
    let prefix = "", parent = 2;
    for (let i = 0; i < parts.length - 1; i++) {
      const dirPath = prefix ? `${prefix}/${parts[i]}` : parts[i]!;
      let cnid = dirCnid.get(dirPath);
      if (cnid === undefined) {
        cnid = nextCnid++;
        dirCnid.set(dirPath, cnid);
        nodes.push({ name: parts[i]!, cnid, parent, isDir: true,
                     dataLen: 0, dataPhys: 0, rsrcLen: 0, rsrcPhys: 0 });
      }
      parent = cnid;
      prefix = dirPath;
    }
    nodes.push({ name: parts[parts.length - 1]!, cnid: nextCnid++, parent,
                 isDir: false, file: f,
                 dataLen: f.data?.length ?? 0, dataPhys: 0,
                 rsrcLen: f.rsrc?.length ?? 0, rsrcPhys: 0 });
  }

  // --- lay out allocation blocks ------------------------------------
  const est = 64 + files.reduce((n, f) =>
    n + Math.ceil((f.data?.length ?? 0) / blockSize) +
      Math.ceil((f.rsrc?.length ?? 0) / blockSize) + 2, 0);
  const volumeBlocks = Math.max(opts.volumeBlocks ?? 0, est, 64);
  const allocStart = 3 + Math.max(1, Math.ceil(volumeBlocks / 4096));

  const leafCap = 4;
  const nRecs = nodes.filter((n) => n.isDir).length * 2 +
    nodes.filter((n) => !n.isDir).length;
  const leafCount = Math.max(1, Math.ceil(nRecs / leafCap));
  const hasIndex = leafCount > 1;
  const catNodeCount = 1 + leafCount + (hasIndex ? 1 : 0);

  let nextBlock = allocStart + catNodeCount;
  // extents overflow tree: header + 1 leaf, if any fork scatters past 3
  const scatters = files.filter((f) => (f.scatterExtents ?? 0) > 3);
  const needsOverflow = scatters.length > 0;
  const xtNodeCount = needsOverflow ? 2 : 0;
  nextBlock += xtNodeCount;

  for (const n of nodes) {
    if (n.isDir || !n.file) continue;
    const f = n.file;
    for (const [fork, content] of [["data", f.data], ["rsrc", f.rsrc]] as const) {
      if (!content?.length) continue;
      if (fork === "data" && f.atBlock !== undefined)
        nextBlock = Math.max(nextBlock, f.atBlock);
      const want = fork === "data" && f.scatterExtents
        ? f.scatterExtents : Math.ceil(content.length / blockSize);
      const exts: [number, number][] = [];
      let left = content.length;
      for (let i = 0; i < want && left > 0; i++) {
        const blocks = Math.max(1, Math.ceil(left / blockSize / (want - i)));
        exts.push([nextBlock, blocks]);
        nextBlock += blocks + (f.scatterExtents ? 1 : 0); // gap if scattering
        left -= blocks * blockSize;
      }
      const phys = exts.reduce((s, e) => s + e[1] * blockSize, 0);
      if (fork === "data") { n.dataExt = exts; n.dataPhys = phys; }
      else { n.rsrcExt = exts; n.rsrcPhys = phys; }
    }
  }
  const totalBlocks = Math.max(volumeBlocks, nextBlock + 8);

  // --- catalog records ----------------------------------------------
  interface Rec { key: Uint8Array; data: Uint8Array }
  const recs: Rec[] = [];
  for (const n of nodes) {
    if (n.isDir) {
      recs.push({ key: catKey(n.parent, n.name, false),
                  data: dirRecord(n.cnid) });
      recs.push({ key: catKey(n.cnid, n.name, false),
                  data: threadRecord(3, n.parent, n.name) });
    } else {
      const f = n.file!;
      recs.push({ key: catKey(n.parent, n.name, !!f.deleted),
        data: fileRecord(n.cnid, n.dataExt ?? [], n.dataLen, n.dataPhys,
                         n.rsrcExt ?? [], n.rsrcLen, n.rsrcPhys) });
    }
  }

  // --- build the image pieces ----------------------------------------
  const volumeStart = partStart * BLOCK;
  const pieces: [number, Uint8Array][] = [];
  const put = (volBlock: number, off: number, bytes: Uint8Array) =>
    pieces.push([volumeStart + volBlock * blockSize + off, bytes]);

  { // block 0: driver descriptor record
    const b = zeros(BLOCK);
    b[0] = 0x45; b[1] = 0x52; // "ER"
    pieces.push([0, b]);
  }
  { // block 1: the one partition map entry
    const b = zeros(BLOCK);
    const v = new DataView(b.buffer);
    b[0] = 0x50; b[1] = 0x4d; // "PM"
    v.setUint32(4, 1, false);             // pmMapBlkCnt
    v.setUint32(8, partStart, false);     // pmPyPartStart
    v.setUint32(12, totalBlocks, false);  // pmPartBlkCnt
    b.set(pascal("Mac HD", 32), 16);
    b.set(pascal("Apple_HFS", 32), 48);
    pieces.push([BLOCK, b]);
  }

  // catalog B-tree: node 0 header; optional node 1 index; leaves after
  const leafBase = hasIndex ? 2 : 1;
  const leaves: Uint8Array[] = [];
  for (let li = 0; li < leafCount; li++) {
    const nb = new NodeBuilder(0xff, 1,
      li + 1 < leafCount ? leafBase + li + 1 : 0,
      li > 0 ? leafBase + li - 1 : 0);
    for (const r of recs.slice(li * leafCap, (li + 1) * leafCap)) {
      // pad between key and data so the data begins word-aligned:
      // the reader aligns off+1+keyLen to even, and off is even, so
      // a pad byte is needed exactly when the key length is odd
      const pad = r.key.length & 1 ? zeros(1) : new Uint8Array(0);
      nb.add(cat(r.key, pad, r.data));
    }
    leaves.push(nb.finish());
  }
  { // header node
    const b = zeros(BLOCK);
    const v = new DataView(b.buffer);
    b[8] = 1; // ndHdrNode
    v.setUint16(10, 3, false);
    v.setUint16(14, hasIndex ? 2 : 1, false);       // depth
    v.setUint32(16, hasIndex ? 1 : leafBase, false); // root node
    v.setUint32(20, recs.length, false);            // leaf records
    v.setUint32(24, leafBase, false);               // first leaf
    v.setUint32(28, leafBase + leafCount - 1, false); // last leaf
    v.setUint16(32, BLOCK, false);                  // node size
    v.setUint16(34, 37, false);                     // max key length
    v.setUint32(36, catNodeCount, false);           // total nodes
    // record offsets grow down from the node end, first record last:
    // BTHeaderRec at 14 (106 B), attributes at 120 (256 B), rest free
    v.setUint16(BLOCK - 2, 14, false);
    v.setUint16(BLOCK - 4, 14 + 106, false);
    v.setUint16(BLOCK - 6, 14 + 106 + 256, false);
    v.setUint16(BLOCK - 8, BLOCK - 8, false);
    // Node n lives at byte offset n*nodeSize inside the tree file, not
    // at an allocation-block boundary.
    put(allocStart, 0, b);
  }
  if (hasIndex) { // index node: one key+child per leaf
    const nb = new NodeBuilder(0x00, 2, 0, 0);
    for (let li = 0; li < leafCount; li++) {
      const first = recs[li * leafCap]!;
      const key = cat(Uint8Array.of(0x25, 0), first.key.subarray(2, 6),
                      zeros(32)); // index keys carry the full 32-byte name
      nb.add(cat(key, u32(leafBase + li)));
    }
    put(allocStart, BLOCK, nb.finish());
  }
  for (let i = 0; i < leaves.length; i++)
    put(allocStart, (leafBase + i) * BLOCK, leaves[i]!);

  // extents overflow B*-tree (header node + one leaf)
  const xtStart = allocStart + catNodeCount;
  if (needsOverflow) {
    const leaf = new NodeBuilder(0xff, 1, 0, 0);
    for (const n of nodes) {
      if (n.isDir || !n.file) continue;
      for (const [forkType, exts] of [[0x00, n.dataExt], [0xff, n.rsrcExt]] as const) {
        if (!exts || exts.length <= 3) continue;
        const extra = exts.slice(3);
        for (let g = 0; g < extra.length; g += 3)
          leaf.add(cat(extKey(forkType, n.cnid, extra[g]![0]),
                       extData(extra.slice(g, g + 3))));
      }
    }
    const hdr = zeros(BLOCK);
    const v = new DataView(hdr.buffer);
    hdr[8] = 1;
    v.setUint16(10, 3, false);
    v.setUint16(14, 1, false);
    v.setUint32(16, 1, false);
    v.setUint32(24, 1, false);
    v.setUint32(28, 1, false);
    v.setUint16(32, BLOCK, false);
    v.setUint16(34, 8, false);
    v.setUint32(36, 2, false);
    v.setUint16(BLOCK - 2, 14, false);
    v.setUint16(BLOCK - 4, 14 + 106, false);
    v.setUint16(BLOCK - 6, 14 + 106 + 128, false);
    v.setUint16(BLOCK - 8, BLOCK - 6, false);
    put(xtStart, 0, hdr);
    put(xtStart, BLOCK, leaf.finish());
  }

  // file data into its extents
  for (const n of nodes) {
    if (n.isDir || !n.file) continue;
    for (const [exts, content] of [[n.dataExt, n.file.data],
                                   [n.rsrcExt, n.file.rsrc]] as const) {
      if (!exts || !content?.length) continue;
      let off = 0, base = 0;
      for (const [start, count] of exts) {
        const take = Math.min(count * blockSize, content.length - off);
        if (take > 0) put(start, off - base, content.subarray(off, off + take));
        off += count * blockSize;
        base += count * blockSize;
      }
    }
  }

  { // MDB: always at byte 1024 of the volume, whatever the block size
    const b = zeros(BLOCK);
    const v = new DataView(b.buffer);
    b[0] = 0x42; b[1] = 0x44; // "BD"
    v.setUint16(14, 3, false);                  // drVBMSt
    v.setUint16(18, totalBlocks, false);        // drNmAlBlks
    v.setUint32(20, blockSize, false);          // drAlBlkSiz
    v.setUint16(28, allocStart, false);         // drAlBlSt
    b.set(pascal(opts.name ?? "TestVolume", 28), 36);
    v.setUint32(130, xtNodeCount, false);       // drXTFlSize
    if (needsOverflow) {
      v.setUint16(134, xtStart, false);
      v.setUint16(136, xtNodeCount, false);
    }
    v.setUint32(146, catNodeCount, false);      // drCTFlSize
    v.setUint16(150, allocStart, false);
    v.setUint16(152, catNodeCount, false);
    pieces.push([volumeStart + 2 * BLOCK, b]);
  }

  const size = opts.imageSize ?? volumeStart + totalBlocks * blockSize;
  return { size, chunks: pieces };
}
