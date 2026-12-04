#!/usr/bin/env bash
# Run the app's unzip code in the installed Flatpak's own WebKitGTK,
# with a garbage collection every few allocations
# (linux/webkit-gc/unzip.ts). WebKitGTK 2.52.4 to 2.54.4 deadlock a page
# whose script releases a stream reader's lock while a collection runs
# (https://bugs.webkit.org/show_bug.cgi?id=330031), which froze the
# tank while add-ons loaded. Exits as linux/webkit-gc/run.py does.
# Needs npm ci, the app installed (linux/build-flatpak.sh --install), a
# display and a session bus:
#   xvfb-run -a dbus-run-session -- linux/check-webkit-gc.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPOSITORY_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
readonly SCRIPT_DIR REPOSITORY_ROOT
readonly OUT_DIR="$REPOSITORY_ROOT/out/webkit-gc"
readonly APP_ID=dev.finsical.app
# A collection every 10 slow-path allocations: almost every
# releaseLock() call would meet one.
readonly GC_EVERY=10

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"
"$REPOSITORY_ROOT/node_modules/.bin/esbuild" \
  "$SCRIPT_DIR/webkit-gc/unzip.ts" --bundle --format=iife \
  --log-level=warning --outfile="$OUT_DIR/unzip.js"
cp "$SCRIPT_DIR/webkit-gc/run.py" "$OUT_DIR/"
flatpak run --command=python3 --filesystem="$OUT_DIR:ro" \
  --env="JSC_slowPathAllocsBetweenGCs=$GC_EVERY" "$APP_ID" \
  "$OUT_DIR/run.py" "$OUT_DIR/unzip.js"
