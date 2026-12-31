"""A stand-in for PyGObject: enough of `gi.repository` and `cairo` for
the Linux shell's modules to import and run where GTK is not installed
(the core-linux job, scripts/build.sh on a Mac). test_shell.py drives
the shell with it; call install() before any of finsical_shell's GTK
modules is imported.

Two kinds of thing live here. A Stub stands for any GTK, GIO or WebKit
type the shell need not understand: every attribute is another Stub
that records the calls made through it (`calls`), calling it makes a
new Stub (kept in `made`), and connect()/emit() keep and call callbacks
the way GObject does. The rest is the handful of classes whose callbacks
GTK calls, with the signatures GTK really uses: an action, the main
loop's timers, a file dialog, a web view and a script's result. Where a
test hands the shell one of those, the shell's own callbacks run as
they do under GTK, so one with the wrong arguments fails here.
"""

from __future__ import annotations

import json
import sys
import types
from typing import Any, Callable

SOURCE_REMOVE = 0
SOURCE_CONTINUE = 1


class Stub:
    """Any type the shell need not understand. Its attributes are Stubs
    that record the calls made through them, and calling it makes a new
    Stub. bind() puts a real function or class in place of one. Names
    GTK adds to every object (__gtype__) are stubbed like the rest; the
    names Python looks for itself are not, so introspection still sees
    a plain object."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.calls: list[tuple[tuple, dict[str, Any]]] = []
        self.made: list[Stub] = []
        self._attrs: dict[str, Any] = {}
        self._signals: dict[str, list[tuple[Callable, tuple]]] = {}

    def __getattr__(self, name: str) -> Any:
        if name.startswith("__") and name != "__gtype__":
            raise AttributeError(name)
        stub = self._attrs.get(name)
        if stub is None:
            stub = self._attrs[name] = Stub(f"{self.name}.{name}")
        return stub

    def __call__(self, *args: Any, **kwargs: Any) -> "Stub":
        self.calls.append((args, kwargs))
        made = Stub(f"{self.name}()")
        self.made.append(made)
        return made

    def bind(self, name: str, value: Any) -> None:
        """Answer `name` with `value` from now on, instead of a Stub."""
        self._attrs[name] = value

    def connect(self, signal: str, callback: Callable, *user_data: Any):
        """GObject: the callback is kept by signal name with the data
        given here, and called with the emitter, the signal's own
        arguments, then that data (emit)."""
        handlers = self._signals.setdefault(signal, [])
        handlers.append((callback, user_data))
        return len(handlers)

    def emit(self, signal: str, *args: Any) -> None:
        for callback, user_data in list(self._signals.get(signal, ())):
            callback(self, *args, *user_data)

    # Flags the shell combines while it loads (Gdk.ToplevelState and
    # the like) stay Stubs: a test that needs their values binds real
    # ones.
    def __or__(self, other: Any) -> "Stub":
        return Stub(f"({self.name}|)")

    __ror__ = __or__

    def __and__(self, other: Any) -> "Stub":
        return Stub(f"({self.name}&)")

    __rand__ = __and__

    def __repr__(self) -> str:
        return f"<{self.name} stub>"


class Error(Exception):
    """GLib.Error as PyGObject raises it: a message, a domain and a
    code, with matches() for the last two."""

    def __init__(self, message: str = "", domain: Any = 0, code: Any = 0):
        super().__init__(message)
        self.message = message
        self.domain = domain
        self.code = code

    def matches(self, domain: Any, code: Any) -> bool:
        return self.domain == domain and self.code == code

    @staticmethod
    def new_literal(domain: Any, message: str, code: Any) -> "Error":
        return Error(message, domain, code)


class Variant:
    """GLib.Variant for the kinds the shell builds: a boolean and a
    string, or any value with its type string."""

    def __init__(self, kind: str, value: Any) -> None:
        self.kind = kind
        self.value = value

    @staticmethod
    def new_boolean(value: bool) -> "Variant":
        return Variant("b", bool(value))

    @staticmethod
    def new_string(value: str) -> "Variant":
        return Variant("s", value)

    def get_boolean(self) -> bool:
        return self.value

    def get_string(self) -> str:
        return self.value


class Uri:
    """GLib.Uri's one call the shell makes: the scheme of a URI, in
    small letters, or None where there is none."""

    @staticmethod
    def peek_scheme(uri: str) -> str | None:
        end = uri.find(":")
        return uri[:end].lower() if end > 0 else None


class Timers:
    """The main loop's sources, run by hand. GLib.timeout_add(ms, fn,
    *data) and its siblings return an id; run(id) calls fn(*data) and
    drops the source when that returns SOURCE_REMOVE, as the main loop
    does."""

    def __init__(self) -> None:
        self._next = 1
        self.sources: dict[int, tuple[Callable, tuple]] = {}

    def add(self, fn: Callable, data: tuple) -> int:
        source_id = self._next
        self._next += 1
        self.sources[source_id] = (fn, data)
        return source_id

    def remove(self, source_id: int) -> None:
        self.sources.pop(source_id, None)

    def run(self, source_id: int) -> Any:
        """Fire one source once. Returns what its callback returned:
        SOURCE_REMOVE means the source is gone afterwards."""
        fn, data = self.sources[source_id]
        result = fn(*data)
        # The callback may have removed its own source on the way, as
        # the shell's savers do: a removed source is simply gone.
        if result == SOURCE_REMOVE:
            self.sources.pop(source_id, None)
        return result


class SimpleAction:
    """Gio.SimpleAction. activate() calls the handlers connected to
    "activate" with (action, parameter), and only while enabled: in
    GIO, activating a disabled action does nothing."""

    def __init__(self, name: str, parameter_type: Any = None,
                 state: Any = None) -> None:
        self._name = name
        self._state = state
        self._enabled = True
        self._signals: dict[str, list[tuple[Callable, tuple]]] = {}

    @staticmethod
    def new(name: str, parameter_type: Any = None) -> "SimpleAction":
        return SimpleAction(name, parameter_type)

    @staticmethod
    def new_stateful(name: str, parameter_type: Any,
                     state: Any) -> "SimpleAction":
        return SimpleAction(name, parameter_type, state)

    def connect(self, signal: str, callback: Callable, *user_data: Any):
        handlers = self._signals.setdefault(signal, [])
        handlers.append((callback, user_data))
        return len(handlers)

    def activate(self, parameter: Any = None) -> None:
        if self._enabled:
            for callback, user_data in self._signals.get("activate", ()):
                callback(self, parameter, *user_data)

    def get_name(self) -> str:
        return self._name

    def get_state(self) -> Any:
        return self._state

    def set_state(self, value: Any) -> None:
        self._state = value

    def get_enabled(self) -> bool:
        return self._enabled

    def set_enabled(self, enabled: bool) -> None:
        self._enabled = enabled


class Application:
    """Gio.Application, which is also Gtk.Application's own part: an
    action group (add_action, lookup_action, activate_action) and the
    list of windows."""

    def __init__(self, application_id: str = None, flags: Any = None) -> None:
        self.application_id = application_id
        self.quits = 0
        self._actions: dict[str, SimpleAction] = {}
        self._windows: list[Any] = []
        self._signals: dict[str, list[tuple[Callable, tuple]]] = {}

    @staticmethod
    def do_startup(app: Any) -> None:
        """Gtk.Application's own startup, which the shell calls first."""

    def add_action(self, action: SimpleAction) -> None:
        self._actions[action.get_name()] = action

    def lookup_action(self, name: str) -> Any:
        return self._actions.get(name)

    def activate_action(self, name: str, parameter: Any = None) -> None:
        action = self._actions.get(name)
        if action is not None and action.get_enabled():
            action.activate(parameter)

    def add_window(self, window: Any) -> None:
        self._windows.append(window)

    def get_windows(self) -> list[Any]:
        return list(self._windows)

    def connect(self, signal: str, callback: Callable, *user_data: Any):
        handlers = self._signals.setdefault(signal, [])
        handlers.append((callback, user_data))
        return len(handlers)

    def quit(self) -> None:
        self.quits += 1


class DialogError:
    """Gtk.DialogError: its quark() and the DISMISSED code."""

    DISMISSED = "dismissed"

    @staticmethod
    def quark() -> str:
        return "gtk-dialog-error-quark"


class FileDialog:
    """Gtk.FileDialog. save() and open() take (parent, cancellable,
    callback) and have callback(dialog, result) called once the user is
    done. finish(result) is that moment for the oldest one shown;
    save_finish() and open_finish() then give `result` when it is a
    file, or raise it when it is a GLib.Error."""

    # Every dialog made, oldest first: how a test gets hold of one.
    made: list["FileDialog"] = []

    def __init__(self, **kwargs: Any) -> None:
        self.kwargs = kwargs
        self.pending: list[Callable] = []
        self.shown: list[str] = []
        FileDialog.made.append(self)

    def save(self, parent: Any, cancellable: Any, callback: Callable):
        self.shown.append("save")
        self.pending.append(callback)

    def open(self, parent: Any, cancellable: Any, callback: Callable):
        self.shown.append("open")
        self.pending.append(callback)

    def finish(self, result: Any) -> None:
        assert self.pending, "the dialog was not shown"
        callback = self.pending.pop(0)
        callback(self, result)

    @staticmethod
    def save_finish(result: Any) -> Any:
        if isinstance(result, Exception):
            raise result
        return result

    @staticmethod
    def open_finish(result: Any) -> Any:
        return FileDialog.save_finish(result)


class JavascriptResult:
    """What WebKitGTK's evaluate_javascript_finish() gives for a
    script's value: the type tests and getters the shell calls."""

    def __init__(self, value: Any) -> None:
        self.value = value

    def is_boolean(self) -> bool:
        return isinstance(self.value, bool)

    def to_boolean(self) -> bool:
        return self.value

    def is_string(self) -> bool:
        return isinstance(self.value, str)

    def to_string(self) -> str:
        return self.value

    def to_json(self, _indent: int = 0) -> str:
        return json.dumps(self.value)


class File:
    """Gio.File as the shell reads and writes one: get_path(), and
    load_contents() giving (ok, bytes, etag)."""

    def __init__(self, path: str, data: bytes = b"") -> None:
        self._path = path
        self._data = data

    def get_path(self) -> str:
        return self._path

    def load_contents(self, _cancellable: Any = None):
        return True, self._data, ""


class WebView:
    """WebKitGTK's WebView as PageView drives it. evaluate_javascript(
    script, length, world, cancellable, return_type, callback) queues
    the script; answer(result) finishes the oldest one the way WebKitGTK
    does, calling callback(view, result), after which
    evaluate_javascript_finish(result) gives `result`, or raises it when
    it is an exception. An exception in the shell's callback comes out
    of answer(): under GTK the main loop prints it and drops it, and
    whatever was to follow never runs. connect() and emit() are
    GObject's."""

    def __init__(self) -> None:
        self.pending: list[tuple[str, Callable]] = []
        self.calls: list[tuple] = []
        self.uri: str | None = None
        # WebKit's back-forward list: whether a load ever committed.
        self.history_item: Any = None
        self._signals: dict[str, list[tuple[Callable, tuple]]] = {}

    @property
    def scripts(self) -> list[str]:
        """The scripts asked for and not yet answered, oldest first."""
        return [script for script, _callback in self.pending]

    def evaluate_javascript(self, script: str, _length: int, _world: Any,
                            _cancellable: Any, _return_type: Any,
                            callback: Callable) -> None:
        self.pending.append((script, callback))

    @staticmethod
    def evaluate_javascript_finish(result: Any) -> Any:
        if isinstance(result, Exception):
            raise result
        return result

    def answer(self, result: Any) -> None:
        assert self.pending, "no script was asked for"
        _script, callback = self.pending.pop(0)
        callback(self, result)

    def connect(self, signal: str, callback: Callable, *user_data: Any):
        handlers = self._signals.setdefault(signal, [])
        handlers.append((callback, user_data))
        return len(handlers)

    def emit(self, signal: str, *args: Any) -> None:
        for callback, user_data in list(self._signals.get(signal, ())):
            callback(self, *args, *user_data)

    def add_controller(self, controller: Any) -> None:
        self.calls.append(("add_controller", controller))

    def grab_focus(self) -> None:
        self.calls.append(("grab_focus",))

    def load_uri(self, uri: str) -> None:
        self.uri = uri
        self.calls.append(("load_uri", uri))

    def reload(self) -> None:
        self.calls.append(("reload",))

    def get_uri(self) -> str | None:
        return self.uri

    def get_back_forward_list(self) -> Any:
        return types.SimpleNamespace(
            get_current_item=lambda: self.history_item
        )

    def terminate_web_process(self) -> None:
        self.calls.append(("terminate_web_process",))


class Namespace(types.ModuleType):
    """The `gi.repository` module (and `cairo`): Gtk, Gio, WebKit and
    the rest are Stubs found by name, with the stand-in's own classes
    bound into Gio, GLib and Gtk. `finsical_shell` reads nothing from
    cairo but its being there."""

    def __init__(self, name: str) -> None:
        super().__init__(name)
        self.namespaces: dict[str, Stub] = {}
        self.timers = Timers()

    def __getattr__(self, name: str) -> Any:
        if name.startswith("__"):
            raise AttributeError(name)
        namespace = self.namespaces.get(name)
        if namespace is None:
            namespace = self.namespaces[name] = Stub(name)
        return namespace


def _bind(repository: Namespace) -> None:
    timers = repository.timers
    repository.GLib._attrs.update({
        "SOURCE_REMOVE": SOURCE_REMOVE,
        "SOURCE_CONTINUE": SOURCE_CONTINUE,
        "PRIORITY_DEFAULT": 0,
        "Error": Error,
        "Variant": Variant,
        "Uri": Uri,
        "timeout_add": lambda _ms, fn, *data: timers.add(fn, data),
        "timeout_add_seconds": lambda _s, fn, *data: timers.add(fn, data),
        "unix_signal_add": lambda _priority, _signal, fn, *data: timers.add(
            fn, data
        ),
        "source_remove": timers.remove,
    })
    repository.Gio._attrs.update({
        "SimpleAction": SimpleAction,
        "Application": Application,
    })
    repository.Gtk._attrs.update({
        "Application": Application,
        "FileDialog": FileDialog,
        "DialogError": DialogError,
    })


_INSTALLED: Namespace | None = None


def install() -> Namespace:
    """Put the stand-in in place of PyGObject, if it is not already, and
    return the `gi.repository` it answers with: its `timers` are the
    main loop's sources, run by hand."""
    global _INSTALLED
    if _INSTALLED is None:
        if "finsical_shell.shell" in sys.modules:
            raise RuntimeError(
                "gtkstandin.install() must run before the Linux shell"
                " is imported"
            )
        repository = Namespace("gi.repository")
        _bind(repository)
        gi = types.ModuleType("gi")
        gi.require_version = lambda *_args: None
        gi.require_foreign = lambda *_args: None
        gi.repository = repository
        sys.modules["gi"] = gi
        sys.modules["gi.repository"] = repository
        sys.modules["cairo"] = Namespace("cairo")
        _INSTALLED = repository
    return _INSTALLED
