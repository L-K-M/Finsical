"""Minimal image helpers: decode 8-bit BMP, encode PNG (stdlib only)."""
import struct, zlib


class ImgError(ValueError):
    """A BMP that is malformed, unsupported or implausibly sized."""


def read_bmp(d, off=0):
    """Decode a BMP at d[off:]. Returns (w, h, rgba_bytes, bmp_size)."""
    w, h, idx, pal, size = read_bmp_indexed(d, off)
    rgba = bytearray(w * h * 4)
    for i, v in enumerate(idx):
        r, g, b = pal[v] if v < len(pal) else (0, 0, 0)
        rgba[i * 4:i * 4 + 4] = bytes((r, g, b, 255))
    return w, h, bytes(rgba), size


def read_bmp_indexed(d, off=0):
    """Decode an 8-bit BMP at d[off:] to its palette indices. Returns
    (w, h, idx_bytes, palette, bmp_size): idx holds w * h indices, top
    row first, and palette the color table as [(r, g, b), ...]."""
    # Untrusted input: raise, never assert — run under python -O an
    # assert would let garbage decode as a 0x0 image.
    if d[off:off + 2] != b'BM':
        raise ImgError('not a BMP')
    # 54 bytes covers every header field unpacked below (the last read
    # ends at off+50); without this a truncated download raises a raw
    # struct.error instead of the named error.
    if len(d) - off < 54:
        raise ImgError('BMP ends before its 14-byte file and 40-byte DIB headers')
    size = struct.unpack_from('<I', d, off + 2)[0]
    px_off = struct.unpack_from('<I', d, off + 10)[0]
    hdr = struct.unpack_from('<I', d, off + 14)[0]
    if hdr < 40:
        raise ImgError(f'unsupported DIB header size {hdr}')
    w, h = struct.unpack_from('<ii', d, off + 18)
    bpp, comp = struct.unpack_from('<HI', d, off + 28)
    ncol = struct.unpack_from('<I', d, off + 46)[0] or (1 << bpp)
    if comp not in (0, 1):
        raise ImgError(f'unsupported compression {comp}')
    # Untrusted input: raise rather than assert, so python -O cannot skip
    # it. 8192 matches core/data/bmp.ts — past it the row loops below would
    # grind through billions of pixels and the RGBA buffer would dwarf the
    # file it came from.
    if not (0 < w <= 8192 and 0 < abs(h) <= 8192):
        raise ImgError(f'implausible BMP size {w}x{h}')
    # An 8-bit palette holds 256 entries at most; a longer count reads as
    # far as the file goes, the same clamp bmp_palette applies. 24/32-bit
    # files carry no colour table at all — don't read pixel data as one.
    ncol = min(ncol, 256) if bpp <= 8 else 0
    topdown = h < 0
    h = abs(h)
    pal = []
    for i in range(ncol):
        ent = d[off + 14 + hdr + i * 4: off + 18 + hdr + i * 4]
        if len(ent) < 4:
            break
        b, g, r, _ = ent
        pal.append((r, g, b))
    if bpp != 8:
        raise ImgError(f'bpp {bpp} unsupported')
    idx = bytearray(w * h)
    stride = ((w * bpp + 31) // 32) * 4
    rows = []
    if comp == 1:  # RLE8: one continuous stream, first stored scanline = image bottom
        p, done = off + px_off, False
        end = min(off + size, len(d)) if size else len(d)
        while len(rows) < h and not done and p + 1 < end:
            run = bytearray()
            while p + 1 < end:  # consume commands until EOL/EOB, clip at w
                n, v = d[p], d[p + 1]
                p += 2
                # Rows keep only the first w bytes, so appending past w
                # changes nothing — but a stream of run commands with no
                # end-of-line would otherwise grow `run` ~127x the file.
                if n:  # encoded run
                    take = min(n, w - len(run))
                    if take > 0:
                        run += bytes([v]) * take
                elif v == 0:  # end of line
                    break
                elif v == 1:  # end of bitmap
                    done = True
                    break
                elif v == 2:  # delta: move right dx, down dy
                    if p + 1 >= end:
                        done = True
                        break
                    dx, dy = d[p], d[p + 1]
                    p += 2
                    if dy:
                        rows.append(bytes(run[:w]).ljust(w, b'\0'))
                        rows += [bytes(w)] * (dy - 1)
                        run = bytearray(b'\0' * min(len(run) + dx, w))
                    else:
                        take = min(dx, w - len(run))
                        if take > 0:
                            run += b'\0' * take
                else:  # absolute run
                    take = min(v, w - len(run))
                    run += d[p:p + max(take, 0)]
                    p += v + (v & 1)
            rows.append(bytes(run[:w]).ljust(w, b'\0'))
        rows += [bytes(w)] * (h - len(rows))
    for y in range(h):
        row = y if topdown else h - 1 - y
        if comp == 0:
            base = off + px_off + row * stride
            line = d[base:base + w]
            if len(line) < w:
                raise ImgError('BMP pixel rows run past the end')
        else:  # RLE8 rows are in stored order; flip like uncompressed rows
            line = rows[row]
        idx[y * w:(y + 1) * w] = line
    return w, h, bytes(idx), pal, size


def bmp_palette(d, off=0):
    """Return the BMP color table as [(r,g,b), ...] (empty if unreadable)."""
    try:
        if d[off:off + 2] != b'BM':
            return []
        hdr = struct.unpack_from('<I', d, off + 14)[0]
        bpp = struct.unpack_from('<H', d, off + 28)[0]
        if hdr < 40 or bpp not in (1, 4, 8):
            return []  # BITMAPINFOHEADER+ layouts, paletted formats only
        ncol = struct.unpack_from('<I', d, off + 46)[0] or (1 << bpp)
        pal = []
        for i in range(min(ncol, 256)):
            ent = d[off + 14 + hdr + i * 4: off + 18 + hdr + i * 4]
            if len(ent) < 4:
                break
            b, g, r, _ = ent
            pal.append((r, g, b))
        return pal
    except Exception:
        return []


def write_png(path, w, h, rgba):
    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    raw = b''.join(b'\x00' + rgba[y * w * 4:(y + 1) * w * 4] for y in range(h))
    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(raw, 9))
           + chunk(b'IEND', b''))
    with open(path, 'wb') as f:
        f.write(png)


def save_indexed_png(path, w, h, idx, pal):
    """Write an 8-bit indexed PNG. idx: bytes of palette indices; pal:
    list of (r,g,b). Index 0 is marked transparent (sprites key on it)."""
    assert len(idx) == w * h, 'index buffer size does not match w*h'
    pal = list(pal) + [(0, 0, 0)] * max(0, 256 - len(pal))

    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    raw = b''.join(b'\x00' + idx[y * w:(y + 1) * w] for y in range(h))
    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 3, 0, 0, 0))
           + chunk(b'PLTE', b''.join(bytes(p) for p in pal[:256]))
           + chunk(b'tRNS', b'\x00' + b'\xff' * 255)
           + chunk(b'IDAT', zlib.compress(raw, 9))
           + chunk(b'IEND', b''))
    with open(path, 'wb') as f:
        f.write(png)
