"""The Linux shell's GTK side, run against the stand-in for PyGObject
(linux/tests/gtkstandin.py): every action the menus offer is called
once, with the objects GTK hands the shell recorded, and every callback
is called with the arguments GTK passes. A callback with the wrong
arguments fails here, in a second, where the smoke test under xvfb only
times out. Run from the repository root with:
python3 -m unittest discover -s linux/tests -t linux
"""

from __future__ import annotations

import base64
import json
import logging
import os
import pathlib
import tempfile
import types
import unittest
from typing import Any
from unittest import mock

from tests import gtkstandin

# First: the shell's GTK modules import PyGObject as they load.
gtk = gtkstandin.install()

from finsical_shell import logic, shell, web  # noqa: E402

Gio, Gtk, WebKit = gtk.Gio, gtk.Gtk, gtk.WebKit


class Window:
    """A Gtk.Window: its display is X11's or Wayland's, and it records
    whether it was hidden."""

    def __init__(self, backend: str = "GdkX11Display") -> None:
        self.__gtype__ = types.SimpleNamespace(name=backend)
        self.visible = True

    def get_display(self) -> "Window":
        return self

    def set_visible(self, visible: bool) -> None:
        self.visible = visible


class Host:
    """WebHost as PageView uses it while it is built: it makes the
    view, and leaves the content manager (where the page's bus handler
    hangs) on it for the test."""

    def __init__(self, view: Any) -> None:
        self.view = view

    def _build_view(self, manager: Any) -> Any:
        self.view.content_manager = manager
        return self.view


def page(view: Any, on_bus: Any = None) -> web.PageView:
    """A page over `view`: the tank's, with the shell's bus handler, or
    a client's with its Client's."""
    return web.PageView(Host(view), {"finsical": on_bus} if on_bus else {})


def post(p: web.PageView, message: Any) -> None:
    """The page posts `message` to its "finsical" handler. WebKitGTK
    gives the signal the value alone; the name and the handler are the
    data PageView gave connect(), which the stand-in adds as GObject
    does."""
    p.view.content_manager.emit(
        "script-message-received::finsical",
        message if isinstance(message, gtkstandin.JavascriptResult)
        else gtkstandin.JavascriptResult(message),
    )


class Tank:
    """TankWindow: what the shell asks of it, in order."""

    def __init__(self, p: web.PageView, window: Window) -> None:
        self.page = p
        self.window = window
        self.calls: list[tuple] = []

    def step_size(self, step: logic.SizeStep) -> None:
        self.calls.append(("step_size", step))

    def save_frame(self) -> None:
        self.calls.append(("save_frame",))

    def apply_window_prefs(self, float_above: bool,
                           all_desktops: bool) -> None:
        self.calls.append(("apply_window_prefs", float_above, all_desktops))

    def apply_machine(self, machine: Any) -> None:
        self.calls.append(("apply_machine", machine))

    def drag_from_page(self) -> None:
        self.calls.append(("drag_from_page",))


class Client:
    """A client window whose page talks to the shell over the bus. The
    app under test gives it the shell's handler as `on_bus`."""

    def __init__(self, spec: logic.ClientSpec) -> None:
        self.spec = spec
        self.view = gtkstandin.WebView()
        self.on_bus: Any = None
        self.page = page(self.view, lambda text, msg: self.on_bus(text, msg))

    def post(self, message: dict) -> None:
        post(self.page, message)


class Clients:
    """ClientHost: which windows were asked for, and what is visible."""

    def __init__(self, *visible: Client) -> None:
        self.shown: list[str] = []
        self.calls: list[tuple] = []
        self._visible = list(visible)

    def show(self, name: str) -> None:
        self.shown.append(name)

    def visible_clients(self) -> list:
        return list(self._visible)

    def set_keep_above(self, on: bool) -> None:
        self.calls.append(("set_keep_above", on))

    def save_frames(self) -> None:
        self.calls.append(("save_frames",))

    def client_for(self, root: Any) -> None:
        return None


class Recorder(shell.Observer):
    """The smoke test's hooks, kept as they came."""

    def __init__(self) -> None:
        self.events: list[tuple] = []
        # Whether an offered picture is handled (True) or left to the
        # shell's save dialog.
        self.handles_picture = True

    def picture_offered(self, name: str, png: bytes) -> bool:
        self.events.append(("picture", name, png))
        return self.handles_picture

    def client_posted(self, client: Any, handler: str, msg: Any) -> None:
        self.events.append(("client_posted", client.spec.name, msg))

    def tank_hung(self) -> None:
        self.events.append(("hung",))

    def quit_finished(
        self, via_timeout: bool, save_error: Any = None
    ) -> None:
        self.events.append(("quit_finished", via_timeout, save_error))


# What each menu action does, once. A menu action with no entry among
# these fails test_every_menu_action_is_covered: add one when an action
# is added to logic.APP_MENU.
# action -> the window.finsical entry point the tank page is asked to
# run, and what the page answers with.
TANK_CALLS = {
    "feed": ("feedFish", None),
    "autofeed": ("toggleAutoFeed", True),
    "water": ("changeWater", None),
    "crt": ("toggleCrt", None),
    "lamp": ("toggleLights", None),
    "arrange": ("toggleArrange", None),
    "mute": ("toggleMute", None),
    "pause": ("togglePause", True),
    "picture": ("takePicture", None),
    "undo-backdrop": ("undoBackdrop", None),
    "export-tank": ("exportTank", None),
    "import-tank": ("importTank", None),
    "revert": ("revertTank", None),
}
CLIENT_WINDOWS = {
    "overview": logic.OVERVIEW.name,
    "stats": logic.STATS.name,
    "import": logic.ADDONS.name,
    "prefs": logic.PREFS.name,
}
LINKS = {"donate": logic.DONATE_URL, "help": logic.HELP_URL}
STEPS = {"larger": logic.SizeStep.LARGER, "smaller": logic.SizeStep.SMALLER}
# Both window preferences are on by default, so one toggle turns them off.
PREFS = {
    "float-above": logic.WindowPref.FLOAT_ABOVE,
    "all-desktops": logic.WindowPref.ALL_DESKTOPS,
}
DIALOGS = {"about"}
COVERED = (set(TANK_CALLS) | set(CLIENT_WINDOWS) | set(LINKS) | set(STEPS)
           | set(PREFS) | DIALOGS)


def menu_actions() -> list[str]:
    return [entry.action for entry in logic.APP_MENU if entry is not None]


# What a state push must say before an action can run: CRT is disabled
# until the tank says its WebGL is there.
ENABLES = {
    "undo-backdrop": {"op": "state", "hasOldBackdrop": True},
    "crt": {"op": "state", "crt": {"on": False, "available": True}},
}


class ShellCase(unittest.TestCase):
    hang_policy = logic.HangPolicy(interval_s=1, timeout_s=6.0)

    def app(self, backend: str = "GdkX11Display",
            clients: tuple[Client, ...] = (),
            visible: tuple[Client, ...] | None = None) -> shell.FinsicalApp:
        """A new app on a fresh profile, as do_activate leaves it but
        without the real windows: its actions added, a tank page over a
        recorded view, and client windows in place of ClientHost's (all
        of them visible unless `visible` says which). The tank page's
        view is self.view. The stand-in is one object for the whole
        run, so earlier recordings and timers are forgotten each time."""
        self.forget()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        config = shell.ShellConfig(
            web_root=None, version="test", notice_dir=tmp.name,
            data_dir=tmp.name, cache_dir=tmp.name, config_dir=tmp.name,
            non_unique=True, console_to_stdout=False,
            hang_policy=self.hang_policy,
        )
        app = shell.FinsicalApp(config, Recorder())
        app._add_actions()
        self.view = gtkstandin.WebView()
        app.tank = Tank(page(self.view, app._on_tank_bus), Window(backend))
        app.clients = Clients(*(clients if visible is None else visible))
        app.add_window(app.tank.window)
        for client in clients:
            client.on_bus = (
                lambda text, msg, c=client: app._on_client_bus(c, text, msg)
            )
            app.add_window(Window())
        return app

    def forget(self) -> None:
        """Forget what earlier tests made the stand-in record and
        schedule: its timers and the recordings its tests read."""
        gtk.timers.sources.clear()
        for node in (Gtk.AboutDialog, Gio.MenuItem.new,
                     Gio.AppInfo.launch_default_for_uri_async):
            node.calls.clear()
            node.made.clear()
        Gtk.FileDialog.made.clear()

    def timer(self) -> int:
        """The one source the test's action left on the main loop."""
        (source_id,) = gtk.timers.sources
        return source_id


class TestMenuActions(ShellCase):
    def test_every_menu_action_is_covered_and_nothing_else_is(self):
        # Quit has its own class below.
        expected = COVERED | {"quit"}
        self.assertEqual(
            [a for a in menu_actions() if a not in expected], [],
            "menu actions without an expectation in test_shell.py",
        )
        self.assertEqual(
            [a for a in expected if a not in menu_actions()], [],
            "expectations for no menu action",
        )
        self.assertEqual(len(menu_actions()), len(set(menu_actions())))

    def test_a_tank_call_runs_one_script_and_takes_the_pages_answer(self):
        for action, (function, answer) in TANK_CALLS.items():
            with self.subTest(action=action):
                app = self.app()
                if action in ENABLES:
                    post(app.tank.page, ENABLES[action])
                app.activate_action(action, None)
                self.assertEqual(self.view.scripts,
                                 [logic.tank_call_script(function)])
                # WebKitGTK finishes with callback(view, result): a
                # callback that wants other arguments fails right here.
                self.view.answer(gtkstandin.JavascriptResult(answer))
                self.assertEqual(self.view.scripts, [])
                self.assertEqual(app.clients.shown, [])
        for function, _answer in TANK_CALLS.values():
            self.assertIn(function, logic.TANK_FUNCTIONS)

    def test_the_pause_answer_checks_the_item_and_retitles_it(self):
        app = self.app()
        app.activate_action("pause", None)
        self.view.answer(gtkstandin.JavascriptResult(True))
        self.assertTrue(app._status.paused)
        self.assertEqual(app._menu_item("pause").label, "Resume Simulation")
        app.activate_action("pause", None)
        self.view.answer(gtkstandin.JavascriptResult(False))
        self.assertFalse(app._status.paused)
        # An answer that is not a flag changes nothing.
        app.activate_action("pause", None)
        with self.assertLogs(logic.log, logging.WARNING):
            self.view.answer(gtkstandin.JavascriptResult("yes"))
        self.assertFalse(app._status.paused)

    def test_a_failed_tank_call_is_logged_and_goes_no_further(self):
        app = self.app()
        app.activate_action("pause", None)
        with self.assertLogs(logic.log, logging.WARNING) as logs:
            self.view.answer(gtkstandin.Error("script failed", 0, 1))
        self.assertIn("togglePause failed: script failed", logs.output[0])
        self.assertFalse(app._status.paused)

    def test_a_client_window_is_shown_and_nothing_is_evaluated(self):
        for action, client in CLIENT_WINDOWS.items():
            with self.subTest(action=action):
                app = self.app()
                app.activate_action(action, None)
                self.assertEqual(app.clients.shown, [client])
                self.assertEqual(self.view.scripts, [])

    def test_a_link_goes_to_the_default_browser(self):
        for action, url in LINKS.items():
            with self.subTest(action=action):
                app = self.app()
                app.activate_action(action, None)
                launch = Gio.AppInfo.launch_default_for_uri_async
                self.assertEqual(launch.calls,
                                 [((url, None, None, mock.ANY), {})])
                # Gio finishes with callback(source, result).
                launch.calls[0][0][3](None, "result")
                self.assertEqual(self.view.scripts, [])

    def test_a_link_that_cannot_be_opened_is_logged_not_raised(self):
        app = self.app()
        finish = Gio.AppInfo.launch_default_for_uri_finish
        self.addCleanup(
            Gio.AppInfo.bind, "launch_default_for_uri_finish", finish
        )

        def no_browser(_result: Any) -> None:
            raise gtkstandin.Error("no browser", 0, 1)

        Gio.AppInfo.bind("launch_default_for_uri_finish", no_browser)
        app.activate_action("help", None)
        done = Gio.AppInfo.launch_default_for_uri_async.calls[0][0][3]
        with self.assertLogs(logic.log, logging.WARNING) as logs:
            done(None, "result")
        self.assertIn(logic.HELP_URL, logs.output[0])
        self.assertIn("no browser", logs.output[0])

    def test_larger_and_smaller_reach_the_tank_window(self):
        for action, step in STEPS.items():
            with self.subTest(action=action):
                app = self.app()
                app.activate_action(action, None)
                self.assertEqual(app.tank.calls, [("step_size", step)])
                self.assertEqual(self.view.scripts, [])

    def test_a_window_preference_flips_and_reaches_both_windows(self):
        for action, pref in PREFS.items():
            with self.subTest(action=action):
                app = self.app()
                self.assertTrue(app._settings.get(pref))
                app.activate_action(action, None)
                self.assertFalse(app._settings.get(pref))
                # The other preference is still on.
                self.assertEqual(
                    app.tank.calls,
                    [("apply_window_prefs",
                      pref is not logic.WindowPref.FLOAT_ABOVE,
                      pref is not logic.WindowPref.ALL_DESKTOPS)],
                )
                still_on = pref is not logic.WindowPref.FLOAT_ABOVE
                self.assertEqual(app.clients.calls,
                                 [("set_keep_above", still_on)])
                self.assertFalse(
                    app._action(action).get_state().get_boolean())
                self.assertTrue(app._action(action).get_enabled())
                # The choice is saved a moment later, by one timer that
                # removes itself and then goes away.
                self.assertEqual(
                    gtk.timers.run(self.timer()), gtkstandin.SOURCE_REMOVE
                )
                self.assertEqual(gtk.timers.sources, {})

    def test_window_preferences_are_dimmed_on_wayland(self):
        # do_activate applies the saved choices once, which dims the two
        # items on Wayland.
        app = self.app(backend="GdkWaylandDisplay")
        app._apply_window_prefs()
        self.assertEqual(app.tank.calls,
                         [("apply_window_prefs", True, True)])
        self.assertFalse(app._action("float-above").get_enabled())
        self.assertFalse(app._action("all-desktops").get_enabled())
        app.activate_action("float-above", None)
        app.activate_action("all-desktops", None)
        self.assertTrue(app._settings.get(logic.WindowPref.FLOAT_ABOVE))
        self.assertTrue(app._settings.get(logic.WindowPref.ALL_DESKTOPS))
        self.assertEqual(len(app.tank.calls), 1)

    def test_about_opens_one_dialog_and_brings_it_back_when_asked_again(
        self,
    ) -> None:
        app = self.app()
        app.activate_action("about", None)
        app.activate_action("about", None)
        self.assertEqual(Gtk.AboutDialog.calls[0][1]["program_name"],
                         "Finsical")
        self.assertEqual(len(Gtk.AboutDialog.made), 1)
        dialog = Gtk.AboutDialog.made[0]
        self.assertEqual(dialog.present.calls, [((), {}), ((), {})])
        self.assertEqual(dialog.set_transient_for.calls,
                         [((app.tank.window,), {})])
        # Destroyed (closed): a later request makes a new one.
        dialog.emit("destroy")
        app.activate_action("about", None)
        self.assertEqual(len(Gtk.AboutDialog.made), 2)

    def test_the_disabled_crt_item_does_nothing(self):
        app = self.app()
        self.assertFalse(app._action("crt").get_enabled())
        app.activate_action("crt", None)
        self.assertEqual(self.view.scripts, [])


class TestMenuModel(ShellCase):
    """What the right-click menu and the global menu show."""

    def test_the_menu_offers_every_action_once_with_its_label(self):
        self.app()._build_menu()
        self.assertEqual(
            [args for args, _kwargs in Gio.MenuItem.new.calls],
            [
                (logic.pause_label(False) if entry.action == "pause"
                 else entry.label, f"app.{entry.action}")
                for entry in logic.APP_MENU if entry is not None
            ],
        )

    def test_the_global_menu_mirrors_the_actions(self):
        app = self.app()
        bar = [a for menu in logic.MENU_BAR for a in menu.actions
               if a is not None]
        self.assertEqual(sorted(set(bar)), sorted(menu_actions()))
        for name in bar:
            with self.subTest(action=name):
                item = app._menu_item(name)
                action = app._action(name)
                state = action.get_state()
                self.assertEqual(
                    (item.action, item.enabled,
                     None if state is None else state.get_boolean()),
                    (name, action.get_enabled(), item.checked),
                )

    def test_a_state_push_checks_the_items_and_retitles_pause(self):
        app = self.app()
        post(app.tank.page, {
            "op": "state", "paused": True, "arrange": True,
            "crt": {"on": True, "available": True},
            "lighting": {"lamp": False}, "sound": {"muted": True},
        })
        self.assertEqual(
            {name: app._menu_item(name).checked
             for name in ("crt", "lamp", "mute", "arrange", "pause")},
            {"crt": True, "lamp": False, "mute": True, "arrange": True,
             "pause": None},
        )
        self.assertTrue(app._menu_item("crt").enabled)
        self.assertEqual(app._menu_item("pause").label, "Resume Simulation")
        self.assertEqual(app.tank.calls, [])

    def test_a_state_push_retunes_the_tank_to_the_machine(self):
        app = self.app()
        post(app.tank.page, {"op": "state", "machine": {
            "id": "plus", "w": 821, "h": 1059, "shape": [], "mask": "",
        }})
        self.assertEqual([(name, machine.id)
                          for name, machine in app.tank.calls],
                         [("apply_machine", "plus")])


class TestBus(ShellCase):
    def test_what_the_tank_posts_reaches_the_shell_and_the_open_clients(
        self,
    ) -> None:
        overview, stats = Client(logic.OVERVIEW), Client(logic.STATS)
        app = self.app(clients=(overview, stats), visible=(stats,))
        message = {"op": "state", "paused": False}
        text = json.dumps(message)
        post(app.tank.page, message)
        self.assertEqual(stats.view.scripts,
                         [logic.bus_delivery_script(text)])
        self.assertEqual(overview.view.scripts, [])
        # A page that has not registered its bus yet answers "dropped":
        # logged, not retried.
        with self.assertLogs(logic.log, logging.INFO):
            stats.view.answer(gtkstandin.JavascriptResult("dropped"))
        self.assertEqual(stats.view.scripts, [])

    def test_a_clients_hello_and_requests_reach_the_tank_page(self):
        stats = Client(logic.STATS)
        app = self.app(clients=(stats,))
        stats.post({"op": "hello"})
        stats.post({"op": "changeWater", "fraction": 0.2, "temp": 26.5})
        self.assertEqual(self.view.scripts, [
            logic.bus_delivery_script(json.dumps({"op": "hello"})),
            logic.bus_delivery_script(json.dumps(
                {"op": "changeWater", "fraction": 0.2, "temp": 26.5})),
        ])
        while self.view.pending:
            self.view.answer(gtkstandin.JavascriptResult(None))
        self.assertEqual(
            [e[:2] for e in app._observer.events if e[0] == "client_posted"],
            [("client_posted", "stats"), ("client_posted", "stats")],
        )

    def test_a_message_that_is_not_an_object_is_still_relayed(self):
        stats = Client(logic.STATS)
        app = self.app(clients=(stats,))
        post(app.tank.page, gtkstandin.JavascriptResult("just a string"))
        self.assertEqual(stats.view.scripts,
                         [logic.bus_delivery_script('"just a string"')])
        stats.view.answer(gtkstandin.JavascriptResult(None))

    def test_a_message_with_no_json_value_is_ignored(self):
        app = self.app()
        with self.assertLogs(logic.log, logging.WARNING):
            app.tank.page.view.content_manager.emit(
                "script-message-received::finsical",
                types.SimpleNamespace(to_json=lambda _indent: None),
            )
        self.assertEqual(self.view.scripts, [])

    def test_dragging_the_case_moves_the_tank_window_and_nothing_else(
        self,
    ) -> None:
        stats = Client(logic.STATS)
        app = self.app(clients=(stats,))
        post(app.tank.page, {"op": "dragWindow"})
        self.assertEqual(app.tank.calls, [("drag_from_page",)])
        self.assertEqual((self.view.scripts, stats.view.scripts), ([], []))


class TestPicture(ShellCase):
    PNG = logic.PNG_SIGNATURE + b"rest of a png"

    def take_picture(self, app: shell.FinsicalApp) -> gtkstandin.FileDialog:
        """Take a Picture with the smoke test's hook out of the way, so
        the shell shows its save dialog. Returns the new dialog."""
        app._observer.handles_picture = False
        shown = len(Gtk.FileDialog.made)
        post(app.tank.page, self.message())
        self.assertEqual(len(Gtk.FileDialog.made), shown + 1)
        return Gtk.FileDialog.made[-1]

    def message(self) -> dict:
        return {"op": "savePicture", "name": "finsical.png",
                "png": base64.b64encode(self.PNG).decode("ascii")}

    def test_an_offered_picture_needs_no_dialog(self):
        app = self.app()
        post(app.tank.page, self.message())
        self.assertEqual([e[:2] for e in app._observer.events],
                         [("picture", "finsical.png")])
        self.assertEqual(Gtk.FileDialog.made, [])

    def test_the_dialog_saves_where_the_user_put_it(self):
        app = self.app()
        dialog = self.take_picture(app)
        self.assertEqual(
            (dialog.shown, dialog.kwargs["title"],
             dialog.kwargs["initial_name"]),
            (["save"], "Take a Picture", "finsical.png"),
        )
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "tank.png")
            dialog.finish(gtkstandin.File(path))
            self.assertEqual(pathlib.Path(path).read_bytes(), self.PNG)
        self.assertIsNone(app._save_dialog)

    def test_a_second_picture_is_dropped_while_the_dialog_is_up(self):
        app = self.app()
        dialog = self.take_picture(app)
        with self.assertLogs(logic.log, logging.INFO):
            post(app.tank.page, self.message())
        self.assertEqual((len(Gtk.FileDialog.made), dialog.shown),
                         (1, ["save"]))

    def test_dismissed_quiet_failed_logged_and_no_path_logged(self):
        app = self.app()
        first = self.take_picture(app)
        first.finish(gtkstandin.Error(
            "Dismissed", Gtk.DialogError.quark(), Gtk.DialogError.DISMISSED))
        self.assertIsNone(app._save_dialog)
        second = self.take_picture(app)
        with self.assertLogs(logic.log, logging.WARNING) as logs:
            second.finish(gtkstandin.Error("broken", 0, 1))
        self.assertIn("broken", logs.output[0])
        # A place without a path (a portal's).
        third = self.take_picture(app)
        with self.assertLogs(logic.log, logging.WARNING) as logs:
            third.finish(types.SimpleNamespace(get_path=lambda: None))
        self.assertIn("no path", logs.output[0])


class TestQuit(ShellCase):
    def test_quitting_waits_for_the_tanks_save_then_quits_once(self):
        app = self.app()
        app.activate_action("quit", None)
        self.assertEqual(app.tank.calls, [("save_frame",)])
        self.assertEqual(app.clients.calls, [("save_frames",)])
        self.assertFalse(app.tank.window.visible)
        self.assertEqual(self.view.scripts, [logic.tank_call_script("save")])
        self.assertEqual((app.quits, app._observer.events), (0, []))
        self.view.answer(gtkstandin.JavascriptResult(None))
        self.assertEqual(app.quits, 1)
        self.assertEqual(app._observer.events, [("quit_finished", False, None)])
        # The give-up timer, when the main loop gets to it, does nothing.
        self.assertEqual(gtk.timers.run(self.timer()),
                         gtkstandin.SOURCE_REMOVE)
        self.assertEqual((app.quits, app._observer.events),
                         (1, [("quit_finished", False, None)]))

    def test_quitting_gives_up_on_a_tank_that_never_answers(self):
        app = self.app()
        app.activate_action("quit", None)
        with self.assertLogs(logic.log, logging.WARNING):
            self.assertEqual(gtk.timers.run(self.timer()),
                             gtkstandin.SOURCE_REMOVE)
        self.assertEqual(app._observer.events, [("quit_finished", True, None)])
        self.assertEqual((app.quits, gtk.timers.sources), (1, {}))
        # A late save changes nothing, and a second Quit does nothing.
        self.view.answer(gtkstandin.JavascriptResult(None))
        app.activate_action("quit", None)
        self.assertEqual((app.quits, len(app._observer.events)), (1, 1))

    def test_a_wrapped_false_save_reply_fails_the_quit(self):
        # WebKit hands the save() reply over wrapped (a JSC.Value,
        # #514): a wrapped false is a failed save, not a clean quit.
        app = self.app()
        app.activate_action("quit", None)
        with self.assertLogs(logic.log, logging.WARNING) as logs:
            self.view.answer(gtkstandin.JavascriptResult(False))
        self.assertEqual(app.quits, 1)
        self.assertEqual(
            app._observer.events,
            [("quit_finished", False,
              "the page answered false: the tank was not written")],
        )
        self.assertIn("did not land", logs.output[0])


class TestPageRecovery(ShellCase):
    """WebHost's own views: a crashed page comes back, and only the
    app's pages stay in their windows."""

    def view(self) -> Any:
        host = web.WebHost(None, "/data", "/cache", False)
        view = host._build_view(WebKit.UserContentManager())
        view.bind("get_uri", lambda: "finsical://app/index.html")
        return view

    def test_a_crashed_page_is_reloaded_after_a_beat(self):
        view = self.view()
        with self.assertLogs(logic.log, logging.WARNING):
            view.emit("web-process-terminated",
                      WebKit.WebProcessTerminationReason.CRASHED)
        self.assertEqual(view.reload.calls, [])
        self.assertEqual(gtk.timers.run(self.timer()),
                         gtkstandin.SOURCE_REMOVE)
        self.assertEqual((view.reload.calls, gtk.timers.sources),
                         ([((), {})], {}))

    def test_a_crash_before_the_first_commit_loads_the_uri(self):
        view = self.view()
        view.bind("get_back_forward_list", lambda: types.SimpleNamespace(
            get_current_item=lambda: None))
        with self.assertLogs(logic.log, logging.WARNING):
            view.emit("web-process-terminated",
                      WebKit.WebProcessTerminationReason.CRASHED)
        gtk.timers.run(self.timer())
        self.assertEqual(view.load_uri.calls,
                         [(("finsical://app/index.html",), {})])
        self.assertEqual(view.reload.calls, [])

    def test_a_page_that_keeps_crashing_is_left_alone(self):
        view = self.view()
        with self.assertLogs(logic.log, logging.WARNING) as logs:
            for _crash in range(4):
                view.emit(
                    "web-process-terminated",
                    WebKit.WebProcessTerminationReason.CRASHED,
                )
        self.assertEqual(len(gtk.timers.sources), 3)
        self.assertIn("it keeps crashing", logs.output[-1])

    def navigation(self, uri: str) -> Any:
        request = types.SimpleNamespace(get_uri=lambda: uri)
        action = types.SimpleNamespace(get_request=lambda: request)
        return types.SimpleNamespace(
            get_navigation_action=lambda: action,
            ignore=mock.Mock(),
        )

    def test_web_links_leave_for_the_browser_and_the_app_stays(self):
        view = self.view()
        navigation = WebKit.PolicyDecisionType.NAVIGATION_ACTION
        link = self.navigation("https://archive.org/donate")
        with mock.patch.object(web, "open_in_browser") as opened:
            view.emit("decide-policy", link, navigation)
        link.ignore.assert_called_once_with()
        opened.assert_called_once_with("https://archive.org/donate")

        page_uri = self.navigation("finsical://app/index.html")
        with mock.patch.object(web, "open_in_browser") as opened:
            view.emit("decide-policy", page_uri, navigation)
        page_uri.ignore.assert_not_called()
        opened.assert_not_called()

        file = self.navigation("file:///etc/passwd")
        with mock.patch.object(web, "open_in_browser") as opened, \
                self.assertLogs(logic.log, logging.WARNING):
            view.emit("decide-policy", file, navigation)
        file.ignore.assert_called_once_with()
        opened.assert_not_called()


class TestHangWatch(ShellCase):
    def watch(self) -> tuple[gtkstandin.WebView, list[str]]:
        self.forget()
        view = gtkstandin.WebView()
        hung: list[str] = []
        page(view).watch_for_hangs(self.hang_policy,
                                   lambda: hung.append("hung"))
        view.emit("load-changed", WebKit.LoadEvent.STARTED)
        view.emit("load-changed", WebKit.LoadEvent.COMMITTED)
        # PageView's own calls on the view (its controllers) are not
        # the watchdog's.
        del view.calls[:]
        return view, hung

    def test_a_page_that_answers_its_pings_is_left_alone(self):
        view, hung = self.watch()
        tick = self.timer()
        with mock.patch.object(web.time, "monotonic", return_value=100.0):
            gtk.timers.run(tick)
            self.assertEqual(view.scripts, ["0"])
            view.answer(gtkstandin.JavascriptResult(None))
            gtk.timers.run(tick)
            self.assertEqual(view.scripts, ["0"])
            view.answer(gtkstandin.JavascriptResult(None))
        self.assertEqual((hung, view.calls), ([], []))

    def test_a_page_that_stops_answering_is_ended_once(self):
        view, hung = self.watch()
        tick = self.timer()
        with mock.patch.object(web.time, "monotonic", return_value=100.0):
            gtk.timers.run(tick)  # a ping nobody will answer
            # The timeout (6 s) later, the watchdog gives up on the page.
            with mock.patch.object(web.time, "monotonic",
                                   return_value=106.5), \
                    self.assertLogs(logic.log, logging.WARNING):
                self.assertEqual(gtk.timers.run(tick),
                                 gtkstandin.SOURCE_CONTINUE)
                gtk.timers.run(tick)
        self.assertEqual((hung, view.calls),
                         (["hung"], [("terminate_web_process",)]))

    def test_a_ping_from_before_a_load_is_not_an_answer(self):
        view, hung = self.watch()
        tick = self.timer()
        gtk.timers.run(tick)  # the ping of the page that is going away
        view.emit("load-changed", WebKit.LoadEvent.STARTED)
        with mock.patch.object(web.time, "monotonic", return_value=106.5):
            gtk.timers.run(tick)  # the new document's first ping
            self.assertEqual(view.scripts, ["0", "0"])
            # The old document answers now: it says nothing about the new
            # one, whose ping is still out.
            view.answer(gtkstandin.JavascriptResult(None))
            with mock.patch.object(web.time, "monotonic",
                                   return_value=112.5), \
                    self.assertLogs(logic.log, logging.WARNING):
                gtk.timers.run(tick)
        self.assertEqual(hung, ["hung"])

    def test_nothing_is_pinged_until_a_load_commits(self):
        self.forget()
        view = gtkstandin.WebView()
        page(view).watch_for_hangs(self.hang_policy, lambda: None)
        gtk.timers.run(self.timer())
        view.emit("load-changed", WebKit.LoadEvent.COMMITTED)
        gtk.timers.run(self.timer())
        # Ended (a hang or a crash): no more pings until the next commit.
        view.emit("web-process-terminated",
                  WebKit.WebProcessTerminationReason.CRASHED)
        gtk.timers.run(self.timer())
        self.assertEqual(view.scripts, ["0"])


if __name__ == "__main__":
    unittest.main()
