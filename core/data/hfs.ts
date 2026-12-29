/**
 * Classic HFS (Macintosh Hierarchical File System) reader for dropped
 * disc images, written from the on-disk format as documented in
 * Inside Macintosh: Files, chapter 2, and Inside Macintosh: Devices
 * (Apple partition map). FOLLOW-UPS.md's survey names hfsutils and
 * libhfs as GPL — this is written from Apple's format documentation,
 * not from their code.
 *
 * Everything is read through Blob.slice, so a 541 MB image is never
 * loaded at once: the reader pulls 512-byte blocks (partition map,
 * MDB, B-tree nodes) and only the extents of the files asked for.
 *
 * Untrusted images are bounded everywhere: every read is clamped to
 * the source's size and counted (bytesRead), node numbers are checked
 * against the tree's declared size with a visit set (no cycles), record
 * counts and offsets are sanity-checked against the node, catalog
 * walks are capped in nodes and entries, and fork reads are capped in
 * bytes and extents.
 */

/** The slice of Blob the reader needs — Blob itself satisfies this, and
 *  tests use a sparse fake for huge images. */
export interface ByteSource {
  readonly size: number;
  slice(start?: number, end?: number): Blob;
}

const BLOCK = 512;
const SIG_DRIVER = 0x4552;      // "ER" — block 0, driver descriptor
const SIG_PART = 0x504d;        // "PM" — partition map entry
const SIG_MDB = 0x4244;         // "BD" — master directory block
const SIG_HFSPLUS = 0x482b;     // "H+" — HFS+ volume header
const PART_TYPE_HFS = "Apple_HFS";

/** The one byte limit a dropped image is held to: everything the reader
 *  pulls through Blob.slice (metadata and forks alike), and — in
 *  web/drop.ts — the file bytes extracted from it. One number, so the
 *  reader's budget and the drop's cap can never disagree. */
export const HFS_READ_CAP = 160 * 1024 * 1024;

// Bounds for untrusted images. The node cache holds 256 nodes.
const MAX_MAP_BLOCKS = 64;
const MAX_NODES = 4096;
const MAX_NODE_CACHE = 256;
const MAX_ENTRIES = 10000;
const MAX_TREE_DEPTH = 16;
const MAX_FORK_BYTES = 64 << 20;
const MAX_EXTENTS = 3 + 3 * 512;

/** Thrown when a read would push the image past HFS_READ_CAP; the drop
 *  layer tells these apart from other read failures, because a limit
 *  that stopped the extraction is a different sentence than a file the
 *  decoders can't draw. */
export class HfsBudgetError extends Error {
  constructor() {
    super("hfs: read budget exceeded");
    this.name = "HfsBudgetError";
  }
}

const u16be = (d: Uint8Array, o: number): number =>
  ((d[o] ?? 0) << 8) | (d[o + 1] ?? 0);
const u32be = (d: Uint8Array, o: number): number =>
  ((u16be(d, o) << 16) | u16be(d, o + 2)) >>> 0;

/** Pascal string in a fixed-width field: length byte + chars. */
function pascal(d: Uint8Array, o: number, max: number): string {
  const n = Math.min(d[o] ?? 0, max - 1);
  return macRoman.decode(d.subarray(o + 1, o + 1 + n));
}

const macRoman = (() => {
  try { return new TextDecoder("macintosh"); }
  catch { return new TextDecoder("latin1"); }
})();

/** One extent: `count` allocation blocks starting at `start`. */
export interface HfsExtent { start: number; count: number; }

/** One catalog entry. Deleted records (key length 0) are listed with
 *  `deleted` set and carry no readable forks. */
export interface HfsEntry {
  /** Catalog node ID (file ID for files, directory ID for folders). */
  cnid: number;
  parent: number;
  name: string;
  isDir: boolean;
  deleted: boolean;
  dataSize: number;
  rsrcSize: number;
}

export interface HfsVolume {
  /** Volume name from the MDB (Mac Roman decoded). */
  readonly name: string;
  /** Allocation block size in bytes. */
  readonly blockSize: number;
  /** Metadata bytes pulled from the image so far — the measure of
   *  "how much of the 541 MB was read". */
  readonly bytesRead: number;
  /** Whole catalog as a flat list, bounded; root children have
   *  parent 2. */
  list(): Promise<HfsEntry[]>;
  /** Read one entry's fork, capped at maxBytes (default 64 MB). */
  readFork(e: HfsEntry, fork: "data" | "resource",
           maxBytes?: number): Promise<Uint8Array>;
}

/** Counting, clamping reader over the image. */
class ImageReader {
  bytesRead = 0;
  constructor(readonly src: ByteSource) {}
  async read(off: number, len: number): Promise<Uint8Array> {
    if (off < 0 || len <= 0) return new Uint8Array(0);
    const end = Math.min(off + len, this.src.size);
    if (off >= end) return new Uint8Array(0);
    if (this.bytesRead + (end - off) > HFS_READ_CAP)
      throw new HfsBudgetError();
    this.bytesRead += end - off;
    return new Uint8Array(await this.src.slice(off, end).arrayBuffer());
  }
}

/** A B*-tree file: header node, then nodes addressed by node number,
 *  mapped through the file's extents (allocation blocks). */
class BTree {
  nodeSize = BLOCK;
  root = 0;
  totalNodes = 0;
  firstLeaf = 0;
  private cache = new Map<number, Uint8Array>();
  private visits = 0;
  constructor(private rd: ImageReader, private extents: HfsExtent[],
              private volumeStart: number, private blockSize: number) {}

  /** File offset → image byte offset, walking the extents. Allocation
   *  blocks are `blockSize` bytes, so block N sits at volumeStart +
   *  N*blockSize. Null when the offset is past the file's extents. */
  private map(off: number): number | null {
    let base = 0;
    for (const e of this.extents) {
      const len = e.count * this.blockSize;
      if (off < base + len)
        return this.volumeStart + e.start * this.blockSize + (off - base);
      base += len;
    }
    return null;
  }

  async init(): Promise<void> {
    const node = await this.node(0);
    if (!node || node[8] !== 1) throw new Error("hfs: no B-tree header node");
    const ns = u16be(node, 32);
    if (ns < BLOCK || ns > 32768 || (ns & (ns - 1)) !== 0)
      throw new Error("hfs: bad B-tree node size");
    this.nodeSize = ns;
    this.root = u32be(node, 16);
    this.totalNodes = u32be(node, 36);
    this.firstLeaf = u32be(node, 24);
    if (u16be(node, 14) > MAX_TREE_DEPTH || this.totalNodes > MAX_NODES * 64)
      throw new Error("hfs: B-tree too deep or too large");
  }

  async node(n: number): Promise<Uint8Array | null> {
    // totalNodes is read from node 0 itself, so before init() the cap
    // is the sanity bound; afterwards the tree's declared size applies.
    if (this.totalNodes > 0 && n >= this.totalNodes) return null;
    if (this.visits >= MAX_NODES) return null;
    const hit = this.cache.get(n);
    if (hit) return hit;
    const at = this.map(n * this.nodeSize);
    if (at === null) return null;
    this.visits++;
    const node = await this.rd.read(at, this.nodeSize);
    if (this.cache.size >= MAX_NODE_CACHE) this.cache.clear();
    this.cache.set(n, node);
    return node;
  }

  /** Records of a node: [offset, keyLen, keyBytes, dataOffset, dataLen]. */
  records(node: Uint8Array): { off: number; keyLen: number;
      dataOff: number; dataLen: number }[] {
    const n = u16be(node, 10);
    if (n > this.nodeSize / 4) throw new Error("hfs: record count too high");
    const out = [];
    let prev = 14;
    for (let i = 0; i < n; i++) {
      const off = u16be(node, this.nodeSize - 2 * (i + 1));
      if (off < 14 || off >= this.nodeSize) throw new Error("hfs: bad record offset");
      if (i > 0 && off <= prev) throw new Error("hfs: record offsets not increasing");
      // The offsets array has numRecords+1 entries growing down from the
      // node end; a record ends where the next one begins, and the last
      // record ends at the free-space pointer.
      const end = u16be(node, this.nodeSize - 2 * (i + 2));
      const keyLen = node[off] ?? 0;
      let dataOff = off + 1 + keyLen;
      if (dataOff & 1) dataOff++;
      out.push({ off, keyLen, dataOff, dataLen: Math.max(0, end - dataOff) });
      prev = off;
    }
    return out;
  }

  /** All leaf nodes, via the fLink chain from the first leaf. */
  async leaves(): Promise<Uint8Array[]> {
    const out: Uint8Array[] = [];
    const seen = new Set<number>();
    let n = this.firstLeaf;
    while (n !== 0 && !seen.has(n) && out.length < MAX_NODES) {
      seen.add(n);
      const node = await this.node(n);
      if (!node) break;
      if (node[8] !== 0xff) break; // not a leaf — stop, bounded
      out.push(node);
      n = u32be(node, 0);
    }
    return out;
  }
}

/** Read the Apple partition map: first "Apple_HFS" partition, if any. */
async function findHfsPartition(rd: ImageReader):
    Promise<{ start: number; blocks: number } | null> {
  for (let b = 1; b <= MAX_MAP_BLOCKS; b++) {
    const blk = await rd.read(b * BLOCK, BLOCK);
    if (blk.length < BLOCK || u16be(blk, 0) !== SIG_PART) continue;
    if (pascal(blk, 48, 32) === PART_TYPE_HFS) {
      const start = u32be(blk, 8), blocks = u32be(blk, 12);
      if (start > 0 && blocks > 0) return { start, blocks };
    }
    const mapBlkCnt = u32be(blk, 4);
    if (mapBlkCnt > 0 && b >= Math.min(mapBlkCnt, MAX_MAP_BLOCKS)) break;
  }
  return null;
}

/** Partition map entries inside a head slice: [start block, type]. */
function scanPartitions(head: Uint8Array): { start: number; type: string }[] {
  const out: { start: number; type: string }[] = [];
  const blocks = Math.min(Math.floor(head.length / BLOCK), MAX_MAP_BLOCKS + 1);
  for (let b = 0; b < blocks; b++) {
    const blk = head.subarray(b * BLOCK, (b + 1) * BLOCK);
    if (u16be(blk, 0) !== SIG_PART) continue;
    const type = pascal(blk, 48, 32);
    if (type) out.push({ start: u32be(blk, 8), type });
  }
  return out;
}

/** Sniff a prefix of an image: is there an HFS volume in it — an
 *  Apple_HFS partition, or a raw volume (floppy images and many old
 *  .img/.toast files) whose master directory block sits at byte 1024? */
export function isHfsImageHead(head: Uint8Array): boolean {
  if (head.length >= 2 * BLOCK + 2 && u16be(head, 2 * BLOCK) === SIG_MDB)
    return true;
  return scanPartitions(head).some((p) => p.type === PART_TYPE_HFS);
}

/** Sniff for an HFS+ (Mac OS Extended) volume, which stays refused: a
 *  raw "H+" header at byte 1024, or one inside an Apple_HFS partition
 *  whose volume header still lies within the head. */
export function isHfsPlusImageHead(head: Uint8Array): boolean {
  if (head.length >= 2 * BLOCK + 2 && u16be(head, 2 * BLOCK) === SIG_HFSPLUS)
    return true;
  return scanPartitions(head).some((p) =>
    p.type === PART_TYPE_HFS &&
    p.start * BLOCK + 2 * BLOCK + 2 <= head.length &&
    u16be(head, p.start * BLOCK + 2 * BLOCK) === SIG_HFSPLUS);
}

/** A UDIF compressed .dmg ends in a 512-byte "koly" trailer block. */
export function isKolyTrailer(tail: Uint8Array): boolean {
  return tail.length === BLOCK && u16be(tail, 0) === 0x6b6f && // "ko"
    tail[2] === 0x6c && tail[3] === 0x79;                    // "ly"
}

function readExtents(d: Uint8Array, o: number): HfsExtent[] {
  const out: HfsExtent[] = [];
  for (let i = 0; i < 3; i++) {
    const start = u16be(d, o + i * 4), count = u16be(d, o + i * 4 + 2);
    if (start !== 0 || count !== 0) out.push({ start, count });
  }
  return out;
}

/** Open an HFS image; null when it holds no HFS volume. Never throws
 *  on malformed content — bounds checks throw Error, caught here. */
export async function openHfs(src: ByteSource): Promise<HfsVolume | null> {
  try {
    const rd = new ImageReader(src);
    // A partitioned image has an Apple_HFS entry in its partition map
    // (block 0 is the driver descriptor "ER"; tolerate its absence).
    // A raw volume — floppy images and many old .img/.toast files — has
    // no map and keeps its master directory block at byte 1024; the
    // same checks and limits apply to both.
    const part = await findHfsPartition(rd);
    const volumeStart = part ? part.start * BLOCK : 0;
    let volumeBlocks = part ? part.blocks : 0;
    if (volumeStart + 2 * BLOCK > src.size) return null;
    const mdb = await rd.read(volumeStart + 2 * BLOCK, BLOCK);
    if (u16be(mdb, 0) !== SIG_MDB) return null; // HFS+ ("H+") lands here
    const blockSize = u32be(mdb, 20);
    if (blockSize < BLOCK || blockSize > (1 << 20) ||
        blockSize % BLOCK !== 0) return null;
    if (!part) volumeBlocks = Math.floor(src.size / blockSize);
    const name = pascal(mdb, 36, 28);
    const catExt = readExtents(mdb, 150);
    const xtExt = readExtents(mdb, 134);
    if (!catExt.length) return null;
    const catalog = new BTree(rd, catExt, volumeStart, blockSize);
    await catalog.init();
    const extentsTree = xtExt.length
      ? new BTree(rd, xtExt, volumeStart, blockSize) : null;
    if (extentsTree) await extentsTree.init();

    // Catalog leaf records → entries, with file records kept for reads.
    const files = new Map<number, { dataOff: number; node: Uint8Array }>();
    const entries: HfsEntry[] = [];
    let truncated = false;
    for (const leaf of await catalog.leaves()) {
      for (const r of catalog.records(leaf)) {
        if (entries.length >= MAX_ENTRIES) { truncated = true; break; }
        const parent = u32be(leaf, r.off + 2);
        // A deleted record has key length 0, but its name bytes are
        // still there — list it so the owner can see what was deleted.
        const nameLen = Math.min(leaf[r.off + 6] ?? 0, 31);
        const name2 = r.off + 7 + nameLen <= leaf.length
          ? macRoman.decode(leaf.subarray(r.off + 7, r.off + 7 + nameLen))
          : "";
        if (r.keyLen === 0) {
          entries.push({ cnid: 0, parent, name: name2, isDir: false,
                         deleted: true, dataSize: 0, rsrcSize: 0 });
          continue;
        }
        const type = leaf[r.dataOff] ?? 0;
        if (type === 1) { // directory
          entries.push({ cnid: u32be(leaf, r.dataOff + 6), parent,
                         name: name2, isDir: true, deleted: false,
                         dataSize: 0, rsrcSize: 0 });
        } else if (type === 2) { // file
          const cnid = u32be(leaf, r.dataOff + 20);
          entries.push({ cnid, parent, name: name2, isDir: false,
                         deleted: false,
                         dataSize: u32be(leaf, r.dataOff + 26),
                         rsrcSize: u32be(leaf, r.dataOff + 36) });
          files.set(cnid, { dataOff: r.dataOff, node: leaf });
        }
        // Thread records (3, 4) carry no content here.
      }
      if (truncated) break;
    }

    async function forkExtents(cnid: number, fork: "data" | "resource"):
        Promise<{ extents: HfsExtent[]; logical: number } | null> {
      const f = files.get(cnid);
      if (!f) return null;
      const node = f.node, base = f.dataOff;
      const forkType = fork === "data" ? 0x00 : 0xff;
      const extOff = fork === "data" ? base + 74 : base + 86;
      const lgOff = fork === "data" ? base + 26 : base + 36;
      const extents = readExtents(node, extOff);
      for (const e of extents)
        if (e.start + e.count > volumeBlocks)
          throw new Error("hfs: extent past the volume");
      const logical = u32be(node, lgOff);
      // More than three extents live in the extents overflow B-tree,
      // keyed by (file ID, fork type, starting block).
      if (extentsTree) {
        // Overflow records are keyed by (file ID, fork type, fabn);
        // they continue the fork in fabn order, not block order.
        const overflow: { fabn: number; exts: HfsExtent[] }[] = [];
        for (const leaf of await extentsTree.leaves()) {
          for (const r of extentsTree.records(leaf)) {
            if (r.keyLen < 7) continue;
            if ((leaf[r.off + 1] ?? 0) !== forkType) continue;
            if (u32be(leaf, r.off + 2) !== cnid) continue;
            const exts = readExtents(leaf, r.dataOff);
            for (const e of exts)
              if (e.start + e.count > volumeBlocks)
                throw new Error("hfs: extent past the volume");
            overflow.push({ fabn: u16be(leaf, r.off + 6), exts });
          }
        }
        overflow.sort((a, b) => a.fabn - b.fabn);
        if (extents.length + overflow.reduce((n, o) => n + o.exts.length, 0)
            > MAX_EXTENTS)
          throw new Error("hfs: too many extents");
        for (const o of overflow) extents.push(...o.exts);
      }
      return { extents, logical };
    }

    return {
      name,
      blockSize,
      get bytesRead() { return rd.bytesRead; },
      async list() { return entries.slice(); },
      async readFork(e, fork, maxBytes = MAX_FORK_BYTES) {
        if (e.deleted) throw new Error("hfs: deleted file");
        const f = await forkExtents(e.cnid, fork);
        if (!f) throw new Error("hfs: no such file");
        if (f.logical > maxBytes) throw new Error("hfs: fork too large");
        const cap = f.logical;
        const out = new Uint8Array(cap);
        let written = 0;
        for (const ext of f.extents) {
          if (written >= cap) break;
          const take = Math.min(ext.count * blockSize, cap - written);
          const at = volumeStart + ext.start * blockSize;
          const piece = await rd.read(at, take);
          out.set(piece.subarray(0, take), written);
          written += take;
        }
        // Extents that don't cover the declared size mean a damaged
        // record: refuse rather than hand back a short read.
        if (written < cap) throw new Error("hfs: extents don't cover the fork");
        return out;
      },
    };
  } catch (e) {
    console.warn("hfs: image looks like HFS but won't open:", e);
    return null;
  }
}
