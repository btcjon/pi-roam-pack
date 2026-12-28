#!/usr/bin/env bash
# Headless build + sign + install + launch script for RuddirPi on your iPhone over SSH.
# Unlocks ONLY the dedicated build keychain (BUILD_KC, default ruddir-build.keychain-db)
# via `security -i` stdin (no password in argv/ps), builds with xcodebuild, installs &
# launches via xcrun devicectl, then restores the keychain search list and locks the
# build keychain in an EXIT trap. Never touches login.keychain-db.
#
# Usage (from repo root on your Mac):
#   ./scripts/push-to-iphone.sh
#   ./scripts/push-to-iphone.sh --skip-build
#   BUILD_KC=~/.appstoreconnect/private_keys/ruddir-signing.keychain-db PASS_FILE=/path/to/pass ./scripts/push-to-iphone.sh
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "error: run this script on macOS (e.g. via ssh mac)." >&2
  exit 1
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

BUILD_KC="${BUILD_KC:-$HOME/Library/Keychains/ruddir-build.keychain-db}"
PASS_FILE="${PASS_FILE:-$HOME/.config/ruddir-build-keychain.pass}"
DEVICE_UDID="${DEVICE_UDID:-YOUR_IPHONE_UDID}"   # Your iPhone UDID
BUNDLE_ID="${BUNDLE_ID:-com.example.pi-roam}"
TEAM_ID="${TEAM_ID:-YOUR_APPLE_TEAM_ID}"
SCHEME="${SCHEME:-RuddirPi}"
WORKSPACE="${WORKSPACE:-ios/RuddirPi.xcworkspace}"
CONFIGURATION="${CONFIGURATION:-Release}"
DERIVED_DATA="${DERIVED_DATA:-build}"
APP_PATH="${APP_PATH:-$DERIVED_DATA/Build/Products/${CONFIGURATION}-iphoneos/${SCHEME}.app}"
SKIP_BUILD=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-build) SKIP_BUILD=1; shift ;;
    -h|--help) sed -n '2,11p' "$0"; exit 0 ;;
    *) echo "error: unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ ! -f "$BUILD_KC" ]]; then
  echo "error: build keychain not found: $BUILD_KC (run scripts/setup-build-keychain.sh --p12 FILE once on Mac)." >&2
  exit 1
fi

if [[ ! -f "$PASS_FILE" ]]; then
  echo "error: keychain password file not found: $PASS_FILE" >&2
  exit 1
fi

# Require strict 0600 permissions on the password file.
FILE_PERMS="$(stat -f '%Lp' "$PASS_FILE")"
if [[ "$FILE_PERMS" != "600" ]]; then
  echo "error: $PASS_FILE must be chmod 600 (currently $FILE_PERMS)." >&2
  exit 1
fi

# Double-quote a string safely for `security -i` stdin command parsing.
sec_quote() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  printf '"%s"' "$s"
}

# Save original user keychain search list so we can restore it on exit.
ORIG_KEYCHAINS=()
while IFS= read -r line; do
  kc="$(echo "$line" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//')"
  [[ -n "$kc" ]] && ORIG_KEYCHAINS+=("$kc")
done < <(security list-keychains -d user)

cleanup() {
  local rc=$?
  unset KC_PASS Q_KC_PASS || true
  if [[ ${#ORIG_KEYCHAINS[@]} -gt 0 ]]; then
    security list-keychains -d user -s "${ORIG_KEYCHAINS[@]}" 2>/dev/null || true
  fi
  security lock-keychain "$BUILD_KC" 2>/dev/null || true
  exit "$rc"
}
trap cleanup EXIT INT TERM

# Unlock ONLY the dedicated build keychain via `security -i` stdin (no password in argv/ps).
KC_PASS="$(<"$PASS_FILE")"
Q_KC_PASS="$(sec_quote "$KC_PASS")"
Q_BUILD_KC="$(sec_quote "$BUILD_KC")"
security -i >/dev/null <<EOF
unlock-keychain -p ${Q_KC_PASS} ${Q_BUILD_KC}
EOF
unset KC_PASS Q_KC_PASS

security list-keychains -d user -s "$BUILD_KC" "${ORIG_KEYCHAINS[@]}"

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  export PI_PUSH="${PI_PUSH:-sandbox}"
  export EXPO_PUBLIC_PI_SERVER_URL="${EXPO_PUBLIC_PI_SERVER_URL:-https://pi.example.com/}"
  export CI=1 COCOAPODS_DISABLE_STATS=1 LANG=en_US.UTF-8

  nice -n 15 xcodebuild \
    -workspace "$WORKSPACE" \
    -scheme "$SCHEME" \
    -configuration "$CONFIGURATION" \
    -sdk iphoneos \
    -destination "id=$DEVICE_UDID" \
    -derivedDataPath "$DERIVED_DATA" \
    -jobs "${JOBS:-4}" \
    -allowProvisioningUpdates \
    DEVELOPMENT_TEAM="$TEAM_ID" \
    CODE_SIGN_IDENTITY="Apple Development" \
    OTHER_CODE_SIGN_FLAGS="--keychain $BUILD_KC" \
    build
fi

if [[ ! -d "$APP_PATH" ]]; then
  echo "error: built app not found at $APP_PATH" >&2
  exit 1
fi

echo "Installing $APP_PATH onto $DEVICE_UDID..."
xcrun devicectl device install app --device "$DEVICE_UDID" "$APP_PATH"

echo "Launching $BUNDLE_ID on $DEVICE_UDID..."
xcrun devicectl device process launch --device "$DEVICE_UDID" "$BUNDLE_ID"

echo "Done ($BUILD_KC will lock on exit)."
