import unittest

from tools.az.emit import _sprite_sheet
from tools.az.fsh import iter_frames
from tools.tests.fixtures import build_fsh


class TestSpriteSheet(unittest.TestCase):
    def test_cells_land_in_their_grid_slot(self):
        # One solid colour per cell, so the sheet reads back as four
        # blocks: group runs down, frame runs across.
        cells = [bytes([10 * g + f + 1]) * 4 for g in range(2)
                 for f in range(2)]
        out = _sprite_sheet(build_fsh(2, [(2, 2, px) for px in cells]))
        self.assertIsNotNone(out)
        ng, nf, cw, ch, idx, dims = out
        self.assertEqual((ng, nf, cw, ch), (2, 2, 2, 2))
        self.assertEqual(dims, [[0, 0, 2, 2], [0, 1, 2, 2],
                                [1, 0, 2, 2], [1, 1, 2, 2]])
        sw = cw * nf
        for g in range(2):
            for f in range(2):
                want = bytes([10 * g + f + 1]) * cw
                for y in range(ch):
                    at = (g * ch + y) * sw + f * cw
                    self.assertEqual(idx[at:at + cw], want, (g, f, y))

    def test_sheet_past_the_pixel_cap_is_rejected(self):
        # 63x63 cells of 131px is an 8253x8253 sheet — 68,112,009 pixels,
        # just past the 1 << 26 cap core/data/fsh.ts applies to the same
        # grid. Without it emit() would allocate and fill a ~65 MB buffer
        # from a payload of ~85 KB.
        cells = [(131, 131, bytes(i % 251 for i in range(131 * 131)))]
        cells += [(1, 1, b"\0")] * (63 * 63 - 1)
        blob = build_fsh(63, cells)
        # The fixture must parse all the way through — otherwise the cap
        # would be hiding behind iter_frames bailing out early.
        self.assertEqual(len(list(iter_frames(blob))), 63 * 63)
        with self.assertRaises(ValueError):
            _sprite_sheet(blob)

    def test_cap_is_checked_before_any_pixels_decode(self):
        # The over-cap grid with decode_pixels rigged to explode: if the
        # cap ran after decoding, the AssertionError would surface
        # instead of the ValueError.
        import tools.az.emit as emit_mod
        cells = [(131, 131, bytes(i % 251 for i in range(131 * 131)))]
        cells += [(1, 1, b"\0")] * (63 * 63 - 1)
        blob = build_fsh(63, cells)  # atlas 8253x8253 = 68,112,009 px
        orig = emit_mod.decode_pixels

        def boom(*_a):
            raise AssertionError("decode_pixels called before the cap")

        emit_mod.decode_pixels = boom
        try:
            with self.assertRaises(ValueError):
                _sprite_sheet(blob)
        finally:
            emit_mod.decode_pixels = orig
        # And within budget, decoding does happen (positive control).
        small = build_fsh(2, [(4, 4, bytes(16))] * 2)
        self.assertIsNotNone(_sprite_sheet(small))

    def test_pack_budget_is_checked_before_decoding(self):
        # A grid under the per-stream cap (7749x7749 = 60M px) but over a
        # tiny remaining budget: the budget ValueError must come from the
        # header records, before decode_pixels runs.
        import tools.az.emit as emit_mod
        cells = [(123, 123, bytes(i % 251 for i in range(123 * 123)))]
        cells += [(1, 1, b"\0")] * (63 * 63 - 1)
        blob = build_fsh(63, cells)
        orig = emit_mod.decode_pixels

        def boom(*_a):
            raise AssertionError("decode_pixels called before the budget")

        emit_mod.decode_pixels = boom
        try:
            with self.assertRaises(ValueError):
                _sprite_sheet(blob, budget=1000)
        finally:
            emit_mod.decode_pixels = orig
        # The same stream within the default pack budget still decodes.
        self.assertIsNotNone(_sprite_sheet(blob))

    def test_not_a_sprite_stream_reads_as_none(self):
        self.assertIsNone(_sprite_sheet(b"BM" + b"\0" * 64))

    def test_truncated_stream_is_sized_from_the_records_read(self):
        # A declared 63x63 grid but only one valid 131x131 record in the
        # payload — 271 bytes in all. The atlas budget must be computed
        # from the record that was really read, so the stream emits as a
        # 1x1 sheet of 131x131 (what main's iter_frames-based version
        # produced: groups=1, frames=1, 17161 bytes), not refused as an
        # 8253x8253 over-budget grid.
        import struct
        stream = bytes(i % 251 for i in range(253))
        blob = struct.pack("<HHI", 63, 63, 0)
        blob += struct.pack("<HHHI", 131, 131, 0, len(stream)) + stream
        self.assertEqual(len(blob), 271)
        out = _sprite_sheet(blob)
        self.assertIsNotNone(out)
        ng, nf, cw, ch, idx, dims = out
        self.assertEqual((ng, nf, cw, ch), (1, 1, 131, 131))
        self.assertEqual(len(idx), 131 * 131)
        self.assertEqual(dims, [[0, 0, 131, 131]])


if __name__ == "__main__":
    unittest.main()
