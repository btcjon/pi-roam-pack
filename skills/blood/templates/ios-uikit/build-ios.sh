#!/usr/bin/env bash
set -euo pipefail
# Build iOS Simulator + Device staticlibs and unsigned Mach-O binaries for symbol verification.
# Does not touch code signing or keychains.
BLOOD="${BLOOD:-blood}"
DB="${BLOOD_DB:-$PWD/.blood-ios-build.db}"
OUT="${OUT_DIR:-$PWD/build}"
export BLOOD_CC="$(xcrun -f clang)"
export BLOOD_IOS_SDK="$(xcrun --sdk iphoneos --show-sdk-path)"
export BLOOD_IOS_SIMULATOR_SDK="$(xcrun --sdk iphonesimulator --show-sdk-path)"

"$BLOOD" --db "$DB" check .
"$BLOOD" --db "$DB" lint .

mkdir -p "$OUT/ios-sim/BloodIOSApp.app" "$OUT/ios-device"
"$BLOOD" --db "$DB" build ios_app --emit staticlib --target ios-sim-arm64 -o "$OUT/ios-sim/libios_app.a"
xcrun --sdk iphonesimulator clang \
  -target arm64-apple-ios17.4-simulator -isysroot "$BLOOD_IOS_SIMULATOR_SDK" \
  "$OUT/ios-sim/libios_app.a" -o "$OUT/ios-sim/BloodIOSApp.app/BloodIOSApp" \
  -Wl,-e,_app_main -Wl,-dead_strip -framework UIKit -framework Foundation -framework CoreGraphics -lobjc
cp Info.plist "$OUT/ios-sim/BloodIOSApp.app/Info.plist"

"$BLOOD" --db "$DB" build ios_app --emit staticlib --target ios-arm64 -o "$OUT/ios-device/libios_app.a"
xcrun --sdk iphoneos clang \
  -target arm64-apple-ios17.4 -isysroot "$BLOOD_IOS_SDK" \
  "$OUT/ios-device/libios_app.a" -o "$OUT/ios-device/BloodIOSApp" \
  -Wl,-e,_app_main -Wl,-dead_strip -framework UIKit -framework Foundation -framework CoreGraphics -lobjc

# Private Apple symbol audit (must be 0 PrivateFrameworks, 0 ___ulock_wait/___ulock_wake)
for BIN in "$OUT/ios-sim/BloodIOSApp.app/BloodIOSApp" "$OUT/ios-device/BloodIOSApp"; do
  if otool -L "$BIN" | grep -qi PrivateFrameworks; then
    echo "FAIL: PrivateFrameworks linked in $BIN" >&2; exit 1
  fi
  if nm -u "$BIN" | grep -qE 'ulock_wait|ulock_wake'; then
    echo "FAIL: private ulock symbol in $BIN (need Blood v0.0.23+)" >&2; exit 1
  fi
done
echo "ios-uikit ok: sim + device built and passed private-symbol audit"
