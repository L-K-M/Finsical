// Test fixtures: build small invented HFS volumes (Apple partition map,
// MDB, catalog B*-tree, extents overflow B*-tree), laid out per Inside
// Macintosh: Files ch. 2 / Inside Macintosh: Devices. Nothing here is
// copied from any existing implementation — the layouts are the published
// format. Shared by core/data/hfs.test.ts and web/drop-hfs.test.ts. No
// game data: all file contents are invented.
import type { ByteSource } from "./hfs.js";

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
  /** Declare the data fork this many bytes long while only `data`
   *  (a real prefix) is written into the image: the rest of the fork
   *  reads as zeros from a SparseSource, so a test can claim a huge
   *  fork without holding it. */
  dataLen?: number;
  /** Write the leaf's catalog name as this raw string, whatever the
   *  path says — HFS names may contain "/", which a path can't. */
  rawName?: string;
}

export interface HfsImage {
  readonly size: number;
  /** [offset, bytes] pieces; everything else reads as zero. */
  readonly chunks: [number, Uint8Array][];
}

/** A ByteSource over pieces; everything else reads as zero, and every
 *  read is recorded so tests can prove nothing read past the image. */
export class SparseSource implements ByteSource {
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
  /** No partition map: a raw volume with its MDB at byte 1024, as
   *  floppy images and many old .img/.toast files have it. */
  raw?: boolean;
  /** Make every directory with this name its own parent (a damaged
   *  catalog record), to test path building. */
  selfParentName?: string;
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
  // Partitioned image: blocks 0-3 hold the driver descriptor and the
  // partition map. A raw volume starts at block 0 and keeps its MDB
  // at byte 1024.
  const partStart = opts.raw ? 0 : 4;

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
    nodes.push({ name: f.rawName ?? parts[parts.length - 1]!,
                 cnid: nextCnid++, parent,
                 isDir: false, file: f,
                 dataLen: f.dataLen ?? f.data?.length ?? 0, dataPhys: 0,
                 rsrcLen: f.rsrc?.length ?? 0, rsrcPhys: 0 });
  }
  // A directory that is its own parent (a damaged catalog record).
  if (opts.selfParentName !== undefined)
    for (const n of nodes)
      if (n.isDir && n.name === opts.selfParentName) n.parent = n.cnid;

  // --- lay out allocation blocks ------------------------------------
  const est = 64 + files.reduce((n, f) =>
    n + Math.ceil((f.dataLen ?? f.data?.length ?? 0) / blockSize) +
      Math.ceil((f.rsrc?.length ?? 0) / blockSize) + 2, 0);
  const volumeBlocks = Math.max(opts.volumeBlocks ?? 0, est, 64);
  const allocStart = 3 + Math.max(1, Math.ceil(volumeBlocks / 4096));

  const leafCap = 4;
  const idxCap = 11; // index record: 38-byte key + 4-byte child pointer
  const nRecs = nodes.filter((n) => n.isDir).length * 2 +
    nodes.filter((n) => !n.isDir).length;
  const leafCount = Math.max(1, Math.ceil(nRecs / leafCap));
  // Index levels above the leaves, until one root node remains, so a
  // big catalog is a real multi-level B*-tree.
  const indexLevels: number[] = [];
  for (let above = leafCount; above > 1;)
    indexLevels.push(above = Math.ceil(above / idxCap));
  const catNodeCount = 1 + leafCount + indexLevels.reduce((s, n) => s + n, 0);

  let nextBlock = allocStart + catNodeCount;
  // extents overflow tree: header + leaves, if any fork scatters past 3
  const scatters = files.filter((f) => (f.scatterExtents ?? 0) > 3);
  const needsOverflow = scatters.length > 0;
  const xtRecCount = scatters.reduce((s, f) =>
    s + Math.ceil((f.scatterExtents! - 3) / 3), 0);
  const xtNodeCount = needsOverflow ? 1 + Math.max(1, Math.ceil(xtRecCount / 20)) : 0;
  nextBlock += xtNodeCount;

  for (const n of nodes) {
    if (n.isDir || !n.file) continue;
    const f = n.file;
    for (const [fork, content] of [["data", f.data], ["rsrc", f.rsrc]] as const) {
      // A dataLen override declares a sparse fork: only `data` is real
      // content, the rest of the fork's extents read as zeros.
      const logical = fork === "data"
        ? (f.dataLen ?? content?.length ?? 0) : (content?.length ?? 0);
      if (!logical) continue;
      if (fork === "data" && f.atBlock !== undefined)
        nextBlock = Math.max(nextBlock, f.atBlock);
      // One extent per fork, unless the fixture scatters the fork into
      // several extents with gaps (to exercise the overflow B*-tree).
      const scatter = fork === "data" && f.scatterExtents ? f.scatterExtents : 0;
      const exts: [number, number][] = [];
      if (!scatter) {
        // Extent counts are u16: split a huge sparse fork.
        let left = logical;
        while (left > 0) {
          const blocks = Math.min(0xffff, Math.ceil(left / blockSize));
          exts.push([nextBlock, blocks]);
          nextBlock += blocks;
          left -= blocks * blockSize;
        }
      } else {
        let left = logical;
        for (let i = 0; i < scatter && left > 0; i++) {
          const blocks = Math.max(1, Math.ceil(left / blockSize / (scatter - i)));
          exts.push([nextBlock, blocks]);
          nextBlock += blocks + 1; // gap between scattered extents
          left -= blocks * blockSize;
        }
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

  if (!opts.raw) {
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
  }

  // Catalog B*-tree: node 0 header, leaves 1..leafCount, index levels
  // above them, root last. Node n sits at byte offset n*BLOCK inside
  // the tree file, not at an allocation-block boundary.
  for (let li = 0; li < leafCount; li++) {
    const nb = new NodeBuilder(0xff, 1,
      li + 1 < leafCount ? li + 2 : 0, li > 0 ? li : 0);
    for (const r of recs.slice(li * leafCap, (li + 1) * leafCap)) {
      // pad between key and data so the data begins word-aligned:
      // the reader aligns off+1+keyLen to even, and off is even, so
      // a pad byte is needed exactly when the key length is odd
      const pad = r.key.length & 1 ? zeros(1) : new Uint8Array(0);
      nb.add(cat(r.key, pad, r.data));
    }
    put(allocStart, (li + 1) * BLOCK, nb.finish());
  }
  // Index levels, bottom-up: each parent holds up to idxCap children
  // as (first key of child, child node number).
  let nextNode = leafCount + 1;
  let children: { num: number; key: Uint8Array }[] =
    Array.from({ length: leafCount },
               (_, li) => ({ num: li + 1, key: recs[li * leafCap]!.key }));
  const depth = 1 + indexLevels.length;
  for (let height = 2; height <= depth; height++) {
    const groups: { num: number; key: Uint8Array;
                    kids: typeof children }[] = [];
    for (let g = 0; g < children.length; g += idxCap)
      groups.push({ num: nextNode++, key: children[g]!.key,
                    kids: children.slice(g, g + idxCap) });
    const level: typeof children = [];
    for (let i = 0; i < groups.length; i++) {
      const grp = groups[i]!;
      const nb = new NodeBuilder(0x00, height,
        i + 1 < groups.length ? groups[i + 1]!.num : 0,
        i > 0 ? groups[i - 1]!.num : 0);
      for (const c of grp.kids) {
        // index key: 38-byte field carrying parID + the name, padded
        const key = cat(Uint8Array.of(37, 0), c.key.subarray(2, 6), zeros(32));
        nb.add(cat(key, u32(c.num)));
      }
      put(allocStart, grp.num * BLOCK, nb.finish());
      level.push({ num: grp.num, key: grp.key });
    }
    children = level;
  }
  const root = children[0]!.num;
  { // header node
    const b = zeros(BLOCK);
    const v = new DataView(b.buffer);
    b[8] = 1; // ndHdrNode
    v.setUint16(10, 3, false);
    v.setUint16(14, depth, false);        // depth
    v.setUint32(16, root, false);         // root node
    v.setUint32(20, recs.length, false);  // leaf records
    v.setUint32(24, 1, false);            // first leaf
    v.setUint32(28, leafCount, false);    // last leaf
    v.setUint16(32, BLOCK, false);        // node size
    v.setUint16(34, 37, false);           // max key length
    v.setUint32(36, catNodeCount, false); // total nodes
    // record offsets grow down from the node end, first record last:
    // BTHeaderRec at 14 (106 B), attributes at 120 (256 B), rest free
    v.setUint16(BLOCK - 2, 14, false);
    v.setUint16(BLOCK - 4, 14 + 106, false);
    v.setUint16(BLOCK - 6, 14 + 106 + 256, false);
    v.setUint16(BLOCK - 8, BLOCK - 8, false);
    put(allocStart, 0, b);
  }

  // extents overflow B*-tree: header node + chained leaves
  const xtStart = allocStart + catNodeCount;
  if (needsOverflow) {
    const xtRecs: Uint8Array[] = [];
    for (const n of nodes) {
      if (n.isDir || !n.file) continue;
      for (const [forkType, exts] of [[0x00, n.dataExt], [0xff, n.rsrcExt]] as const) {
        if (!exts || exts.length <= 3) continue;
        const extra = exts.slice(3);
        for (let g = 0; g < extra.length; g += 3)
          xtRecs.push(cat(extKey(forkType, n.cnid, extra[g]![0]),
                          extData(extra.slice(g, g + 3))));
      }
    }
    const xtLeaves = Math.max(1, Math.ceil(xtRecs.length / 20));
    for (let li = 0; li < xtLeaves; li++) {
      const nb = new NodeBuilder(0xff, 1,
        li + 1 < xtLeaves ? li + 2 : 0, li > 0 ? li : 0);
      for (const r of xtRecs.slice(li * 20, (li + 1) * 20)) nb.add(r);
      put(xtStart, (li + 1) * BLOCK, nb.finish());
    }
    const hdr = zeros(BLOCK);
    const v = new DataView(hdr.buffer);
    hdr[8] = 1;
    v.setUint16(10, 3, false);
    v.setUint16(14, 1, false);              // depth
    v.setUint32(16, 1, false);              // root = first leaf
    v.setUint32(24, 1, false);              // first leaf
    v.setUint32(28, xtLeaves, false);       // last leaf
    v.setUint16(32, BLOCK, false);
    v.setUint16(34, 8, false);
    v.setUint32(36, 1 + xtLeaves, false);   // total nodes
    v.setUint16(BLOCK - 2, 14, false);
    v.setUint16(BLOCK - 4, 14 + 106, false);
    v.setUint16(BLOCK - 6, 14 + 106 + 128, false);
    v.setUint16(BLOCK - 8, BLOCK - 6, false);
    put(xtStart, 0, hdr);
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
