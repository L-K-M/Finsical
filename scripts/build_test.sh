#!/usr/bin/env bash
# Exercise the device selection of scripts/build.sh --target android
# --install and --run with a fake adb and a stub Gradle wrapper.
#
# Usage: scripts/build_test.sh
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

adb_log="$work/adb.log"

# build.sh verifies and builds through node, npm, python3 and the wrapper.
mkdir -p "$work/scripts" "$work/bin" "$work/node_modules" "$work/android"
cp "$here/build.sh" "$work/scripts/build.sh"
chmod +x "$work/scripts/build.sh"
printf '{"version": "1.2.3"}\n' > "$work/package.json"
: > "$work/package-lock.json"
# node_modules is newer than the lockfile, so the run skips npm ci.

cat > "$work/android/gradlew" <<'GRADLEW'
#!/usr/bin/env bash
set -euo pipefail
mkdir -p app/build/outputs/apk/debug app/build/outputs/apk/release
: > app/build/outputs/apk/debug/Finsical-1.2.3-android-debug.apk
: > app/build/outputs/apk/release/Finsical-1.2.3-android-release-unsigned.apk
GRADLEW

cat > "$work/bin/node" <<'NODE'
#!/usr/bin/env bash
printf '1.2.3\n'
NODE

cat > "$work/bin/npm" <<'NPM'
#!/usr/bin/env bash
exit 0
NPM

cat > "$work/bin/python3" <<'PYTHON'
#!/usr/bin/env bash
exit 0
PYTHON

cat > "$work/bin/adb" <<'ADB'
#!/usr/bin/env bash
# A fake adb: prints $FAKE_DEVICES under the usual header and records calls.
set -euo pipefail
printf '%s\n' "$*" >> "$FAKE_ADB_LOG"
case "${1:-}" in
  devices)
    printf 'List of devices attached\n%s\n' "$FAKE_DEVICES"
    ;;
esac
ADB
chmod +x "$work/android/gradlew" "$work/bin/node" "$work/bin/npm" "$work/bin/python3" "$work/bin/adb"

two_devices='emulator-5554          device product:sdk_gphone64_arm64 model:Pixel_7_API_33 device:emu64xa transport_id:1
RFCN30ZXXXX           device product:o1sxeea model:SM_G991B device:o1s transport_id:2'
one_device='emulator-5554          device product:sdk_gphone64_arm64 model:Pixel_7_API_33 device:emu64xa transport_id:1'
unauthorized='RFCN30ZXXXX           unauthorized product:o1sxeea model:SM_G991B device:o1s transport_id:2'

failures=0
status=0
output=

fail() {
  printf 'FAIL %s: %s\n' "$1" "$2" >&2
  printf '%s\n' "$output" | sed 's/^/  /' >&2
  failures=$((failures + 1))
}

# Run the copied build.sh against a fake device list and an optional serial.
run_android() {
  local devices=$1 serial=$2
  shift 2
  : > "$adb_log"
  status=0
  output=$(cd "$work" && PATH="$work/bin:$PATH" FAKE_DEVICES="$devices" ANDROID_SERIAL="$serial" \
    FAKE_ADB_LOG="$adb_log" scripts/build.sh --target android "$@" 2>&1) || status=$?
}

# Check the last run's exit status and, when given, a snippet of its report.
check() {
  local name=$1 want=$2 text=${3:-}
  if [[ $status -ne $want ]]; then
    fail "$name" "exit $status, wanted $want"
    return 0
  fi
  if [[ -n $text && $output != *"$text"* ]]; then
    fail "$name" "no \"$text\" in what it reported"
  fi
}

run_android "$two_devices" '' --install
check "several devices fail" 1 'More than one device or emulator is attached:'
check "several devices are listed" 1 'RFCN30ZXXXX           device product:o1sxeea model:SM_G991B'
check "a command is suggested" 1 'ANDROID_SERIAL=emulator-5554 scripts/build.sh --target android --install'
if grep -q -- 'install -r' "$adb_log"; then
  fail "several devices fail" "installed without a chosen device"
fi

run_android "$two_devices" RFCN30ZXXXX --install
check "ANDROID_SERIAL picks a device" 0
grep -q -- '-s RFCN30ZXXXX install -r' "$adb_log" ||
  fail "ANDROID_SERIAL picks a device" "did not install to the chosen serial"

run_android "$two_devices" missing-serial --install
check "an unknown ANDROID_SERIAL fails" 1 \
  'ANDROID_SERIAL=missing-serial is not an attached, authorized device or emulator.'
check "an unknown ANDROID_SERIAL lists devices" 1 'emulator-5554'
if grep -q -- 'install -r' "$adb_log"; then
  fail "an unknown ANDROID_SERIAL fails" "installed to an unknown serial"
fi

run_android "$one_device" '' --install --run
check "one ready device is used" 0
grep -q -- '-s emulator-5554 install -r' "$adb_log" ||
  fail "one ready device is used" "did not install to the only device"
grep -q -- '-s emulator-5554 shell am start -n dev.finsical.app/.MainActivity' "$adb_log" ||
  fail "one ready device is used" "did not launch on the only device"

run_android "$unauthorized" '' --install
check "an unauthorized device fails" 1 'Connect an authorized device or emulator.'
check "an unauthorized device is listed" 1 'RFCN30ZXXXX           unauthorized'

run_android '' '' --install
check "no devices fails" 1 'Connect an authorized device or emulator.'
if [[ $output == *'Attached but not ready'* ]]; then
  fail "no devices fails" "claimed a device is attached"
fi

if [[ $failures -ne 0 ]]; then
  printf '%s check(s) failed\n' "$failures" >&2
  exit 1
fi
printf 'The install device selection behaves.\n'
