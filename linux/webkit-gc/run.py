"""Run a check script (unzip.ts, bundled) in a WebKitGTK page and report.

Inside the app's Flatpak, so the page gets the runtime's own WebKitGTK:
  flatpak run --command=python3 --filesystem=DIR:ro \
      --env=JSC_slowPathAllocsBetweenGCs=10 dev.finsical.app \
      DIR/run.py DIR/unzip.js

The page posts {start}, then {round: n} as it goes, then {done} or
{error}. Exits 0 when it is done, 1 on an error (or a crashed web
process), 2 when no round came for STALL_S seconds (a hung page), 3
past TIMEOUT_S overall.
"""

import json
import os
import sys
import time
from typing import Optional

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("WebKit", "6.0")
from gi.repository import Gio, GLib, Gtk, WebKit  # noqa: E402

# WebKit's sandbox asks the Flatpak portal for the app's own id.
APP_ID = "dev.finsical.app"
HANDLER = "check"
STALL_S = 30
TIMEOUT_S = 600
EXIT = {"done": 0, "error": 1, "hung": 2, "timeout": 3}
GC_ENV = "JSC_slowPathAllocsBetweenGCs"


def page(script: str) -> str:
    # The script goes inline: the web process's own sandbox would not
    # see a file beside this one.
    script = script.replace("</script", "<\\/script")
    return (
        "<!doctype html><meta charset=utf-8><body>"
        f"<script>{script}</script>"
    )


class Check:
    def __init__(self, script: str) -> None:
        self.script = script
        self.outcome: Optional[str] = None
        self.started = time.monotonic()
        self.last_news = self.started
        self.round = 0
        self.app = Gtk.Application(
            application_id=APP_ID, flags=Gio.ApplicationFlags.NON_UNIQUE
        )
        self.app.connect("activate", self.on_activate)

    def run(self) -> int:
        self.app.run([])
        return EXIT[self.outcome or "timeout"]

    def finish(self, outcome: str) -> None:
        # The first outcome stands: ending a hung page may end its web
        # process too.
        if self.outcome is None:
            self.outcome = outcome
        self.app.quit()

    def on_activate(self, app: Gtk.Application) -> None:
        manager = WebKit.UserContentManager()
        manager.connect(f"script-message-received::{HANDLER}", self.on_message)
        manager.register_script_message_handler(HANDLER, None)
        view = WebKit.WebView(user_content_manager=manager)
        # A script that fails to load says why in the log.
        view.get_settings().set_enable_write_console_messages_to_stdout(True)
        view.connect("web-process-terminated", self.on_terminated)
        window = Gtk.ApplicationWindow(application=app, title="webkit-gc")
        window.set_default_size(320, 200)
        window.set_child(view)
        window.present()
        view.load_html(page(self.script), None)
        GLib.timeout_add_seconds(1, self.watch)

    def on_message(self, _manager: WebKit.UserContentManager, value) -> None:
        msg = json.loads(value.to_json(0))
        self.last_news = time.monotonic()
        elapsed = self.last_news - self.started
        if "start" in msg:
            start = msg["start"]
            print(
                f"page up: {start['userAgent']}; a dropped object was"
                f" reclaimed within {start['gcWithinBytes'] >> 10} KiB",
                flush=True,
            )
        elif "round" in msg:
            self.round = msg["round"]
            if self.round % 10 == 0:
                print(f"round {self.round} at {elapsed:.0f} s", flush=True)
        elif "done" in msg:
            print(f"done: {json.dumps(msg['done'])}", flush=True)
            self.finish("done")
        elif "error" in msg:
            print(f"error: {msg['error']}", file=sys.stderr, flush=True)
            self.finish("error")

    def on_terminated(self, _view: WebKit.WebView, reason) -> None:
        print(
            f"error: the web process ended ({reason.value_nick})",
            file=sys.stderr,
            flush=True,
        )
        self.finish("error")

    def watch(self) -> bool:
        now = time.monotonic()
        if now - self.last_news > STALL_S:
            print(
                f"hung: no round for {STALL_S} s after round {self.round};"
                " the page's web process stopped answering",
                file=sys.stderr,
                flush=True,
            )
            self.finish("hung")
            return GLib.SOURCE_REMOVE
        if now - self.started > TIMEOUT_S:
            print(
                f"timed out after {TIMEOUT_S} s at round {self.round}",
                file=sys.stderr,
                flush=True,
            )
            self.finish("timeout")
            return GLib.SOURCE_REMOVE
        return GLib.SOURCE_CONTINUE


def main() -> int:
    with open(sys.argv[1], encoding="utf-8") as f:
        script = f.read()
    print(
        "WebKitGTK %d.%d.%d, %s=%s"
        % (
            WebKit.get_major_version(),
            WebKit.get_minor_version(),
            WebKit.get_micro_version(),
            GC_ENV,
            os.environ.get(GC_ENV, "(unset)"),
        ),
        flush=True,
    )
    return Check(script).run()


sys.exit(main())
