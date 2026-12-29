"""Generate deterministic damaged variants of synthetic parser fixtures."""
import io
import struct
import tempfile
import time
import unittest
import zipfile
from pathlib import Path

from tools.tests import fixtures

PAL = [(0, 0, 0), (255, 0, 0), (0, 255, 0), (0, 0, 255)]


def make_zip(entries):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_STORED) as z:
        for name, data in entries:
            info = zipfile.ZipInfo(name, (2020, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_STORED
            z.writestr(info, data)
    return out.getvalue()


def bases():
    raw = fixtures.build_fsh(1, [(2, 2, bytes([1, 1, 2, 2]))])
    return [
        fixtures.build_pack([raw]),
        fixtures.build_bmp8_rle(4, 2, bytes([1, 2, 3, 4, 4, 3, 2, 1]), PAL),
        fixtures.build_rsrc({b"FsTI": [(600, "Fish", 0, b"\x01")]}),
        make_zip([("a.fsh", b"abc"), ("nested.zip", make_zip([("b.fsh", b"def")]))]),
    ]


def damage(original, i):
    """One deterministic cut, flip, wrong count, huge length, or nesting."""
    d = bytearray(original)
    op = i % 6
    if op == 0:
        return bytes(d[:max(0, len(d) - 1 - (i % 7))])
    if op == 1:
        d[len(d) // 2] ^= 0xFF
    elif op == 2:
        d[0:4] = b"\xff\xff\xff\xff"
    elif op == 3:
        d[4:8] = struct.pack("<I", 0x80000000)
    elif op == 4:
        d += make_zip([("nested.bin", bytes([i & 255]) * 16)])
    else:
        d[-1] ^= 0xFF
    if bytes(d) == bytes(original):
        d[0] ^= 0xFF
    return bytes(d)


class TestDamagedFixtureGenerator(unittest.TestCase):
    def test_200_deterministic_variants_in_under_five_seconds(self):
        originals = bases()
        started = time.monotonic()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            generated = []
            for i in range(200):
                original = originals[i % len(originals)]
                data = damage(original, i)
                self.assertNotEqual(data, original)
                path = root / f"{i:03d}.bin"
                path.write_bytes(data)
                generated.append((path.name, data))
            self.assertEqual(len(list(root.glob("*.bin"))), 200)
            for name, data in generated:
                self.assertEqual((root / name).read_bytes(), data)
        elapsed = time.monotonic() - started
        self.assertLess(elapsed, 5.0)
        # A second pass must produce exactly the same bytes, not random damage.
        self.assertEqual([data for _name, data in generated],
                         [damage(originals[i % len(originals)], i)
                          for i in range(200)])


if __name__ == "__main__":
    unittest.main()
