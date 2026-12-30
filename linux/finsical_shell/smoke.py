"""`finsical --smoke-test`: start the real app on a throwaway profile,
check that the tank, every client window, the relay between them and a
menu action work, that a tank which stops answering is restarted, and
quit the normal way. Used by CI under xvfb-run.

Import only after app.py has chosen the GDK backend.
"""

from __future__ import annotations

import enum
import json
from typing import Any, Optional

from gi.repository import GLib

from . import dbusmenu, logic
from .clients import ClientWindow
from .shell import FinsicalApp, Observer

OVERALL_TIMEOUT_S = 90
STATS_POLL_MS = 250
# Stats renders its meters only once a state push relayed from the tank
# arrived, so a meter proves the relay both ways (hello out, state
# back). Not just any row: until then #srows holds a "Waiting for the
# tank" row.
STATS_ROWS_SCRIPT = "document.querySelector('#srows .smeter') !== null"
# The tank's hang watchdog, quick enough for a test run: the HANG step
# waits on it. Still longer than the tank's lease, as logic.HANG_POLICY
# must be.
HANG_POLICY = logic.HangPolicy(interval_s=1, timeout_s=6.0)
# Blocks the tank's main thread for good once the evaluation returns,
# as a deadlock in WebKit (bug 330031) did.
HANG_SCRIPT = "setTimeout(() => { for (;;) {} }, 0)"
# The tank posts its first state before its module startup finishes and
# installs window.finsical; evaluate this to wait for that bridge.
SAVE_BRIDGE_SCRIPT = "typeof window.finsical?.save === 'function'"


class Step(enum.Enum):
    # (description, timeout in seconds)
    TANK_STATE = (
        "the tank posts its first state (scheme, script, handler)",
        30,
    )
    TANK_TRANSPARENT = (
        "the tank's page view draws no background of its own",
        10,
    )
    CLIENTS = ("every client window says hello and reports its fold state", 30)
    STATS_ROWS = ("Tank Stats renders a state relayed from the tank", 20)
    CONTEXT_MENU = (
        "a right-click reaches the app menu on every page, not the"
        " page's own contextmenu handler",
        10,
    )
    LOST_PRESS = (
        "a press the window manager kept the release of still reaches"
        " every page as a pointerdown",
        10,
    )
    GLOBAL_MENU = (
        "the global menu serves the menu bar over D-Bus (skipped without"
        " a session bus)",
        10,
    )
    MENU_CALL = ("the menu's Pause Simulation reaches the tank and back", 10)
    PICTURE = ("the menu's Take a Picture hands the shell a PNG", 15)
    EXPORT = ("the menu's Export Tank hands the shell the tank JSON", 15)
    HANG = (
        "a tank that stops answering has its web process ended and comes"
        " back",
        30,
    )
    RECOVERED = ("the reloaded tank answers with its save bridge ready", 10)
    QUIT = ("quitting saves through the normal quit sequence", 10)

    @property
    def description(self) -> str:
        return self.value[0]

    @property
    def timeout_s(self) -> int:
        return self.value[1]


class SmokeTest(Observer):
    def __init__(self) -> None:
        self.failure: Optional[str] = None
        self.passed = False
        self._app: Optional[FinsicalApp] = None
        self._step: Optional[Step] = None
        self._step_timer = 0
        self._hello: set[str] = set()
        self._fold_reported: set[str] = set()
        self._want_paused = True
        # The boot id of the tank page's latest state, and of the page
        # the HANG step froze.
        self._boot: Any = None
        self._hung_boot: Any = None
        self._watchdog_fired = False

    # -- Observer ------------------------------------------------------------

    def started(self, app: FinsicalApp) -> None:
        self._app = app
        GLib.timeout_add_seconds(OVERALL_TIMEOUT_S, self._overall_timeout)
        self._begin(Step.TANK_STATE)

    def tank_posted(self, msg: Any) -> None:
        if not isinstance(msg, dict) or msg.get("op") != "state":
            return
        assert self._app is not None
        self._boot = msg.get("boot")
        if self._step is Step.TANK_STATE:
            self._begin(Step.TANK_TRANSPARENT)
            if not self._tank_transparent():
                return
            self._begin(Step.CLIENTS)
            for spec in logic.CLIENT_SPECS:
                self._app.show_client(spec.name)
        elif (
            self._step is Step.MENU_CALL
            and msg.get("paused") is self._want_paused
        ):
            # Paused, then resumed: the profile ends as it began.
            if self._want_paused:
                self._want_paused = False
                self._app.activate_action("pause", None)
                return
            self._begin(Step.PICTURE)
            self._app.activate_action("picture", None)
        elif (
            self._step is Step.HANG
            and self._watchdog_fired
            and self._boot != self._hung_boot
        ):
            # A new page posts its first state before module startup
            # installs window.finsical. Wait for it to answer an
            # evaluation before starting the quit deadline, whose save
            # call would otherwise wait on the remaining startup work.
            self._begin(Step.RECOVERED)
            assert self._app.tank is not None
            self._app.tank.page.evaluate(
                SAVE_BRIDGE_SCRIPT, self._check_recovered
            )

    def _check_recovered(
        self, value: Any, error: Optional[GLib.Error]
    ) -> None:
        if self._step is not Step.RECOVERED or self.failure is not None:
            return
        if error is not None:
            self._fail(f"checking the reloaded tank failed: {error.message}")
        elif (
            value is None
            or not value.is_boolean()
            or not value.to_boolean()
        ):
            self._fail("the reloaded tank has no save function")
        else:
            assert self._app is not None
            self._begin(Step.QUIT)
            self._app.quit_gracefully()

    def tank_hung(self) -> None:
        if self._step is Step.HANG:
            self._watchdog_fired = True
            return
        # Nothing else in the run blocks the tank's main thread.
        self._fail("the tank stopped answering")

    def picture_offered(self, name: str, png: bytes) -> bool:
        if self._step is not Step.PICTURE:
            return False
        assert self._app is not None
        # decode_picture already checked the PNG signature.
        if not name.endswith(".png"):
            self._fail(f"the picture's suggested name {name!r} is not .png")
            return True
        self._begin(Step.EXPORT)
        self._app.activate_action("export-tank", None)
        return True  # no save dialog in a test run

    def tank_export_offered(self, name: str, text: str) -> bool:
        if self._step is not Step.EXPORT:
            return False
        # decode_tank_export already checked the cap.
        if not name.endswith(".fins"):
            self._fail(f"the export's suggested name {name!r} is not .fins")
            return True
        try:
            parsed = json.loads(text)
        except ValueError as e:
            self._fail(f"the exported tank is not JSON: {e}")
            return True
        if not isinstance(parsed, dict) or "v" not in parsed:
            self._fail("the exported tank JSON has no version field")
            return True
        self._freeze_tank()
        return True  # no save dialog in a test run

    def client_posted(
        self, client: ClientWindow, handler: str, msg: Any
    ) -> None:
        if self._step is not Step.CLIENTS or not isinstance(msg, dict):
            return
        name = client.spec.name
        if handler == "finsical" and msg.get("op") == "hello":
            self._hello.add(name)
        elif handler == "osmium" and msg.get("op") == "winShade":
            self._fold_reported.add(name)
        everyone = {spec.name for spec in logic.CLIENT_SPECS}
        if self._hello >= everyone and self._fold_reported >= everyone:
            self._begin(Step.STATS_ROWS)
            GLib.timeout_add(STATS_POLL_MS, self._poll_stats)

    def quit_finished(
        self, via_timeout: bool, save_error: Optional[str] = None
    ) -> None:
        if self._step is not Step.QUIT:
            return
        reason = logic.quit_failure(via_timeout, save_error)
        if reason is not None:
            self._record_failure(reason)
            return
        self._end_step()
        self.passed = self.failure is None

    # -- steps ---------------------------------------------------------------

    def _begin(self, step: Step) -> None:
        self._end_step()
        self._step = step
        self._step_timer = GLib.timeout_add_seconds(
            step.timeout_s, self._step_timeout, step
        )

    def _end_step(self) -> None:
        if self._step is not None:
            print(f"smoke test: ok: {self._step.description}", flush=True)
        if self._step_timer:
            GLib.source_remove(self._step_timer)
            self._step_timer = 0

    def _tank_transparent(self) -> bool:
        # An opaque view background shows as a rectangle around the case
        # (the page's dark canvas) wherever the page is transparent.
        assert self._app is not None and self._app.tank is not None
        color = self._app.tank.page.view.get_background_color()
        if color.alpha != 0:
            self._fail(f"the tank's view background is {color.to_string()}")
            return False
        return True

    def _poll_stats(self) -> bool:
        if self._step is not Step.STATS_ROWS:
            return GLib.SOURCE_REMOVE
        assert self._app is not None and self._app.clients is not None
        page = self._app.clients.windows[logic.STATS.name].page
        assert page is not None

        def done(value: Any, error: Optional[GLib.Error]) -> None:
            if self._step is not Step.STATS_ROWS:
                return
            if error is not None:
                self._fail(
                    f"evaluating the stats page failed: {error.message}"
                )
            elif (
                value is not None and value.is_boolean() and value.to_boolean()
            ):
                self._check_context_menu()
            else:
                GLib.timeout_add(STATS_POLL_MS, self._poll_stats)

        page.evaluate(STATS_ROWS_SCRIPT, done)
        return GLib.SOURCE_REMOVE

    def _check_context_menu(self) -> None:
        """Every page cancels contextmenu; the shell's injected listener
        must keep that from happening, or WebKit never asks the shell
        for the app menu."""
        self._begin(Step.CONTEXT_MENU)
        assert self._app is not None and self._app.tank is not None
        assert self._app.clients is not None
        pages = {"tank": self._app.tank.page}
        for name, client in self._app.clients.windows.items():
            assert client.page is not None
            pages[name] = client.page
        waiting = set(pages)

        def checked(
            name: str, value: Any, error: Optional[GLib.Error]
        ) -> None:
            if self._step is not Step.CONTEXT_MENU:
                return
            if error is not None:
                self._fail(f"evaluating {name} failed: {error.message}")
                return
            if (
                value is None
                or not value.is_boolean()
                or not value.to_boolean()
            ):
                self._fail(f"{name} cancelled the contextmenu event")
                return
            waiting.discard(name)
            if not waiting:
                self._check_lost_press(pages)

        for name, page in pages.items():
            page.evaluate(
                logic.CONTEXT_MENU_REACHES_SHELL_SCRIPT,
                lambda v, e, name=name: checked(name, v, e),
            )

    def _check_lost_press(self, pages: dict[str, Any]) -> None:
        self._begin(Step.LOST_PRESS)
        waiting = set(pages)

        def checked(
            name: str, value: Any, error: Optional[GLib.Error]
        ) -> None:
            if self._step is not Step.LOST_PRESS:
                return
            if error is not None:
                self._fail(f"evaluating {name} failed: {error.message}")
                return
            if (
                value is None
                or not value.is_boolean()
                or not value.to_boolean()
            ):
                self._fail(f"{name} did not get the lost press back")
                return
            waiting.discard(name)
            if not waiting:
                self._check_global_menu()

        for name, page in pages.items():
            page.evaluate(
                logic.LOST_PRESS_RESTORED_SCRIPT,
                lambda v, e, name=name: checked(name, v, e),
            )

    def _check_global_menu(self) -> None:
        """Fetch the menu bar the way a desktop's global menu does, over
        the bus, and check its menus and items against MENU_BAR."""
        self._begin(Step.GLOBAL_MENU)
        assert self._app is not None
        menu = self._app.global_menu
        if menu is None:
            self._begin_menu_call()
            return

        def got(connection: Any, result: Any) -> None:
            if self._step is not Step.GLOBAL_MENU:
                return
            try:
                reply = connection.call_finish(result)
            except GLib.Error as e:
                self._fail(f"GetLayout failed: {e.message}")
                return
            _revision, (_root, _props, menus) = reply.unpack()
            titles = [props.get("label") for _id, props, _items in menus]
            want = [m.title for m in logic.MENU_BAR]
            if titles != want:
                self._fail(f"the menus are {titles}, not {want}")
                return
            items = sum(len(entries) for _id, _props, entries in menus)
            want_items = sum(len(m.actions) for m in logic.MENU_BAR)
            if items != want_items:
                self._fail(f"{items} menu items, not {want_items}")
                return
            self._begin_menu_call()

        menu.connection.call(
            menu.bus_name,
            dbusmenu.OBJECT_PATH,
            dbusmenu.INTERFACE,
            "GetLayout",
            GLib.Variant("(iias)", (0, -1, [])),
            GLib.VariantType("(u(ia{sv}av))"),
            0,
            5000,
            None,
            got,
        )

    def _freeze_tank(self) -> None:
        self._begin(Step.HANG)
        self._hung_boot = self._boot
        assert self._app is not None and self._app.tank is not None

        def done(_value: Any, error: Optional[GLib.Error]) -> None:
            if error is not None and self._step is Step.HANG:
                self._fail(f"could not freeze the tank: {error.message}")

        self._app.tank.page.evaluate(HANG_SCRIPT, done)

    def _begin_menu_call(self) -> None:
        # The menu's own action, as a click on it runs it.
        self._begin(Step.MENU_CALL)
        self._want_paused = True
        assert self._app is not None
        self._app.activate_action("pause", None)

    def _step_timeout(self, step: Step) -> bool:
        self._step_timer = 0
        if self._step is step:
            self._fail(f"timed out after {step.timeout_s} s")
        return GLib.SOURCE_REMOVE

    def _overall_timeout(self) -> bool:
        if not self.passed and self.failure is None:
            self._fail(
                f"the whole test took longer than {OVERALL_TIMEOUT_S} s"
            )
        # Even the normal quit sequence may be what hangs.
        assert self._app is not None
        self._app.quit()
        return GLib.SOURCE_REMOVE

    def _record_failure(self, reason: str) -> None:
        if self.failure is None:
            step = self._step.description if self._step else "startup"
            self.failure = f"{step}: {reason}"

    def _fail(self, reason: str) -> None:
        self._record_failure(reason)
        assert self._app is not None
        self._app.quit_gracefully()
