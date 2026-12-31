"""Tests for the Linux shell's GTK-free logic. Run from the repository
root with: python3 -m unittest discover -s linux/tests -t linux
"""

import ast
import base64
import builtins
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from finsical_shell import logic
from finsical_shell.logic import (
    BoxRect,
    ClientWindowState,
    Rect,
    Size,
    SizeStep,
    WindowPref,
)

LINUX_DIR = pathlib.Path(__file__).resolve().parent.parent


class TempDirTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        # WebRoot resolves symlinks, and macOS's temp directory is one
        # (/var -> /private/var); build.sh runs these tests there too.
        self.tmp = os.path.realpath(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def write(self, rel, data=b"x"):
        path = os.path.join(self.tmp, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(data)
        return path


class TestWebRoot(TempDirTest):
    def setUp(self):
        super().setUp()
        self.root_dir = os.path.join(self.tmp, "web")
        self.index = self.write("web/index.html", b"<html>")
        self.write("web/assets/case.png", b"png")
        self.write("web/my file.txt", b"spaced")
        self.write("secret.txt", b"secret")
        self.root = logic.WebRoot(self.root_dir)

    def test_empty_path_and_trailing_slash_serve_index(self):
        self.assertEqual(self.root.resolve_request(""), self.index)
        self.assertEqual(self.root.resolve_request("/"), self.index)
        self.assertEqual(
            self.root.resolve_request("/assets/"),
            os.path.join(
                os.path.realpath(self.root_dir), "assets", "index.html"
            ),
        )

    def test_plain_file(self):
        response = self.root.respond("/assets/case.png")
        self.assertEqual(
            (response.status, response.content_type, response.body),
            (200, "image/png", b"png"),
        )

    def test_percent_decoding(self):
        self.assertEqual(self.root.respond("/my%20file.txt").body, b"spaced")

    def test_traversal_stays_inside(self):
        for path in (
            "/../secret.txt",
            "/assets/../../secret.txt",
            "/a/../../../etc/passwd",
        ):
            with self.subTest(path=path):
                self.assertIsNone(self.root.resolve_request(path))
                self.assertEqual(self.root.respond(path).status, 404)

    def test_encoded_slash_is_rejected(self):
        for path in (
            "/assets/..%2f..%2fsecret.txt",
            "/assets%2Fcase.png",
            "/%2F",
        ):
            with self.subTest(path=path):
                self.assertIsNone(self.root.resolve_request(path))

    def test_nul_is_rejected(self):
        self.assertIsNone(self.root.resolve_request("/index.html%00.png"))
        self.assertIsNone(self.root.resolve_request("/index.html\0"))

    def test_invalid_utf8_is_rejected(self):
        self.assertIsNone(self.root.resolve_request("/%ff%fe"))

    def test_symlink_escape_is_rejected(self):
        os.symlink(
            os.path.join(self.tmp, "secret.txt"),
            os.path.join(self.root_dir, "link.txt"),
        )
        self.assertIsNone(self.root.resolve_request("/link.txt"))

    def test_symlink_inside_root_is_served(self):
        os.symlink("index.html", os.path.join(self.root_dir, "alias.html"))
        self.assertEqual(self.root.respond("/alias.html").body, b"<html>")

    def test_directory_and_missing_file_are_404(self):
        for path in ("/assets", "/missing.json", "/pack/manifest.json"):
            with self.subTest(path=path):
                response = self.root.respond(path)
                self.assertEqual((response.status, response.body), (404, b""))

    def test_root_itself_is_not_a_file(self):
        self.assertIsNone(self.root.resolve_request("/."))

    def test_asset_paths(self):
        self.assertEqual(
            self.root.resolve_asset("assets/case.png"),
            os.path.join(
                os.path.realpath(self.root_dir), "assets", "case.png"
            ),
        )
        for rel in (
            "",
            "/etc/passwd",
            "../secret.txt",
            "assets/../../secret.txt",
            "assets/x\0.png",
        ):
            with self.subTest(rel=rel):
                self.assertIsNone(self.root.resolve_asset(rel))
        os.symlink(
            os.path.join(self.tmp, "secret.txt"),
            os.path.join(self.root_dir, "assets", "evil.png"),
        )
        self.assertIsNone(self.root.resolve_asset("assets/evil.png"))


class TestContentType(unittest.TestCase):
    def test_macos_map_and_charset(self):
        cases = {
            "index.html": "text/html; charset=utf-8",
            "bundle.js": "text/javascript; charset=utf-8",
            "app.css": "text/css; charset=utf-8",
            "manifest.json": "application/json; charset=utf-8",
            "icon.svg": "image/svg+xml; charset=utf-8",
            "case.png": "image/png",
            "mod.wasm": "application/wasm",
            "chunk.bin": "application/octet-stream",
            "bubble.wav": "audio/wav",
            "CASE.PNG": "image/png",
            "notes.xyz": "application/octet-stream",
            "noext": "application/octet-stream",
        }
        for name, expected in cases.items():
            with self.subTest(name=name):
                self.assertEqual(logic.content_type(name), expected)


class TestFindWebRoot(TempDirTest):
    def test_installed_layout(self):
        self.write("share/web/index.html")
        self.assertEqual(
            logic.find_web_root(
                None, os.path.join(self.tmp, "share"), logic.Layout.INSTALLED
            ),
            os.path.realpath(os.path.join(self.tmp, "share", "web")),
        )

    def test_source_tree_layout(self):
        self.write("repo/dist/index.html")
        os.makedirs(os.path.join(self.tmp, "repo", "linux"))
        self.assertEqual(
            logic.find_web_root(
                None,
                os.path.join(self.tmp, "repo", "linux"),
                logic.Layout.SOURCE_TREE,
            ),
            os.path.realpath(os.path.join(self.tmp, "repo", "dist")),
        )

    def test_source_tree_ignores_installed_location(self):
        self.write("share/web/index.html")
        with self.assertRaises(logic.WebRootError) as cm:
            logic.find_web_root(
                None, os.path.join(self.tmp, "share"), logic.Layout.SOURCE_TREE
            )
        self.assertIn("npm run build", str(cm.exception))

    def test_environment_wins(self):
        self.write("share/web/index.html")
        self.write("custom/index.html")
        self.assertEqual(
            logic.find_web_root(
                os.path.join(self.tmp, "custom"),
                os.path.join(self.tmp, "share"),
                logic.Layout.INSTALLED,
            ),
            os.path.realpath(os.path.join(self.tmp, "custom")),
        )

    def test_invalid_environment_is_an_error_not_a_fallback(self):
        self.write("share/web/index.html")
        with self.assertRaises(logic.WebRootError) as cm:
            logic.find_web_root(
                os.path.join(self.tmp, "nowhere"),
                os.path.join(self.tmp, "share"),
                logic.Layout.INSTALLED,
            )
        self.assertIn(logic.WEB_ROOT_ENV, str(cm.exception))

    def test_missing_build(self):
        with self.assertRaises(logic.WebRootError):
            logic.find_web_root(None, self.tmp, logic.Layout.INSTALLED)

    def test_version(self):
        self.assertEqual(
            logic.read_version(self.tmp), logic.DEVELOPMENT_VERSION
        )
        self.write("version.txt", b"0.3.0\n")
        self.assertEqual(logic.read_version(self.tmp), "0.3.0")


class TestNotices(unittest.TestCase):
    def test_installed_layouts_use_share_doc(self):
        # The .deb's /usr, the tarball unpacked into ~/.local and the
        # Flatpak's /app: each ships the notices in share/doc/finsical.
        for prefix in ("/usr", "/home/fish/.local", "/app"):
            with self.subTest(prefix=prefix):
                self.assertEqual(
                    logic.find_notice_dir(
                        os.path.join(prefix, "share", "finsical"),
                        logic.Layout.INSTALLED,
                    ),
                    os.path.join(prefix, "share", "doc", "finsical"),
                )

    def test_source_tree_uses_the_repository_root(self):
        notice_dir = logic.find_notice_dir(
            str(LINUX_DIR), logic.Layout.SOURCE_TREE
        )
        self.assertEqual(notice_dir, str(LINUX_DIR.parent))
        self.assertTrue(
            os.path.isfile(os.path.join(notice_dir, logic.NOTICES_FILE))
        )

    def test_license_note_names_this_copys_notices(self):
        note = logic.license_note("/app/share/doc/finsical")
        self.assertIn("/app/share/doc/finsical/THIRD_PARTY_NOTICES.md", note)
        self.assertNotIn("/usr/share/doc", note)
        # The Unlicense covers Finsical's own code; every bundled
        # component THIRD_PARTY_NOTICES.md lists keeps its own license.
        for name in (
            "own code",
            "Unlicense",
            "GNU Lesser General Public License",
            "fflate",
            "deark",
        ):
            with self.subTest(name=name):
                self.assertIn(name, note)


class TestStores(TempDirTest):
    def path(self, name=logic.WINDOWS_FILE):
        return os.path.join(self.tmp, "config", "finsical", name)

    def test_frame_round_trip(self):
        frames = logic.FrameStore(logic.JsonStore(self.path()))
        frames.put("FinsicalTank", 310, 400, (12, 34))
        frames.put("FinsicalPrefs", 565, 457, None)
        self.assertTrue(frames.flush())
        again = logic.FrameStore(logic.JsonStore(self.path()))
        self.assertEqual(
            again.get("FinsicalTank"), logic.SavedFrame(310, 400, 12, 34)
        )
        self.assertEqual(
            again.get("FinsicalPrefs"), logic.SavedFrame(565, 457)
        )
        self.assertIsNone(again.get("FinsicalStats"))
        self.assertEqual(
            os.listdir(os.path.dirname(self.path())), [logic.WINDOWS_FILE]
        )

    def test_size_only_save_keeps_the_known_position(self):
        frames = logic.FrameStore(logic.JsonStore(self.path()))
        frames.put("FinsicalTank", 310, 400, (12, 34))
        frames.put("FinsicalTank", 400, 516, None)
        self.assertEqual(
            frames.get("FinsicalTank"), logic.SavedFrame(400, 516, 12, 34)
        )

    def test_corrupt_file_recovers_with_defaults(self):
        self.write(
            os.path.join("config", "finsical", logic.WINDOWS_FILE),
            b"{not json",
        )
        with self.assertLogs("finsical", "WARNING") as logs:
            frames = logic.FrameStore(logic.JsonStore(self.path()))
        self.assertIn("using defaults", logs.output[0])
        self.assertIsNone(frames.get("FinsicalTank"))
        frames.put("FinsicalTank", 100, 200, None)
        self.assertTrue(frames.flush())
        with open(self.path(), encoding="utf-8") as f:
            self.assertEqual(
                json.load(f), {"FinsicalTank": {"w": 100, "h": 200}}
            )

    def test_non_object_file_recovers(self):
        self.write(
            os.path.join("config", "finsical", logic.WINDOWS_FILE), b"[1, 2]"
        )
        with self.assertLogs("finsical", "WARNING"):
            store = logic.JsonStore(self.path())
        self.assertIsNone(store.get("anything"))

    def test_invalid_frames_are_ignored(self):
        store = logic.JsonStore(self.path())
        frames = logic.FrameStore(store)
        for key, value in {
            "a": {"w": 0, "h": 10},
            "b": {"w": 10},
            "c": "big",
            "d": {"w": True, "h": 10},
            "e": {"w": 1.5, "h": 2},
        }.items():
            store.set(key, value)
            with self.subTest(key=key):
                self.assertIsNone(frames.get(key))
        store.set("f", {"w": 10, "h": 20, "x": "left", "y": 3})
        self.assertEqual(frames.get("f"), logic.SavedFrame(10, 20))

    def test_failed_flush_reports_and_stays_pending(self):
        blocker = self.write("config", b"a file where a directory should be")
        store = logic.JsonStore(
            os.path.join(blocker, "finsical", logic.SETTINGS_FILE)
        )
        store.set("k", 1)
        with self.assertLogs("finsical", "WARNING"):
            self.assertFalse(store.flush())

    def test_unchanged_store_does_not_write(self):
        store = logic.JsonStore(self.path())
        self.assertTrue(store.flush())
        self.assertFalse(os.path.exists(self.path()))

    def test_settings_default_on(self):
        settings = logic.Settings(
            logic.JsonStore(self.path(logic.SETTINGS_FILE))
        )
        self.assertTrue(settings.get(WindowPref.FLOAT_ABOVE))
        self.assertTrue(settings.get(WindowPref.ALL_DESKTOPS))
        settings.set(WindowPref.FLOAT_ABOVE, False)
        settings.flush()
        again = logic.Settings(logic.JsonStore(self.path(logic.SETTINGS_FILE)))
        self.assertFalse(again.get(WindowPref.FLOAT_ABOVE))
        self.assertTrue(again.get(WindowPref.ALL_DESKTOPS))

    def test_settings_ignore_non_booleans(self):
        store = logic.JsonStore(self.path(logic.SETTINGS_FILE))
        store.set(WindowPref.ALL_DESKTOPS.value, "no")
        self.assertTrue(logic.Settings(store).get(WindowPref.ALL_DESKTOPS))


class TestGeometry(unittest.TestCase):
    AREA = Rect(0, 30, 1920, 1050)

    def test_beside_tank_right_fits(self):
        tank = Rect(100, 200, 310, 400)
        self.assertEqual(
            logic.beside_tank(tank, Size(521, 381), self.AREA), (422, 200)
        )

    def test_beside_tank_flips_left(self):
        tank = Rect(1500, 200, 310, 400)
        self.assertEqual(
            logic.beside_tank(tank, Size(521, 381), self.AREA), (967, 200)
        )

    def test_beside_tank_clamps_into_work_area(self):
        # Neither side fits a small screen: clamp x, keep the bottom on
        # screen, and never go above the work area's top.
        area = Rect(0, 30, 800, 570)
        self.assertEqual(
            logic.beside_tank(Rect(200, 400, 400, 300), Size(621, 441), area),
            (0, 159),
        )
        self.assertEqual(
            logic.beside_tank(Rect(200, 0, 100, 100), Size(300, 200), area),
            (312, 30),
        )
        self.assertEqual(
            logic.beside_tank(Rect(0, 0, 100, 100), Size(300, 900), area),
            (112, 30),
        )

    def test_first_machine_keeps_height_and_centre(self):
        frame = Rect(640, 340, 640, 400)
        new = logic.first_machine_frame(frame, 821, 1059)
        self.assertEqual(new, Rect(805, 340, 310, 400))
        self.assertAlmostEqual(
            new.x + new.w / 2, frame.x + frame.w / 2, delta=0.5
        )

    def test_case_swap_keeps_scale_and_top_left(self):
        frame = Rect(10, 20, 310, 400)
        new = logic.swapped_machine_frame(frame, 821, 320, 200)
        self.assertEqual(new, Rect(10, 20, 121, 76))
        back = logic.swapped_machine_frame(new, 320, 821, 1059)
        self.assertEqual((back.x, back.y), (10, 20))
        self.assertAlmostEqual(back.w, 310, delta=1)

    def test_tank_min_size(self):
        self.assertEqual(logic.tank_min_size(821, 1059), Size(206, 265))
        self.assertEqual(logic.tank_min_size(320, 200), Size(80, 50))

    def test_larger_and_smaller(self):
        aspect = 821 / 1059
        big = Size(1920, 1050)
        minimum = logic.tank_min_size(821, 1059)
        self.assertEqual(
            logic.stepped_tank_size(
                Size(310, 400), SizeStep.LARGER, aspect, minimum, big
            ),
            Size(388, 500),
        )
        self.assertEqual(
            logic.stepped_tank_size(
                Size(310, 400), SizeStep.SMALLER, aspect, minimum, big
            ),
            Size(248, 320),
        )

    def test_larger_clamps_to_the_work_area(self):
        aspect = 821 / 1059
        minimum = logic.tank_min_size(821, 1059)
        # Height-bound on a landscape screen.
        self.assertEqual(
            logic.stepped_tank_size(
                Size(700, 903),
                SizeStep.LARGER,
                aspect,
                minimum,
                Size(1920, 1050),
            ),
            Size(814, 1050),
        )
        # Width-bound for a wide machine.
        self.assertEqual(
            logic.stepped_tank_size(
                Size(1000, 625),
                SizeStep.LARGER,
                1.6,
                Size(80, 50),
                Size(1100, 2000),
            ),
            Size(1100, 688),
        )

    def test_smaller_clamps_to_the_minimum(self):
        aspect = 821 / 1059
        minimum = logic.tank_min_size(821, 1059)
        self.assertEqual(
            logic.stepped_tank_size(
                Size(220, 284),
                SizeStep.SMALLER,
                aspect,
                minimum,
                Size(1920, 1050),
            ),
            Size(206, 266),
        )

    def test_minimum_wins_on_a_tiny_monitor(self):
        size = logic.stepped_tank_size(
            Size(100, 100),
            SizeStep.LARGER,
            1.0,
            Size(200, 200),
            Size(150, 150),
        )
        self.assertEqual(size, Size(200, 200))

    def test_aspect_snap_shrinks_the_side_that_overshoots(self):
        # A Macintosh Plus case (821 x 1059) dragged too wide, then too
        # tall: the other side stays, so the case fills what was asked.
        plus = 821 / 1059
        self.assertEqual(
            logic.aspect_snapped(Size(900, 800), plus), Size(620, 800)
        )
        self.assertEqual(
            logic.aspect_snapped(Size(620, 1100), plus), Size(620, 800)
        )

    def test_aspect_snap_leaves_rounding_alone(self):
        plus = 821 / 1059
        self.assertIsNone(logic.aspect_snapped(Size(620, 800), plus))
        self.assertIsNone(logic.aspect_snapped(Size(621, 800), plus))
        self.assertIsNone(
            logic.aspect_snapped(Size(621, 800), plus, Size(620, 800))
        )

    def test_aspect_snap_follows_a_one_edge_drag(self):
        # The Bare tank (320 x 200) at 640 x 400 with one edge dragged:
        # the dragged side stays and the other follows, rather than
        # snapping back to where it was.
        bare = 320 / 200
        settled = Size(640, 400)
        self.assertEqual(
            logic.aspect_snapped(Size(800, 400), bare, settled),
            Size(800, 500),
        )
        self.assertEqual(
            logic.aspect_snapped(Size(640, 500), bare, settled),
            Size(800, 500),
        )
        self.assertEqual(
            logic.aspect_snapped(Size(480, 400), bare, settled),
            Size(480, 300),
        )

    def test_aspect_snap_keeps_a_one_edge_drag_inside_the_limit(self):
        bare = 320 / 200
        self.assertEqual(
            logic.aspect_snapped(
                Size(1900, 400), bare, Size(640, 400), Size(1920, 1080)
            ),
            Size(1728, 1080),
        )

    def test_aspect_snap_shrinks_a_corner_drag(self):
        # Both sides moved: keep inside what was dragged out.
        plus = 821 / 1059
        self.assertEqual(
            logic.aspect_snapped(Size(900, 850), plus, Size(620, 800)),
            Size(659, 850),
        )
        self.assertEqual(
            logic.aspect_snapped(Size(700, 1100), plus, Size(620, 800)),
            Size(700, 903),
        )

    def test_intersects_any(self):
        monitors = [Rect(0, 0, 1920, 1080), Rect(1920, 0, 1280, 1024)]
        self.assertTrue(
            logic.intersects_any(Rect(-100, -100, 150, 150), monitors)
        )
        self.assertTrue(
            logic.intersects_any(Rect(3000, 900, 400, 400), monitors)
        )
        self.assertFalse(
            logic.intersects_any(Rect(3300, 0, 100, 100), monitors)
        )
        self.assertFalse(
            logic.intersects_any(Rect(-100, 0, 100, 100), monitors)
        )

    def test_centered(self):
        self.assertEqual(
            logic.centered(Size(640, 400), Rect(0, 30, 1920, 1050)),
            Rect(640, 355, 640, 400),
        )


class TestClientOpenPosition(unittest.TestCase):
    """Where a client window maps on X11: its saved position only while a
    patch of at least TANK_GRAB_MIN of it still lands on some work area
    (a frame saved under a panel or on an unplugged display would restore
    where nobody can grab it), else beside the tank."""

    # 1920x1080 monitor with a 40 px bottom panel: the work area stops at
    # y=1040, the monitor rect does not.
    MONITOR = Rect(0, 0, 1920, 1080)
    AREA = Rect(0, 0, 1920, 1040)
    AREAS = [AREA]
    TANK = Rect(100, 100, 310, 400)
    SIZE = Size(380, 330)

    _UNSET = object()

    def pos(self, saved, areas=None, tank_area=_UNSET):
        return logic.client_open_position(
            saved,
            self.SIZE,
            self.AREAS if areas is None else areas,
            self.TANK,
            self.AREA if tank_area is self._UNSET else tank_area,
        )

    def test_saved_position_on_a_work_area_is_restored(self):
        saved = logic.SavedFrame(380, 330, 600, 200)
        self.assertEqual(self.pos(saved), (600, 200))

    def test_title_bar_above_a_bottom_panel_still_restores(self):
        # The title bar (top 23 px, y 1000..1023) lies fully inside the
        # work area (ends at 1040), so the window can be dragged even
        # though its lower half sits under the panel.
        saved = logic.SavedFrame(380, 330, 1500, 1000)
        self.assertEqual(self.pos(saved), (1500, 1000))

    def test_title_bar_under_a_top_panel_goes_beside_the_tank(self):
        # A 40 px panel at the top: the work area starts at y=40. The
        # window's lower half is on screen but its title bar is covered —
        # a client window moves only by its title bar, so it must not
        # restore where it cannot be grabbed.
        top_panel_areas = [Rect(0, 40, 1920, 1000)]
        saved = logic.SavedFrame(380, 330, 600, 20)
        self.assertEqual(self.pos(saved, areas=top_panel_areas), (422, 100))

    def test_folded_window_with_its_title_bar_on_screen_is_restored(self):
        # Folded, a client window is only its title bar (23 px tall —
        # below the tank's 44 px): the strip rule still restores it.
        saved = logic.SavedFrame(380, 23, 600, 200)
        self.assertEqual(self.pos(saved), (600, 200))

    def test_a_sliver_of_work_area_goes_beside_the_tank(self):
        # 20 px wide overlap with the work area: below the 64 px minimum.
        saved = logic.SavedFrame(380, 330, 1900, 200)
        self.assertEqual(self.pos(saved), (422, 100))

    def test_exactly_the_grab_minimum_is_restored(self):
        saved = logic.SavedFrame(380, 330, 1856, 996)
        self.assertEqual(self.pos(saved), (1856, 996))

    def test_a_display_since_unplugged_goes_beside_the_tank(self):
        # Saved on a second monitor at x=2000; only the first is attached.
        saved = logic.SavedFrame(380, 330, 2000, 100)
        self.assertEqual(self.pos(saved), (422, 100))

    def test_saved_size_without_a_position_goes_beside_the_tank(self):
        self.assertEqual(self.pos(logic.SavedFrame(380, 330)), (422, 100))

    def test_no_saved_frame_goes_beside_the_tank(self):
        self.assertEqual(self.pos(None), (422, 100))

    def test_beside_the_tank_flips_left_when_the_right_does_not_fit(self):
        tank = Rect(1500, 100, 310, 400)
        self.assertEqual(
            logic.client_open_position(
                None, self.SIZE, self.AREAS, tank, self.AREA
            ),
            (1108, 100),
        )

    def test_no_work_area_and_no_saved_position_is_none(self):
        self.assertIsNone(self.pos(None, tank_area=None))


class TestClientGrabbable(unittest.TestCase):
    """A client window moves only by its title bar (the page posts
    dragWindow from a titlebar pointerdown), so the grab rule asks for a
    piece of the title-bar strip, not of the window — and a folded window
    (23 px tall, below the tank's 44 px) is its own title bar."""

    AREA = Rect(0, 0, 1920, 1040)

    def test_title_bar_fully_on_a_work_area_is_grabbable(self):
        self.assertTrue(
            logic.client_grabbable_on_any(Rect(600, 200, 380, 330), [self.AREA])
        )

    def test_lower_half_under_a_panel_with_title_bar_visible(self):
        # Title bar y 1000..1023 is inside the work area (ends 1040).
        self.assertTrue(
            logic.client_grabbable_on_any(Rect(1500, 1000, 380, 330), [self.AREA])
        )

    def test_title_bar_under_a_top_panel_is_not_grabbable(self):
        # 40 px top panel: only 3 px of the 23 px strip stay visible.
        top = Rect(0, 40, 1920, 1000)
        self.assertFalse(
            logic.client_grabbable_on_any(Rect(600, 20, 380, 330), [top])
        )
        self.assertFalse(
            logic.client_grabbable_on_any(Rect(600, 30, 380, 330), [top])
        )

    def test_folded_window_is_its_own_title_bar(self):
        # 23 px tall: the strip is the whole window; on a work area it
        # is grabbable (the old whole-frame 64x44 rule rejected it).
        self.assertTrue(
            logic.client_grabbable_on_any(Rect(600, 200, 380, 23), [self.AREA])
        )
        self.assertFalse(
            logic.client_grabbable_on_any(Rect(600, -30, 380, 23), [self.AREA])
        )

    def test_title_bar_needs_64_px_of_width(self):
        self.assertTrue(
            logic.client_grabbable_on_any(Rect(1856, 200, 380, 330), [self.AREA])
        )
        self.assertFalse(
            logic.client_grabbable_on_any(Rect(1857, 200, 380, 330), [self.AREA])
        )

    def test_off_every_work_area_is_not_grabbable(self):
        self.assertFalse(
            logic.client_grabbable_on_any(Rect(2000, 100, 521, 381), [self.AREA])
        )


class TestClientWindowState(unittest.TestCase):
    FRAME = Rect(100, 50, 521, 381)

    def test_shade_and_unshade(self):
        state = ClientWindowState(logic.OVERVIEW)
        folded = state.shade(self.FRAME)
        self.assertEqual(folded, Rect(100, 50, 521, 23))
        self.assertTrue(state.shaded)
        self.assertEqual(state.hints(), logic.Size(361, 23))
        self.assertEqual(state.unshade(folded), self.FRAME)
        self.assertFalse(state.shaded)
        self.assertEqual(state.hints(), logic.Size(361, 201))

    def test_load_time_unshade_is_a_no_op(self):
        state = ClientWindowState(logic.OVERVIEW)
        self.assertIsNone(state.unshade(self.FRAME))
        self.assertFalse(state.shaded)

    def test_first_capture_wins(self):
        state = ClientWindowState(logic.OVERVIEW)
        folded = state.shade(self.FRAME)
        # A reload while folded re-sends the fold from the sliver.
        self.assertEqual(state.shade(folded), folded)
        self.assertEqual(state.unshade(folded).h, 381)

    def test_capture_is_at_least_the_minimum(self):
        state = ClientWindowState(logic.OVERVIEW)
        state.shade(Rect(0, 0, 521, 100))
        self.assertEqual(state.unshade(Rect(0, 0, 521, 23)).h, 201)
        fixed = ClientWindowState(logic.PREFS)
        fixed.shade(Rect(0, 0, 565, 23))
        self.assertEqual(fixed.unshade(Rect(0, 0, 565, 23)).h, 518)

    def test_fixed_window_hints(self):
        state = ClientWindowState(logic.PREFS)
        self.assertEqual(state.hints(), logic.Size(565, 518))
        state.shade(Rect(0, 0, 565, 518))
        self.assertEqual(state.hints(), logic.Size(565, 23))

    def test_zoom_toggles(self):
        state = ClientWindowState(logic.OVERVIEW)
        user = Rect(200, 100, 700, 600)
        standard = state.zoom(user, None)
        self.assertEqual(standard, Rect(200, 100, 521, 381))
        self.assertEqual(state.zoom(standard, None), user)
        # At standard with no user frame to go back to: nothing.
        self.assertIsNone(state.zoom(standard, None))

    def test_zoom_standard_frame_stays_in_work_area(self):
        state = ClientWindowState(logic.ADDONS)
        area = Rect(0, 30, 800, 570)
        self.assertEqual(
            state.zoom(Rect(700, 500, 450, 310), area),
            Rect(179, 159, 621, 441),
        )
        self.assertEqual(
            state.standard_frame(Rect(-50, 0, 450, 310), area),
            Rect(0, 30, 621, 441),
        )

    def test_zoom_ignored_when_shaded_or_fixed(self):
        state = ClientWindowState(logic.STATS)
        state.shade(Rect(0, 0, 400, 400))
        self.assertIsNone(state.zoom(Rect(0, 0, 400, 23), None))
        self.assertIsNone(
            ClientWindowState(logic.PREFS).zoom(Rect(0, 0, 565, 457), None)
        )

    def test_reopen_expands_a_window_closed_while_folded(self):
        state = ClientWindowState(logic.STATS)
        folded = state.shade(Rect(5, 6, 380, 640))
        self.assertEqual(state.reopen(folded), Rect(5, 6, 380, 640))
        self.assertFalse(state.shaded)
        self.assertIsNone(state.reopen(Rect(5, 6, 380, 640)))

    def test_reopen_grows_a_saved_sliver(self):
        state = ClientWindowState(logic.STATS)
        self.assertEqual(
            state.reopen(Rect(5, 6, 380, 23)), Rect(5, 6, 380, 330)
        )

    def test_folded_window_saves_its_expanded_frame(self):
        state = ClientWindowState(logic.OVERVIEW)
        folded = state.shade(self.FRAME)
        self.assertEqual(state.frame_to_save(folded), self.FRAME)
        self.assertEqual(
            ClientWindowState(logic.OVERVIEW).frame_to_save(self.FRAME),
            self.FRAME,
        )

    def test_specs_match_the_macos_shell(self):
        # Read from the Mac app itself, so a change there that misses
        # this shell fails here.
        swift = (LINUX_DIR.parent / "macos" / "Finsical.swift").read_text()
        size = r"NSSize\(width: (\d+), height: (\d+)\)"
        spec = re.compile(
            r"OsmiumWindowSpec\(\s*url: page\(\"([^\"]+)\"\), "
            r"title: \"([^\"]+)\",\s*frameKey: \"([^\"]+)\", "
            rf"size: {size}(?:,\s*minSize: (?:{size}|nil))?\)"
        )
        macos = [
            (
                page,
                title,
                key,
                Size(int(w), int(h)),
                Size(int(mw), int(mh)) if mw else None,
            )
            for page, title, key, w, h, mw, mh in spec.findall(swift)
        ]
        self.assertEqual(
            len(macos),
            len(logic.CLIENT_SPECS),
            "the pattern no longer matches every OsmiumWindowSpec in"
            " Finsical.swift; its formatting likely changed",
        )
        self.assertEqual(
            [
                (s.page, s.title, s.frame_key, s.size, s.min_size)
                for s in logic.CLIENT_SPECS
            ],
            macos,
        )
        self.assertEqual(logic.STATS.url, "finsical://app/stats.html")


class TestStatePushes(unittest.TestCase):
    PLUS = {
        "id": "plus",
        "w": 821,
        "h": 1059,
        "shape": [{"x": 0, "y": 0, "w": 821, "h": 1059, "r": 0}],
        "mask": "assets/macintosh-plus.png",
        "hole": {"x": 102, "y": 129, "w": 618, "h": 451, "r": 0},
    }

    def test_parse_machine(self):
        m = logic.parse_machine({"op": "state", "machine": self.PLUS})
        self.assertEqual(
            m,
            logic.Machine(
                "plus",
                821.0,
                1059.0,
                (BoxRect(0, 0, 821, 1059),),
                "assets/macintosh-plus.png",
                BoxRect(102, 129, 618, 451),
            ),
        )

    def test_bare_machine(self):
        m = logic.parse_machine(
            {
                "machine": {
                    "id": "bare",
                    "w": 320,
                    "h": 200,
                    "shape": [{"x": 0, "y": 0, "w": 320, "h": 200}],
                    "mask": None,
                    "hole": None,
                }
            }
        )
        self.assertEqual((m.mask, m.hole, len(m.shape)), (None, None, 1))

    def test_malformed_machines(self):
        for machine in (
            None,
            "plus",
            {"id": "x", "w": 0, "h": 10},
            {"id": 3, "w": 1, "h": 1},
            {"id": "x", "w": True, "h": 1},
            {"id": "x", "w": 1},
            {"id": "x", "w": float("inf"), "h": 1},
        ):
            with self.subTest(machine=machine):
                self.assertIsNone(logic.parse_machine({"machine": machine}))

    def test_machine_tolerates_bad_parts(self):
        raw = dict(
            self.PLUS,
            shape=[{"x": 0}, "rect", {"x": 1, "y": 2, "w": 3, "h": 4}],
            mask="",
            hole={"x": 1, "y": 2, "w": 3},
        )
        m = logic.parse_machine({"machine": raw})
        self.assertEqual(
            (m.shape, m.mask, m.hole), ((BoxRect(1, 2, 3, 4),), None, None)
        )

    def test_update_status(self):
        s = logic.TankStatus()
        s = logic.update_status(
            s,
            {
                "crt": {"on": True, "available": True},
                "lighting": {"mode": "clock"},
                "sound": {"muted": True},
                "paused": True,
            },
        )
        self.assertEqual(s, logic.TankStatus(True, True, True, True, True))
        s = logic.update_status(s, {"lighting": {"lamp": False}})
        self.assertEqual(s, logic.TankStatus(True, True, False, True, True))
        # Absent or malformed groups keep their values.
        self.assertEqual(
            logic.update_status(s, {"crt": "on", "paused": "yes"}), s
        )

    def test_update_status_arrange(self):
        s = logic.update_status(logic.TankStatus(), {"arrange": True})
        self.assertEqual(s, logic.TankStatus(arrange_on=True))
        s = logic.update_status(s, {"arrange": False})
        self.assertFalse(s.arrange_on)
        # Absent or non-boolean values keep the flag.
        s = logic.update_status(s, {"arrange": True})
        self.assertEqual(logic.update_status(s, {}), s)
        self.assertEqual(logic.update_status(s, {"arrange": "yes"}), s)

    def test_pause_label(self):
        self.assertEqual(logic.pause_label(False), "Pause Simulation")
        self.assertEqual(logic.pause_label(True), "Resume Simulation")


class TestScripts(unittest.TestCase):
    def test_bus_script_escapes_line_separators(self):
        text = json.dumps({"op": "x", "s": "a b c"}, ensure_ascii=False)
        script = logic.bus_delivery_script(text)
        self.assertNotIn(" ", script)
        self.assertNotIn(" ", script)
        self.assertEqual(
            script,
            "window.__bus ? (window.__bus("
            '{"op": "x", "s": "a\\u2028b\\u2029c"}), undefined) : \'dropped\'',
        )

    def test_tank_call_script(self):
        # The whole script, as macos/Finsical.swift sends it: a partial
        # match once let a stray brace through.
        self.assertEqual(
            logic.tank_call_script("togglePause"),
            "window.finsical?.togglePause ? window.finsical.togglePause()"
            " : (() => { throw new Error("
            "'window.finsical.togglePause missing') })()",
        )
        with self.assertRaises(ValueError):
            logic.tank_call_script("alert")

    def test_toggle_arrange_is_callable(self):
        self.assertIn("toggleArrange", logic.TANK_FUNCTIONS)
        self.assertEqual(
            logic.tank_call_script("toggleArrange"),
            "window.finsical?.toggleArrange"
            " ? window.finsical.toggleArrange()"
            " : (() => { throw new Error("
            "'window.finsical.toggleArrange missing') })()",
        )

    def test_save_reply_warning(self):
        # A landed save (true, or the old undefined) logs nothing.
        self.assertIsNone(logic.save_reply_warning(True, None))
        self.assertIsNone(logic.save_reply_warning(None, None))
        # A false reply means the page's write did not land.
        self.assertEqual(
            logic.save_reply_warning(False, None),
            "the tank save did not land before quitting "
            "(storage full or blocked)",
        )
        # WebKit hands the reply over wrapped (a JSC.Value, #514), so
        # a wrapped false warns and a wrapped true does not.
        self.assertEqual(
            logic.save_reply_warning(JscValue(False), None),
            "the tank save did not land before quitting "
            "(storage full or blocked)",
        )
        self.assertIsNone(logic.save_reply_warning(JscValue(True), None))
        # A JS error from the call itself.
        self.assertEqual(
            logic.save_reply_warning(None, "boom"),
            "the tank could not save before quitting: boom",
        )

    def test_scripts_have_balanced_brackets(self):
        scripts = [
            logic.tank_call_script(f) for f in sorted(logic.TANK_FUNCTIONS)
        ]
        scripts.append(logic.bus_delivery_script('{"op": "a", "s": "b"}'))
        pairs = {")": "(", "}": "{", "]": "["}
        for script in scripts:
            with self.subTest(script=script):
                stack = []
                for char in script:
                    if char in "({[":
                        stack.append(char)
                    elif char in pairs:
                        self.assertTrue(stack and stack.pop() == pairs[char])
                self.assertEqual(stack, [])


def grid(rows):
    """An alpha buffer from strings: '#' opaque, '.' clear, '+' 249."""
    values = {"#": 255, ".": 0, "+": 249, "=": 250}
    return (
        bytearray(values[c] for row in rows for c in row),
        len(rows[0]),
        len(rows),
    )


def render(alpha, width):
    names = {255: "#", 0: ".", 249: "+", 250: "="}
    return [
        "".join(names[v] for v in alpha[i : i + width])
        for i in range(0, len(alpha), width)
    ]


class TestInteriorFill(unittest.TestCase):
    def test_enclosed_gap_fills_and_edge_gaps_stay(self):
        alpha, w, h = grid(
            [
                "..#####..",
                "..#...#..",
                "..#####..",
                "..##.##..",
                ".........",
                "###...###",
                "#.#...#.#",
                "###...###",
            ]
        )
        logic.fill_interior(alpha, w, h)
        self.assertEqual(
            render(alpha, w),
            [
                "..#####..",
                "..#####..",
                "..#####..",
                "..##.##..",
                ".........",
                "###...###",
                "###...###",
                "###...###",
            ],
        )

    def test_diagonal_contact_does_not_connect(self):
        alpha, w, h = grid([".####", "#.###", "##.##", "#####"])
        logic.fill_interior(alpha, w, h)
        self.assertEqual(
            render(alpha, w), [".####", "#####", "#####", "#####"]
        )

    def test_threshold(self):
        # 249 is still clear enough to pass; 250 blocks.
        alpha, w, h = grid(["#+###", "#.#.#", "#####"])
        logic.fill_interior(alpha, w, h)
        self.assertEqual(render(alpha, w), ["#+###", "#.###", "#####"])
        alpha, w, h = grid(["#=###", "#.#.#", "#####"])
        logic.fill_interior(alpha, w, h)
        self.assertEqual(render(alpha, w), ["#####", "#####", "#####"])

    def test_winding_channel_reaches_the_border(self):
        alpha, w, h = grid(
            ["#######", "#.....#", "#.###.#", "#.#.#.#", "#.#.#..", "#######"]
        )
        logic.fill_interior(alpha, w, h)
        self.assertEqual(
            render(alpha, w),
            ["#######", "#.....#", "#.###.#", "#.###.#", "#.###..", "#######"],
        )

    def test_large_ring(self):
        w = h = 400
        alpha = bytearray(w * h)
        for y in range(50, 350):
            for x in range(50, 350):
                inside = 60 <= x < 340 and 60 <= y < 340
                alpha[y * w + x] = 0 if inside else 255
        logic.fill_interior(alpha, w, h)
        self.assertEqual(alpha[200 * w + 200], 255)
        self.assertEqual(alpha[10 * w + 10], 0)
        self.assertEqual(sum(1 for a in alpha if a == 255), 300 * 300)

    def test_size_mismatch(self):
        with self.assertRaises(ValueError):
            logic.fill_interior(bytearray(5), 2, 2)

    def test_fill_rect_opaque_clips(self):
        alpha, w, h = grid(["....", "....", "...."])
        logic.fill_rect_opaque(alpha, w, h, 2, -1, 9, 2)
        self.assertEqual(render(alpha, w), ["..##", "..##", "...."])

    def test_scaled_shape_rects(self):
        shape = (BoxRect(0, 0, 320, 200), BoxRect(10.5, 3, 0.1, 0))
        self.assertEqual(
            logic.scaled_shape_rects(shape, 0.5), [Rect(0, 0, 160, 100)]
        )


class TestTankFrames(unittest.TestCase):
    AREA = Rect(0, 30, 1920, 1050)

    def test_grabbable_needs_a_patch_not_a_sliver(self):
        areas = [self.AREA, Rect(1920, 0, 1280, 1024)]
        self.assertTrue(
            logic.grabbable_on_any(Rect(100, 100, 300, 400), areas)
        )
        # 1 px of the frame on screen is a lost window.
        self.assertFalse(
            logic.grabbable_on_any(Rect(-299, 100, 300, 400), areas)
        )
        # Exactly the minimum patch counts; one less does not.
        self.assertTrue(
            logic.grabbable_on_any(Rect(-236, 0, 300, 400), [self.AREA])
        )
        self.assertFalse(
            logic.grabbable_on_any(Rect(-237, 0, 300, 400), [self.AREA])
        )
        self.assertFalse(
            logic.grabbable_on_any(Rect(100, -370, 300, 400), [self.AREA])
        )
        self.assertFalse(logic.grabbable_on_any(Rect(0, 0, 300, 400), []))

    def test_clamp_to_visible_moves_but_never_resizes(self):
        area = self.AREA
        self.assertEqual(
            logic.clamp_to_visible(Rect(10, 900, 300, 400), area),
            Rect(10, 680, 300, 400),
        )
        self.assertEqual(
            logic.clamp_to_visible(Rect(-50, 0, 300, 400), area),
            Rect(0, 30, 300, 400),
        )
        self.assertEqual(
            logic.clamp_to_visible(Rect(1800, 100, 300, 400), area),
            Rect(1620, 100, 300, 400),
        )
        # Larger than the work area: pinned to its top-left.
        self.assertEqual(
            logic.clamp_to_visible(Rect(50, 90, 2000, 1200), area),
            Rect(0, 30, 2000, 1200),
        )
        inside = Rect(100, 100, 300, 400)
        self.assertEqual(logic.clamp_to_visible(inside, area), inside)


class TestPlacedMachineFrame(unittest.TestCase):
    """A tank window resized by a machine-case change, kept reachable in
    the work area: moved there where the app can place windows (X11),
    shrunk to fit at the case's aspect where it cannot (Wayland leaves
    placement to the compositor; only the size can be set)."""

    AREA = Rect(0, 30, 1920, 1050)
    PLUS = 821 / 1059

    def test_x11_moves_like_clamp_to_visible(self):
        frame = Rect(10, 900, 300, 400)
        self.assertEqual(
            logic.placed_machine_frame(frame, self.AREA, True),
            Rect(10, 680, 300, 400),
        )

    def test_wayland_keeps_a_fitting_frame(self):
        frame = Rect(10, 20, 310, 400)
        self.assertEqual(
            logic.placed_machine_frame(frame, self.AREA, False), frame
        )

    def test_wayland_shrinks_a_too_tall_frame_keeping_aspect(self):
        # A taller case after a swap: height-bound on the work area.
        frame = Rect(10, 20, 900, 1162)
        new = logic.placed_machine_frame(frame, self.AREA, False)
        self.assertEqual((new.x, new.y), (10, 20))
        self.assertEqual(new.h, 1050)
        self.assertAlmostEqual(new.w / new.h, self.PLUS, delta=0.01)

    def test_wayland_shrinks_a_too_wide_frame(self):
        # A wide case (aspect 2.0): the work area's width binds.
        frame = Rect(10, 20, 2500, 1250)
        new = logic.placed_machine_frame(frame, self.AREA, False)
        self.assertEqual((new.x, new.y, new.w), (10, 20, 1920))
        self.assertEqual(new.h, 960)
        self.assertAlmostEqual(new.w / new.h, 2.0, delta=0.01)

    def test_wayland_pins_the_top_left(self):
        new = logic.placed_machine_frame(Rect(-500, -700, 900, 1162), self.AREA, False)
        self.assertEqual((new.x, new.y), (-500, -700))

    def test_bare_tank_has_a_thin_drag_strip(self):
        self.assertEqual(logic.drag_strip_height("bare"), 8)
        self.assertEqual(logic.drag_strip_height("zen-bare"), 8)
        self.assertEqual(logic.drag_strip_height("zen-plus"), 8)
        self.assertEqual(logic.drag_strip_height("plus"), 22)
        self.assertEqual(logic.drag_strip_height(None), 22)


class TestNeedsUtf8Locale(unittest.TestCase):
    def test_missing_locale_falls_back(self):
        self.assertTrue(logic.needs_utf8_locale(False, "ANSI_X3.4-1968"))
        self.assertTrue(logic.needs_utf8_locale(False, "UTF-8"))

    def test_ascii_charset_falls_back(self):
        self.assertTrue(logic.needs_utf8_locale(True, "ANSI_X3.4-1968"))

    def test_utf8_and_other_charsets_stay(self):
        self.assertFalse(logic.needs_utf8_locale(True, "UTF-8"))
        self.assertFalse(logic.needs_utf8_locale(True, "ISO-8859-1"))


class TestEnsureUtf8Locale(unittest.TestCase):
    """app._ensure_utf8_locale in a child process: it changes the
    process's locale and environment."""

    _CHILD = (
        "import os\n"
        "from finsical_shell import app\n"
        "app._ensure_utf8_locale()\n"
        "print(os.environ.get('LC_ALL', '<unset>'))\n"
    )

    def _lc_all_after(self, **locale_env: str) -> str:
        env = {
            k: v
            for k, v in os.environ.items()
            if not k.startswith(("LANG", "LC_"))
        }
        env.update(locale_env)
        env["PYTHONPATH"] = str(pathlib.Path(__file__).parents[1])
        result = subprocess.run(
            [sys.executable, "-c", self._CHILD],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        return result.stdout.strip()

    def test_missing_locale_switches_the_environment(self):
        self.assertEqual(
            self._lc_all_after(LANG="xx_XX.UTF-8"),
            logic.UTF8_FALLBACK_LOCALE,
        )

    def test_utf8_locale_is_left_alone(self):
        self.assertEqual(self._lc_all_after(LANG="C.UTF-8"), "<unset>")


class TestMenuBar(unittest.TestCase):
    def test_offers_every_menu_action_once(self):
        bar = [
            a for menu in logic.MENU_BAR for a in menu.actions if a is not None
        ]
        menu = [e.action for e in logic.APP_MENU if e is not None]
        self.assertEqual(sorted(bar), sorted(menu))
        self.assertEqual(len(bar), len(set(bar)))

    def test_no_empty_groups(self):
        for menu in logic.MENU_BAR:
            actions = menu.actions
            self.assertIsNotNone(actions[0], menu.title)
            self.assertIsNotNone(actions[-1], menu.title)
            for a, b in zip(actions, actions[1:]):
                self.assertFalse(a is None and b is None, menu.title)

    def test_shortcuts(self):
        self.assertEqual(
            logic.dbusmenu_shortcut("<Control><Shift>s"),
            ["Control", "Shift", "S"],
        )
        self.assertEqual(
            logic.dbusmenu_shortcut("<Control>comma"), ["Control", ","]
        )
        self.assertEqual(logic.dbusmenu_shortcut("F1"), ["F1"])
        self.assertEqual(
            logic.dbusmenu_shortcut("<Control>KP_Add"), ["Control", "KP_Add"]
        )
        self.assertIsNone(logic.dbusmenu_shortcut("<Hyper>x"))
        self.assertIsNone(logic.dbusmenu_shortcut("<Control>"))


class TestWebFilesList(unittest.TestCase):
    """Both packaging scripts must ship the same web files, and every
    page web/ has must be in the list: a page the WEB_FILES lists miss
    would be absent from the packages and 404 at run time (the build
    scripts also compare dist/ against the list after npm run build)."""

    def _web_files(self, name: str) -> tuple:
        text = (LINUX_DIR / name).read_text(encoding="utf-8")
        match = re.search(r"readonly WEB_FILES=\(([^)]*)\)", text)
        assert match is not None, name
        return tuple(match.group(1).split())

    def test_both_scripts_list_the_same_web_files(self):
        self.assertEqual(
            self._web_files("build-deb.sh"),
            self._web_files("build-tarball.sh"),
        )

    def test_every_web_page_and_its_scripts_are_listed(self):
        listed = set(self._web_files("build-deb.sh"))
        web_dir = LINUX_DIR.parent / "web"
        pages = sorted(web_dir.glob("*.html"))
        with_script = 0
        for page in pages:
            with self.subTest(page=page.name):
                self.assertIn(page.name, listed)
                # Read which scripts the page loads: a page may also draw
                # itself without a bundle.
                scripts = re.findall(
                    r'<script[^>]*\ssrc="([^"]+)"',
                    page.read_text(encoding="utf-8"),
                )
                with_script += bool(scripts)
                for js in scripts:
                    ts = "main.ts" if js == "bundle.js" else js[:-3] + ".ts"
                    self.assertTrue((web_dir / ts).is_file(), ts)
                    self.assertIn(js, listed)
        self.assertGreaterEqual(with_script, 2)


class TestSandboxBlocked(unittest.TestCase):
    def test_blocked_only_when_restricted_and_unprofiled(self):
        self.assertTrue(logic.sandbox_blocked("1\n", "unconfined\n"))
        # The .deb's profile, unconfined but named.
        self.assertFalse(
            logic.sandbox_blocked("1\n", "finsical (unconfined)\n")
        )
        self.assertFalse(logic.sandbox_blocked("0\n", "unconfined\n"))
        self.assertFalse(logic.sandbox_blocked("1\n", "finsical (enforce)\n"))
        self.assertTrue(logic.sandbox_blocked("1\n", "unconfined (enforce)\n"))

    def test_no_apparmor_is_not_blocked(self):
        self.assertFalse(logic.sandbox_blocked(None, None))
        self.assertFalse(logic.sandbox_blocked("1\n", None))
        self.assertFalse(logic.sandbox_blocked(None, "unconfined\n"))

    def test_label_may_end_in_nul(self):
        self.assertTrue(logic.sandbox_blocked("1", "unconfined\x00\n"))


class TestTankExport(unittest.TestCase):
    """Export Tank: the page posts {op: "saveTank", name, json}; the shell
    caps the payload, sanitizes the name, and writes the file."""

    def test_decodes_capped_json_text(self):
        self.assertEqual(logic.decode_tank_export('{"v": 2}'), '{"v": 2}')
        self.assertIsNone(logic.decode_tank_export(None))
        self.assertIsNone(logic.decode_tank_export(42))
        self.assertIsNone(logic.decode_tank_export(b"bytes"))
        big = "x" * (logic.TANK_EXPORT_MAX_BYTES + 1)
        self.assertIsNone(logic.decode_tank_export(big))
        edge = "x" * logic.TANK_EXPORT_MAX_BYTES
        self.assertEqual(logic.decode_tank_export(edge), edge)

    def test_page_file_name_loses_directories(self):
        self.assertEqual(
            logic.page_file_name("finsical-tank.fins", "d.fins"),
            "finsical-tank.fins",
        )
        self.assertEqual(logic.page_file_name("../../etc/passwd", "d.fins"), "passwd")
        self.assertEqual(logic.page_file_name("a\\b.fins", "d.fins"), "b.fins")
        for bad in (None, "", "..", "dir/", 5):
            with self.subTest(bad=bad):
                self.assertEqual(logic.page_file_name(bad, "d.fins"), "d.fins")
        # picture_file_name is the same rule with its own default.
        self.assertEqual(
            logic.picture_file_name("../../etc/passwd"),
            logic.page_file_name("../../etc/passwd", logic.DEFAULT_PICTURE_NAME),
        )

    def test_write_file_atomic_or_direct(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "tank.fins")
            logic.write_file_atomic_or_direct(path, b"one", 0o644)
            logic.write_file_atomic_or_direct(path, b"two", 0o644)
            with open(path, "rb") as f:
                self.assertEqual(f.read(), b"two")
            self.assertEqual(os.listdir(d), ["tank.fins"])
            with self.assertRaises(OSError):
                logic.write_file_atomic_or_direct(
                    os.path.join(d, "missing", "x.fins"), b"x"
                )

    def test_write_falls_back_when_only_the_file_is_writable(self):
        # The Flatpak's document portal grants the chosen file itself, not
        # the directory: the temporary file next to it is refused, a direct
        # write to the file works.
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "tank.fins")
            with open(path, "wb") as f:
                f.write(b"old")
            os.chmod(path, 0o666)
            os.chmod(d, 0o555)
            try:
                logic.write_file_atomic_or_direct(path, b"new", 0o644)
                with open(path, "rb") as f:
                    self.assertEqual(f.read(), b"new")
                self.assertEqual(os.listdir(d), ["tank.fins"])
            finally:
                os.chmod(d, 0o755)

    def test_a_failing_direct_write_keeps_the_old_content(self):
        # Under the portal only the direct write exists, and it must not
        # leave a half file: a write that stops after some bytes puts
        # the old content back and says so.
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "tank.fins")
            with open(path, "wb") as f:
                f.write(b"the whole old tank")
            os.chmod(path, 0o666)
            os.chmod(d, 0o555)  # the atomic temp file is refused
            real_open = builtins.open

            class HalfWrite:
                def __init__(self, f):
                    self._f = f
                    self._failed = False

                def write(self, b):
                    if not self._failed:
                        self._failed = True
                        self._f.write(b[:2])  # some bytes land, then it stops
                        raise OSError(28, "No space left on device")
                    return self._f.write(b)

                def __getattr__(self, name):
                    return getattr(self._f, name)

                def __enter__(self):
                    return self

                def __exit__(self, *exc):
                    return self._f.__exit__(*exc)

            def fake_open(p, mode="r", *a, **k):
                f = real_open(p, mode, *a, **k)
                if mode in ("r+b", "wb"):
                    return HalfWrite(f)
                return f

            try:
                with mock.patch("builtins.open", fake_open):
                    with self.assertRaises(OSError) as cm:
                        logic.write_file_atomic_or_direct(
                            path, b"brand new tank data", 0o644)
                self.assertIn("restored", str(cm.exception))
                with real_open(path, "rb") as f:
                    self.assertEqual(f.read(), b"the whole old tank")
            finally:
                os.chmod(d, 0o755)

    def test_a_direct_write_replaces_a_longer_old_file_exactly(self):
        # The direct write opens without truncating; a shorter new file
        # must not keep the old tail.
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "tank.fins")
            with open(path, "wb") as f:
                f.write(b"x" * 100)
            os.chmod(path, 0o666)
            os.chmod(d, 0o555)
            try:
                logic.write_file_atomic_or_direct(path, b"new", 0o644)
                with open(path, "rb") as f:
                    self.assertEqual(f.read(), b"new")
            finally:
                os.chmod(d, 0o755)

    def test_an_unreadable_old_file_is_never_opened_for_writing(self):
        # An old file that exists but cannot be read is NOT "no old file":
        # only FileNotFoundError means that. Any other read error must
        # raise before the file is opened, so the direct write can never
        # empty an old file it could not read.
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "tank.fins")
            with open(path, "wb") as f:
                f.write(b"the whole old tank")
            os.chmod(path, 0o200)  # write-only: the read fails
            real_open = builtins.open

            class FailWrite:
                def __init__(self, f):
                    self._f = f

                def write(self, b):
                    raise OSError(28, "No space left on device")

                def __getattr__(self, name):
                    return getattr(self._f, name)

            def fake_open(p, mode="r", *a, **k):
                f = real_open(p, mode, *a, **k)
                if mode == "wb":
                    return FailWrite(f)
                return f

            try:
                with mock.patch("builtins.open", fake_open):
                    with self.assertRaises(OSError) as cm:
                        logic._write_file_direct(path, b"new", 0o644)
                # The read error itself is reported, not a "restored" one.
                self.assertNotIn("restored", str(cm.exception))
                os.chmod(path, 0o600)
                with real_open(path, "rb") as f:
                    self.assertEqual(f.read(), b"the whole old tank")
            finally:
                os.chmod(path, 0o600)

    def test_a_failed_write_with_no_old_file_leaves_no_file_behind(self):
        # No old file and the write fails: the current code leaves an
        # empty file and says "restored". The truth: there was no previous
        # file, and the new one is removed.
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "tank.fins")
            real_open = builtins.open

            class FailWrite:
                def __init__(self, f):
                    self._f = f

                def write(self, b):
                    raise OSError(28, "No space left on device")

                def __getattr__(self, name):
                    return getattr(self._f, name)

            def fake_open(p, mode="r", *a, **k):
                f = real_open(p, mode, *a, **k)
                if mode == "wb":
                    return FailWrite(f)
                return f

            with mock.patch("builtins.open", fake_open):
                with self.assertRaises(OSError) as cm:
                    logic._write_file_direct(path, b"new tank", 0o644)
            msg = str(cm.exception)
            self.assertIn("no previous file", msg)
            self.assertNotIn("restored", msg)
            self.assertFalse(os.path.exists(path))

    def test_a_refused_open_does_not_touch_the_old_file(self):
        # Opening for writing can be refused (EMFILE, permission). That
        # must happen before the old file is truncated or changed, so the
        # old tank stays intact and the error is the open's own.
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "tank.fins")
            old = b'{"v":2,"fish":["Ann","Bob"]}'
            real_open = builtins.open

            def fake_open(p, mode="r", *a, **k):
                if p == path and mode == "r+b":
                    raise OSError(24, "Too many open files")
                return real_open(p, mode, *a, **k)

            for new in (b"short", b"x" * (len(old) + 50)):
                with self.subTest(new_len=len(new)):
                    with open(path, "wb") as f:
                        f.write(old)
                    with mock.patch("builtins.open", fake_open):
                        with self.assertRaises(OSError) as cm:
                            logic._write_file_direct(path, new, 0o644)
                    self.assertIn("Too many open files", str(cm.exception))
                    with real_open(path, "rb") as f:
                        self.assertEqual(f.read(), old)

    def test_a_failed_new_file_that_cannot_be_removed_is_reported(self):
        # No old file, the write fails, and removing the new file is also
        # refused: the message must not claim it was removed.
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "tank.fins")
            real_open = builtins.open

            class FailWrite:
                def __init__(self, f):
                    self._f = f

                def write(self, b):
                    raise OSError(28, "No space left on device")

                def __getattr__(self, name):
                    return getattr(self._f, name)

            def fake_open(p, mode="r", *a, **k):
                f = real_open(p, mode, *a, **k)
                if mode == "wb":
                    return FailWrite(f)
                return f

            with mock.patch("builtins.open", fake_open), mock.patch.object(
                logic.os, "unlink",
                side_effect=OSError(13, "Permission denied"),
            ):
                with self.assertRaises(OSError) as cm:
                    logic._write_file_direct(path, b"new tank", 0o644)
            msg = str(cm.exception)
            self.assertIn("no previous file", msg)
            self.assertIn("could not be removed", msg)
            self.assertNotIn("was removed", msg)
            self.assertTrue(os.path.exists(path))

    def test_direct_write_truncates_before_the_first_byte(self):
        # A shorter export written in place and a process death before the
        # truncate must not leave new data with the tail of the old file.
        # The file is opened first (so a refused open leaves it intact),
        # then truncated to the new length BEFORE the first write.
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "tank.fins")
            with open(path, "wb") as f:
                f.write(b"x" * 100)
            os.chmod(path, 0o666)
            os.chmod(d, 0o555)  # the atomic temp file is refused
            real_open = builtins.open
            sizes_at_write = []

            class Spy:
                def __init__(self, f):
                    self._f = f

                def write(self, data):
                    sizes_at_write.append(
                        os.fstat(self._f.fileno()).st_size)
                    return self._f.write(data)

                def __getattr__(self, name):
                    return getattr(self._f, name)

            def fake_open(p, mode="r", *a, **k):
                f = real_open(p, mode, *a, **k)
                if mode == "r+b":
                    return Spy(f)
                return f

            try:
                with mock.patch("builtins.open", fake_open):
                    logic.write_file_atomic_or_direct(path, b"new", 0o644)
                # At the first write: already the new length.
                self.assertEqual(sizes_at_write, [3])
                with real_open(path, "rb") as f:
                    self.assertEqual(f.read(), b"new")
            finally:
                os.chmod(d, 0o755)

    def test_autofeed_is_in_both_menus_the_status_and_the_bridge(self):
        actions = [e and e.action for e in logic.APP_MENU]
        self.assertEqual(actions[actions.index("feed") + 1], "autofeed")
        entries = {e.action: e for e in logic.APP_MENU if e is not None}
        self.assertEqual(entries["autofeed"].label, "Auto-Feed")
        self.assertEqual(entries["autofeed"].accels, ())
        tank = next(m for m in logic.MENU_BAR if m.title == "Tank")
        self.assertEqual(list(tank.actions)[list(tank.actions).index("feed") + 1],
                         "autofeed")
        self.assertIn("toggleAutoFeed", logic.TANK_FUNCTIONS)
        st = logic.update_status(logic.TankStatus(), {"autoFeed": True})
        self.assertTrue(st.auto_feed)
        st = logic.update_status(st, {"autoFeed": False})
        self.assertFalse(st.auto_feed)
        # A state push without autoFeed keeps the last value.
        st = logic.update_status(st, {"paused": True})
        self.assertFalse(st.auto_feed)
        self.assertTrue(st.paused)

    def test_a_failing_chmod_does_not_fail_a_saved_file(self):
        # The document portal's file system can refuse chmod; the file is
        # saved and must not be reported as a failed write because of it.
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "tank.fins")
            with mock.patch.object(
                logic.os, "chmod",
                side_effect=OSError(1, "Operation not permitted"),
            ):
                logic.write_file_atomic_or_direct(path, b"tank", 0o644)
            with open(path, "rb") as f:
                self.assertEqual(f.read(), b"tank")

    def test_export_and_import_are_in_the_menus_and_the_bridge(self):
        actions = [e and e.action for e in logic.APP_MENU]
        self.assertEqual(actions[actions.index("picture") + 1], "undo-backdrop")
        self.assertEqual(actions[actions.index("undo-backdrop") + 1], "export-tank")
        self.assertEqual(actions[actions.index("export-tank") + 1], "import-tank")
        entries = {e.action: e for e in logic.APP_MENU if e is not None}
        self.assertEqual(entries["export-tank"].label, "Export Tank…")
        self.assertEqual(entries["import-tank"].label, "Import Tank…")
        self.assertEqual(entries["export-tank"].accels, ())
        self.assertEqual(entries["import-tank"].accels, ())
        tank = next(m for m in logic.MENU_BAR if m.title == "Tank")
        self.assertEqual(list(tank.actions).count("export-tank"), 1)
        self.assertEqual(list(tank.actions).count("import-tank"), 1)
        self.assertIn("exportTank", logic.TANK_FUNCTIONS)
        self.assertIn("importTank", logic.TANK_FUNCTIONS)
        # The shell answers the page's saveTank post.
        shell = (LINUX_DIR / "finsical_shell" / "shell.py").read_text(encoding="utf-8")
        self.assertIn('"saveTank"', shell)
        self.assertIn("tank_export_offered", shell)


class TestPicture(unittest.TestCase):
    PNG = logic.PNG_SIGNATURE + b"rest of a png"

    def test_decodes_base64_png(self):
        encoded = base64.b64encode(self.PNG).decode("ascii")
        self.assertEqual(logic.decode_picture(encoded), self.PNG)

    def test_rejects_what_is_not_base64_png(self):
        self.assertIsNone(logic.decode_picture(None))
        self.assertIsNone(logic.decode_picture(42))
        self.assertIsNone(logic.decode_picture("not base64!"))
        gif = base64.b64encode(b"GIF89a....").decode("ascii")
        self.assertIsNone(logic.decode_picture(gif))
        self.assertIsNone(
            logic.decode_picture("A" * (logic.PICTURE_MAX_BYTES * 2))
        )

    def test_file_name_loses_directories(self):
        self.assertEqual(
            logic.picture_file_name("finsical-20260925-101010.png"),
            "finsical-20260925-101010.png",
        )
        self.assertEqual(logic.picture_file_name("../../etc/passwd"), "passwd")
        self.assertEqual(logic.picture_file_name("a\\b.png"), "b.png")
        for bad in (None, "", "..", "dir/", 5):
            self.assertEqual(
                logic.picture_file_name(bad), logic.DEFAULT_PICTURE_NAME
            )

    def test_write_file_atomic(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "pic.png")
            logic.write_file_atomic(path, b"one", 0o644)
            logic.write_file_atomic(path, b"two", 0o644)
            with open(path, "rb") as f:
                self.assertEqual(f.read(), b"two")
            self.assertEqual(os.listdir(d), ["pic.png"])
            with self.assertRaises(OSError):
                logic.write_file_atomic(
                    os.path.join(d, "missing", "x.png"), b"x"
                )


class TestCrashLimiter(unittest.TestCase):
    def test_three_reloads_a_minute(self):
        limiter = logic.CrashLimiter()
        self.assertTrue(limiter.allow_reload(0))
        self.assertTrue(limiter.allow_reload(10))
        self.assertTrue(limiter.allow_reload(20))
        self.assertFalse(limiter.allow_reload(30))
        self.assertEqual(limiter.recent, 4)
        # Once the old crashes age out, reloads resume.
        self.assertTrue(limiter.allow_reload(85))
        self.assertEqual(limiter.recent, 2)

    def test_hang_restarts_have_their_own_window(self):
        """A page that hangs on every load is noticed once per timeout
        at best: three restarts in ten minutes, then it is left."""
        limiter = logic.CrashLimiter(
            logic.HANG_RETRY_WINDOW_S, logic.HANG_RETRY_LIMIT
        )
        cycle = logic.HANG_POLICY.timeout_s + logic.HANG_POLICY.interval_s
        self.assertTrue(limiter.allow_reload(0))
        self.assertTrue(limiter.allow_reload(cycle))
        self.assertTrue(limiter.allow_reload(2 * cycle))
        self.assertFalse(limiter.allow_reload(3 * cycle))
        self.assertTrue(limiter.allow_reload(3 * cycle + 600))


class TestCrashExhaustedPanel(unittest.TestCase):
    def test_try_again_resets_the_limiter(self):
        """After the last automatic reload the panel's Try Again gives
        the page a fresh set of reloads."""
        limiter = logic.CrashLimiter()
        for t in (0, 10, 20, 30):
            limiter.allow_reload(t)
        self.assertFalse(limiter.allow_reload(40))
        limiter.reset()
        self.assertTrue(limiter.allow_reload(41))

    def test_the_panel_words_are_the_agreed_ones(self):
        """The words agreed for the crash panel on all three shells;
        each shell pins them in one test like this one."""
        self.assertEqual(logic.CRASH_PANEL_TITLE, "Finsical")
        self.assertEqual(
            logic.CRASH_PANEL_TEXT,
            "The tank keeps stopping, so Finsical no longer restarts "
            "it by itself.",
        )
        self.assertEqual(
            logic.CRASH_SAVED_FOUND, "The last saved tank is still here."
        )
        self.assertEqual(
            logic.CRASH_SAVED_NONE, "No saved tank was found."
        )
        self.assertEqual(logic.CRASH_TRY_AGAIN_LABEL, "Try Again")
        self.assertEqual(
            logic.CRASH_EXPORT_SAVED_LABEL, "Export Saved Tank\u2026"
        )
        self.assertEqual(
            logic.CRASH_START_EMPTY_LABEL, "Start with an Empty Tank"
        )
        self.assertNotIn("\n", logic.CRASH_PANEL_TEXT)
        # The old save is kept under a second key, like the .unreadable
        # sidecar, and never deleted.
        self.assertEqual(
            logic.TANK_STORE_SIDECAR_KEY, logic.TANK_STORE_KEY + ".crash-recovery"
        )
        self.assertIn(
            logic.TANK_STORE_SIDECAR_KEY, logic.CRASH_EMPTY_KEPT_DETAIL
        )

    def test_start_empty_is_offered_after_the_second_failure_in_a_row(self):
        self.assertFalse(logic.start_empty_offered(1))
        self.assertTrue(logic.start_empty_offered(2))
        self.assertTrue(logic.start_empty_offered(3))

    def test_the_store_key_is_the_page_s_save_key(self):
        """The helper page reads the same localStorage key the tank page
        saves to (SAVE_KEY — in web/tanksave.ts on newer trees, in
        web/main.ts on older ones)."""
        web = LINUX_DIR.parent / "web"
        for name in ("tanksave.ts", "main.ts"):
            path = web / name
            if not path.is_file():
                continue
            match = re.search(r'SAVE_KEY = "([^"]+)"', path.read_text("utf-8"))
            if match is not None:
                self.assertEqual(logic.TANK_STORE_KEY, match.group(1))
                return
        raise AssertionError("no SAVE_KEY declaration in web/")


class TestStoredTankHelper(unittest.TestCase):
    def test_the_helper_url_stays_on_the_app_origin(self):
        """The helper page must share the tank page's origin, or its
        localStorage is not the tank's store."""
        self.assertTrue(logic.STORED_TANK_URL.startswith(logic.APP_URL))
        self.assertEqual(
            logic.STORED_TANK_URL,
            f"{logic.SCHEME}://app/{logic.STORED_TANK_PAGE}",
        )

    def test_the_helper_page_posts_the_saved_tank(self):
        page = logic.stored_tank_page().decode("utf-8")
        script = logic.stored_tank_script()
        self.assertIn(script, page)
        self.assertIn(logic.STORED_TANK_OP, script)
        self.assertIn(logic.TANK_STORE_KEY, script)
        self.assertIn("localStorage.getItem", script)
        self.assertIn("messageHandlers.finsical", script)
        # The helper runs no tank code: a crashing tank page cannot
        # crash it.
        self.assertNotIn("index.html", page)
        self.assertLess(len(page), 1024)

    def test_the_helper_path_is_not_a_web_root_file(self):
        """The shell serves the helper page itself; no file of that name
        is ever needed in (or shadowed from) the web root."""
        with tempfile.TemporaryDirectory() as d:
            root = logic.WebRoot(d)
            self.assertEqual(
                root.respond("/" + logic.STORED_TANK_PAGE).status,
                logic.HTTP_NOT_FOUND,
            )

    def test_the_start_empty_url_stays_on_the_app_origin(self):
        self.assertTrue(
            logic.START_EMPTY_URL.startswith(logic.APP_URL)
        )
        self.assertEqual(
            logic.START_EMPTY_URL,
            f"{logic.SCHEME}://app/{logic.START_EMPTY_PAGE}",
        )

    def test_the_start_empty_page_keeps_the_old_save_under_the_sidecar(self):
        page = logic.start_empty_page().decode("utf-8")
        script = logic.start_empty_script()
        self.assertIn(script, page)
        self.assertIn(logic.TANK_STORE_KEY, script)
        self.assertIn(logic.TANK_STORE_SIDECAR_KEY, script)
        self.assertIn("while(localStorage.getItem(key)", script)
        self.assertIn("localStorage.removeItem", script)
        self.assertIn(logic.START_EMPTY_OP, script)
        # The page never deletes the sidecar: it only writes it.
        self.assertNotIn(
            "removeItem(" + repr(logic.TANK_STORE_SIDECAR_KEY), script
        )
        self.assertLess(len(page), 1024)

    def test_the_start_empty_path_is_not_a_web_root_file(self):
        with tempfile.TemporaryDirectory() as d:
            root = logic.WebRoot(d)
            self.assertEqual(
                root.respond("/" + logic.START_EMPTY_PAGE).status,
                logic.HTTP_NOT_FOUND,
            )

    def test_parse_started_empty(self):
        ok, kept, key = logic.parse_started_empty(
            {"op": logic.START_EMPTY_OP, "kept": True,
             "key": logic.TANK_STORE_SIDECAR_KEY}
        )
        self.assertTrue(ok)
        self.assertTrue(kept)
        self.assertEqual(key, logic.TANK_STORE_SIDECAR_KEY)
        self.assertEqual(
            logic.parse_started_empty(
                {"op": logic.START_EMPTY_OP, "kept": False, "key": "k"}
            ),
            (False, False, ""),
        )
        self.assertEqual(
            logic.parse_started_empty({"op": "storedTank", "json": None}),
            (False, False, ""),
        )
        self.assertEqual(logic.parse_started_empty("nope"), (False, False, ""))
        self.assertEqual(
            logic.parse_started_empty(
                {"op": logic.START_EMPTY_OP, "kept": "yes", "key": 5}
            ),
            (False, False, ""),
        )

    def test_parse_stored_tank(self):
        self.assertEqual(
            logic.parse_stored_tank(
                {"op": logic.STORED_TANK_OP, "json": "{\"tank\":1}"}
            ),
            (True, "{\"tank\":1}"),
        )
        self.assertEqual(
            logic.parse_stored_tank(
                {"op": logic.STORED_TANK_OP, "json": None}
            ),
            (True, None),
        )
        self.assertEqual(
            logic.parse_stored_tank({"op": "saveTank", "json": "x"}),
            (False, None),
        )
        self.assertEqual(logic.parse_stored_tank("nope"), (False, None))
        self.assertEqual(
            logic.parse_stored_tank({"op": logic.STORED_TANK_OP, "json": 42}),
            (False, None),
        )
        self.assertEqual(
            logic.parse_stored_tank(
                {
                    "op": logic.STORED_TANK_OP,
                    "json": "x" * (logic.TANK_EXPORT_MAX_BYTES + 1),
                }
            ),
            (False, None),
        )


class TestHangWatch(unittest.TestCase):
    def test_one_ping_in_flight_until_it_is_late(self):
        watch = logic.HangWatch(15)
        self.assertIs(watch.check(0), logic.HangCheck.PING)
        watch.sent(0)
        self.assertIs(watch.check(5), logic.HangCheck.WAIT)
        self.assertIs(watch.check(14.9), logic.HangCheck.WAIT)
        self.assertIs(watch.check(15), logic.HangCheck.HUNG)

    def test_an_answer_clears_the_ping(self):
        watch = logic.HangWatch(15)
        serial = watch.sent(0)
        watch.answered(serial)
        self.assertIs(watch.check(100), logic.HangCheck.PING)

    def test_answers_from_before_a_reset_are_ignored(self):
        """A reply from an earlier document or web process says nothing
        about the page loaded now."""
        watch = logic.HangWatch(15)
        old = watch.sent(0)
        watch.reset()
        self.assertIs(watch.check(1), logic.HangCheck.PING)
        watch.sent(1)
        watch.answered(old)
        self.assertIs(watch.check(16), logic.HangCheck.HUNG)

    def test_the_timeout_outlasts_the_tank_lease(self):
        """The reloaded tank must find the hung page's lease lapsed, or
        it starts view-only (web/tankclaim.ts)."""
        claim = (LINUX_DIR.parent / "web" / "tankclaim.ts").read_text(
            "utf-8"
        )
        match = re.search(r"LEASE_TTL_MS = ([\d_]+);", claim)
        assert match is not None
        lease_s = int(match.group(1).replace("_", "")) / 1000
        self.assertGreater(logic.HANG_POLICY.timeout_s, lease_s)
        self.assertGreater(
            logic.HANG_POLICY.timeout_s, logic.HANG_POLICY.interval_s
        )


class TestTankBridge(unittest.TestCase):
    def test_every_tank_function_is_in_the_page_bridge(self):
        """The menu calls window.finsical.<fn> (web/main.ts
        finsicalBridge); a name the page dropped or renamed would only
        fail at run time."""
        main = (LINUX_DIR.parent / "web" / "main.ts").read_text("utf-8")
        start = main.index("const finsicalBridge = {")
        bridge = main[start : main.index("};", start)]
        for function in sorted(logic.TANK_FUNCTIONS):
            with self.subTest(function=function):
                self.assertRegex(bridge, rf"\b{function}\b")


class TestMenu(unittest.TestCase):
    def test_take_a_picture_is_in_the_menu(self):
        # macOS Tank ▸ Take a Picture, right after Pause.
        actions = [e and e.action for e in logic.APP_MENU]
        self.assertEqual(actions[actions.index("pause") + 1], "picture")

    def test_arrange_decorations_is_in_the_menus(self):
        entries = {e.action: e for e in logic.APP_MENU if e is not None}
        self.assertEqual(entries["arrange"].label, "Arrange Decorations")
        # No accelerator: Ctrl+A in particular stays free for text fields.
        self.assertEqual(entries["arrange"].accels, ())
        # Before Mute Sound, as in the Mac app's Tank menu.
        actions = list(entries)
        self.assertEqual(actions[actions.index("arrange") + 1], "mute")
        tank = next(m for m in logic.MENU_BAR if m.title == "Tank")
        self.assertEqual(list(tank.actions).count("arrange"), 1)

    def test_actions_are_unique(self):
        actions = [e.action for e in logic.APP_MENU if e is not None]
        self.assertEqual(len(actions), len(set(actions)))

    def test_text_editing_keys_stay_free(self):
        accels = [
            a.lower()
            for e in logic.APP_MENU
            if e is not None
            for a in e.accels
        ]
        accels.append(logic.CLOSE_WINDOW_ACCEL.lower())
        for key in "acvxz":
            for mods in ("<control>", "<control><shift>"):
                self.assertNotIn(mods + key, accels)
        self.assertEqual(len(accels), len(set(accels)))


class TestPackaging(unittest.TestCase):
    """Each artifact's desktop entry must name the launcher where that
    artifact installs it, or the menu entry cannot start the app."""

    def _script(self, name: str) -> str:
        return (LINUX_DIR / name).read_text(encoding="utf-8")

    def _spec(self) -> str:
        return (LINUX_DIR.parent / "rpm" / "finsical.spec").read_text(
            encoding="utf-8"
        )

    def _desktop_exec(self) -> str:
        text = (LINUX_DIR / "dev.finsical.app.desktop").read_text(
            encoding="utf-8"
        )
        match = re.search(r"^Exec=(\S+)$", text, re.MULTILINE)
        assert match is not None
        return match.group(1)

    def test_deb_installs_the_launcher_where_its_desktop_entry_points(self):
        deb = self._script("build-deb.sh")
        bin_dir = re.search(
            r'^readonly BIN_DIR="?([^"\n]+)"?$', deb, re.MULTILINE
        )
        assert bin_dir is not None
        self.assertRegex(
            deb,
            r'install -m 0755 "\$SCRIPT_DIR/finsical"'
            r' "\$ROOT/\$BIN_DIR/\$PACKAGE"',
        )
        self.assertEqual(
            self._desktop_exec(), f"/{bin_dir.group(1)}/finsical"
        )

    def test_tarball_repoints_exec_at_its_own_bin_layout(self):
        # The tarball's tree runs from anywhere, so its desktop file
        # resolves the launcher through PATH instead of /usr/games.
        tarball = self._script("build-tarball.sh")
        self.assertRegex(
            tarball,
            r'install -m 0755 "\$SCRIPT_DIR/finsical" "\$TOP/bin/\$PACKAGE"',
        )
        rewrite = re.search(
            r"sed 's\|\^?Exec=/usr/games/finsical\|Exec=([^|]+)\|'", tarball
        )
        assert rewrite is not None, (
            "build-tarball.sh must rewrite the desktop entry's Exec away "
            "from the .deb's /usr/games path"
        )
        self.assertEqual(rewrite.group(1), "finsical")
        self.assertEqual(self._desktop_exec(), "/usr/games/finsical")

    def test_rpm_repoints_exec_at_the_bindir_it_moves_the_launcher_to(self):
        """The .rpm moves the launcher from /usr/games to %{_bindir}
        (Fedora and openSUSE install game binaries there; Fedora has no
        /usr/games at all), so the staged Exec=/usr/games/finsical would
        not launch. The spec must rewrite it to the moved path."""
        spec = self._spec()
        self.assertRegex(spec, r"mv .*usr/games .*%\{_bindir\}")
        self.assertIn("%{_bindir}/finsical", spec)
        rewrite = re.search(
            r"Exec=/usr/games/finsical[^'\n]*Exec=%\{_bindir\}/finsical",
            spec,
        )
        self.assertIsNotNone(
            rewrite,
            "rpm/finsical.spec must rewrite the desktop entry's "
            "Exec=/usr/games/finsical to %{_bindir}/finsical, where it "
            "moves the launcher",
        )


class TestSources(unittest.TestCase):
    def test_python_310_syntax(self):
        """Ubuntu 22.04 runs Python 3.10; CI does not."""
        sources = sorted((LINUX_DIR / "finsical_shell").glob("*.py"))
        sources.append(LINUX_DIR / "finsical")
        self.assertGreater(len(sources), 2)
        for path in sources:
            with self.subTest(path=path.name):
                ast.parse(
                    path.read_text(encoding="utf-8"),
                    str(path),
                    feature_version=(3, 10),
                )

    def test_logic_needs_no_gi(self):
        tree = ast.parse(
            (LINUX_DIR / "finsical_shell" / "logic.py").read_text(
                encoding="utf-8"
            )
        )
        imported = {
            alias.name.split(".")[0]
            for node in ast.walk(tree)
            if isinstance(node, ast.Import)
            for alias in node.names
        }
        imported |= {
            node.module.split(".")[0]
            for node in ast.walk(tree)
            if isinstance(node, ast.ImportFrom) and node.module
        }
        self.assertFalse(imported & {"gi", "cairo"})


class TestFlatpakManifest(unittest.TestCase):
    def test_keeps_dbus_filtering_enabled(self):
        manifest = (LINUX_DIR / "dev.finsical.app.yml").read_text(
            encoding="utf-8"
        )
        finish_args = manifest.split("finish-args:", 1)[1].split("\nmodules:", 1)[0]
        self.assertNotIn("--socket=session-bus", finish_args)
        self.assertNotIn("--socket=system-bus", finish_args)


class TestQuitFailure(unittest.TestCase):
    """The smoke test's quit step must fail when the quit sequence did
    not save cleanly (logic.quit_failure is the rule smoke.py applies)."""

    def test_a_clean_quit_passes(self):
        self.assertIsNone(logic.quit_failure(False, None))

    def test_a_timeout_fails(self):
        self.assertEqual(
            logic.quit_failure(True, None),
            "the tank did not answer before the quit timeout",
        )
        # The timeout wins even if the late save then errored.
        self.assertEqual(
            logic.quit_failure(True, "boom"),
            "the tank did not answer before the quit timeout",
        )

    def test_a_failed_save_fails(self):
        self.assertEqual(
            logic.quit_failure(False, "window.finsical.save missing"),
            "the tank's save before quitting failed:"
            " window.finsical.save missing",
        )


class JscValue:
    """A script answer as WebKitGTK's evaluate hands it over: wrapped
    (a JSC.Value) instead of a plain Python value, asking is_boolean()
    and to_boolean()."""

    def __init__(self, value):
        self.value = value

    def is_boolean(self):
        return isinstance(self.value, bool)

    def to_boolean(self):
        return bool(self.value)


class TestSaveReplyError(unittest.TestCase):
    """The page's save() reply decides whether the quit saved: with #482
    save() answers false when the tank could not be written (a full
    store), and that false must not look like a clean quit."""

    def test_a_false_answer_is_a_failed_save(self):
        error = logic.save_reply_error(False, None)
        self.assertIsNotNone(error)
        self.assertIn("false", error)

    def test_a_wrapped_false_answer_is_a_failed_save(self):
        # WebKit wraps the reply (#514), so the shell cannot compare it
        # with Python's False: ask is_boolean()/to_boolean() instead.
        error = logic.save_reply_error(JscValue(False), None)
        self.assertIsNotNone(error)
        self.assertIn("false", error)

    def test_true_and_no_answer_pass(self):
        self.assertIsNone(logic.save_reply_error(True, None))
        # origin/main's saveTank returns undefined: still a clean save.
        self.assertIsNone(logic.save_reply_error(None, None))
        self.assertIsNone(logic.save_reply_error(JscValue(True), None))
        self.assertIsNone(logic.save_reply_error(JscValue(None), None))

    def test_zero_is_not_the_answer_false(self):
        self.assertIsNone(logic.save_reply_error(0, None))
        self.assertIsNone(logic.save_reply_error(JscValue(0), None))

    def test_a_script_error_wins_over_the_answer(self):
        self.assertEqual(logic.save_reply_error(False, "boom"), "boom")
        self.assertEqual(logic.save_reply_error(None, "boom"), "boom")
        self.assertEqual(
            logic.save_reply_error(JscValue(False), "boom"), "boom")

    def test_a_false_answer_fails_the_quit_step(self):
        reason = logic.quit_failure(
            False, logic.save_reply_error(False, None))
        self.assertIsNotNone(reason)
        self.assertIn("the tank's save before quitting failed:", reason)


if __name__ == "__main__":
    unittest.main()
