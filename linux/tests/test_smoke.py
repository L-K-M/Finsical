"""The smoke test's recovery step, driven without GTK or WebKit.

The real shell is replaced at import time by the few hooks the smoke
test's observer calls, so the test can check that a reloaded tank is
asked to answer before the quit deadline starts.
"""

from __future__ import annotations

import contextlib
import importlib
import io
import sys
import types
import unittest
from typing import Any


class FakeGLib:
    SOURCE_REMOVE = 0
    SOURCE_CONTINUE = 1

    class Error(Exception):
        def __init__(self, message: str) -> None:
            super().__init__(message)
            self.message = message

    def __init__(self) -> None:
        self._next_id = 1
        self.sources: dict[int, tuple[Any, tuple[Any, ...]]] = {}

    def timeout_add_seconds(
        self, seconds: int, callback: Any, *args: Any
    ) -> int:
        return self._add(callback, args)

    def timeout_add(self, ms: int, callback: Any, *args: Any) -> int:
        return self._add(callback, args)

    def _add(self, callback: Any, args: tuple[Any, ...]) -> int:
        source_id = self._next_id
        self._next_id += 1
        self.sources[source_id] = (callback, args)
        return source_id

    def source_remove(self, source_id: int) -> None:
        self.sources.pop(source_id, None)


class FakeBool:
    def __init__(self, value: bool) -> None:
        self._value = value

    def is_boolean(self) -> bool:
        return True

    def to_boolean(self) -> bool:
        return self._value


class FakeNotBool:
    def is_boolean(self) -> bool:
        return False


class FakePage:
    def __init__(self) -> None:
        self.evaluations: list[tuple[str, Any]] = []

    def evaluate(self, script: str, done: Any = None) -> None:
        self.evaluations.append((script, done))


class FakeApp:
    def __init__(self) -> None:
        self.tank = types.SimpleNamespace(page=FakePage())
        self.quit_calls = 0
        self.shown: list[str] = []
        self.actions: list[tuple[str, Any]] = []

    def quit_gracefully(self) -> None:
        self.quit_calls += 1

    def show_client(self, name: str) -> None:
        self.shown.append(name)

    def activate_action(self, name: str, parameter: Any) -> None:
        self.actions.append((name, parameter))


def load_smoke() -> types.ModuleType:
    """Import smoke.py against stub shell modules, restoring the real
    import state afterwards so other tests see no fake modules."""
    names = [
        "gi",
        "gi.repository",
        "finsical_shell.clients",
        "finsical_shell.dbusmenu",
        "finsical_shell.shell",
        "finsical_shell.smoke",
    ]
    package = importlib.import_module("finsical_shell")
    saved_modules = {name: sys.modules.get(name) for name in names}
    saved_attrs = {
        name: getattr(package, name)
        for name in ("clients", "dbusmenu", "shell", "smoke")
        if hasattr(package, name)
    }
    try:
        gi = types.ModuleType("gi")
        repository = types.ModuleType("gi.repository")
        glib = FakeGLib()
        repository.GLib = glib
        gi.repository = repository
        sys.modules["gi"] = gi
        sys.modules["gi.repository"] = repository

        clients = types.ModuleType("finsical_shell.clients")
        clients.ClientWindow = type("ClientWindow", (), {})
        sys.modules["finsical_shell.clients"] = clients

        dbusmenu = types.ModuleType("finsical_shell.dbusmenu")
        dbusmenu.OBJECT_PATH = "/dev/finsical/MenuBar"
        dbusmenu.INTERFACE = "com.canonical.dbusmenu"
        sys.modules["finsical_shell.dbusmenu"] = dbusmenu

        shell = types.ModuleType("finsical_shell.shell")
        shell.Observer = type("Observer", (), {})
        shell.FinsicalApp = type("FinsicalApp", (), {})
        sys.modules["finsical_shell.shell"] = shell

        return importlib.import_module("finsical_shell.smoke")
    finally:
        for name, old in saved_modules.items():
            if old is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = old
        for name in ("clients", "dbusmenu", "shell", "smoke"):
            if name in saved_attrs:
                setattr(package, name, saved_attrs[name])
            elif hasattr(package, name):
                delattr(package, name)


class TestSmokeRecovery(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.smoke = load_smoke()
        cls.Step = cls.smoke.Step

    def setUp(self) -> None:
        self._stdout = io.StringIO()
        redirect = contextlib.redirect_stdout(self._stdout)
        redirect.__enter__()
        self.addCleanup(redirect.__exit__, None, None, None)

    def start_hang(self) -> tuple[Any, FakeApp]:
        smoke = self.smoke.SmokeTest()
        app = FakeApp()
        smoke._app = app
        smoke._boot = "old"
        smoke._begin(self.Step.PICTURE)
        self.assertTrue(smoke.picture_offered("shot.png", b"png"))
        self.assertIs(smoke._step, self.Step.EXPORT)
        self.assertEqual(app.actions, [("export-tank", None)])
        self.assertTrue(smoke.tank_export_offered("tank.fins", '{"v":2}'))
        self.assertIs(smoke._step, self.Step.HANG)
        self.assertEqual(smoke._hung_boot, "old")
        script, _done = app.tank.page.evaluations[-1]
        self.assertEqual(script, self.smoke.HANG_SCRIPT)
        smoke.tank_hung()
        return smoke, app

    def begin_recovery(self) -> tuple[Any, FakeApp, Any]:
        smoke, app = self.start_hang()
        smoke.tank_posted({"op": "state", "boot": "new"})
        self.assertIs(smoke._step, self.Step.RECOVERED)
        script, done = app.tank.page.evaluations[-1]
        self.assertEqual(script, self.smoke.SAVE_BRIDGE_SCRIPT)
        return smoke, app, done

    def test_recovered_tank_answers_before_quit_deadline(self) -> None:
        smoke, app = self.start_hang()
        # The old page's boot id is not a recovery.
        smoke.tank_posted({"op": "state", "boot": "old"})
        self.assertIs(smoke._step, self.Step.HANG)
        self.assertEqual(app.quit_calls, 0)

        smoke.tank_posted({"op": "state", "boot": "new"})
        self.assertIs(smoke._step, self.Step.RECOVERED)
        self.assertEqual(app.quit_calls, 0)
        self.assertEqual(len(app.tank.page.evaluations), 2)
        script, done = app.tank.page.evaluations[-1]
        self.assertEqual(script, self.smoke.SAVE_BRIDGE_SCRIPT)
        self.assertIn("window.finsical", script)

        # Duplicate state pushes from the reloaded page must not start
        # another check or quit while the first check is pending.
        smoke.tank_posted({"op": "state", "boot": "new"})
        self.assertEqual(len(app.tank.page.evaluations), 2)
        self.assertEqual(app.quit_calls, 0)

        done(FakeBool(True), None)
        self.assertIs(smoke._step, self.Step.QUIT)
        self.assertEqual(app.quit_calls, 1)

        # A late second reply cannot start the quit sequence again.
        done(FakeBool(True), None)
        self.assertEqual(app.quit_calls, 1)

        smoke.quit_finished(False)
        self.assertIsNone(smoke.failure)
        self.assertTrue(smoke.passed)

    def test_recovered_tank_without_save_bridge_fails(self) -> None:
        smoke, app, done = self.begin_recovery()
        done(FakeBool(False), None)
        self.assertEqual(app.quit_calls, 1)
        self.assertFalse(smoke.passed)
        self.assertIn(
            "the reloaded tank has no save function", smoke.failure
        )

    def test_recovered_tank_check_error_fails(self) -> None:
        smoke, app, done = self.begin_recovery()
        done(None, FakeGLib.Error("boom"))
        self.assertEqual(app.quit_calls, 1)
        self.assertFalse(smoke.passed)
        self.assertIn(
            "checking the reloaded tank failed: boom", smoke.failure
        )

    def test_non_boolean_reply_fails(self) -> None:
        smoke, app, done = self.begin_recovery()
        done(FakeNotBool(), None)
        self.assertEqual(app.quit_calls, 1)
        self.assertFalse(smoke.passed)
        self.assertIn(
            "the reloaded tank has no save function", smoke.failure
        )


if __name__ == "__main__":
    unittest.main()
