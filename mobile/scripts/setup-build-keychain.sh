#!/usr/bin/env bash
# One-time interactive setup on your Mac (run directly in Mac Terminal, never over SSH).
# Creates a dedicated ~/Library/Keychains/ruddir-build.keychain-db holding ONLY a single
# Apple Development signing identity from a .p12 exported from Keychain Access.
# Never exports, dumps, modifies, or weakens login.keychain-db.
#
# Usage:
#   ./scripts/setup-build-keychain.sh --p12 /path/to/apple-dev.p12
#
# Stores the new build-keychain password in ~/.config/ruddir-build-keychain.pass (chmod 0600).
# Passes all passwords to `security -i` via stdin (never in argv / ps).
# Grants import access ONLY to /usr/bin/codesign and /usr/bin/security (no -A).
# Auto-locks ruddir-build.keychain-db after 300s of inactivity and on exit.
set -euo pipefail
umask 077

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "error: run this script on macOS (your Mac Terminal)." >&2
  exit 1
fi

BUILD_KC="${BUILD_KC:-$HOME/Library/Keychains/ruddir-build.keychain-db}"
PASS_FILE="${PASS_FILE:-$HOME/.config/ruddir-build-keychain.pass}"
P12_INPUT=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --p12)
      P12_INPUT="${2:-}"
      shift 2
      ;;
    -h|--help)
      sed -n '2,13p' "$0"
      exit 0
      ;;
    *)
      echo "error: unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

if [[ -z "$P12_INPUT" ]]; then
  echo "error: --p12 /path/to/apple-dev.p12 is required (export only the Apple Development identity from Keychain Access)." >&2
  exit 2
fi

if [[ ! -f "$P12_INPUT" ]]; then
  echo "error: --p12 file not found: $P12_INPUT" >&2
  exit 2
fi

if [[ ! -t 0 ]]; then
  echo "error: run interactively in Mac Terminal (tty required)." >&2
  exit 1
fi

if [[ -e "$BUILD_KC" ]]; then
  echo "error: $BUILD_KC already exists; refusing to overwrite." >&2
  exit 1
fi

# Double-quote a string safely for `security -i` stdin command parsing.
sec_quote() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  printf '"%s"' "$s"
}

KC_CREATED=0
cleanup() {
  local rc=$?
  unset KC_PASS IMPORT_PASS Q_KC_PASS Q_IMPORT_PASS || true
  if [[ "$KC_CREATED" -eq 1 && -e "$BUILD_KC" ]]; then
    security lock-keychain "$BUILD_KC" 2>/dev/null || true
  fi
  exit "$rc"
}
trap cleanup EXIT INT TERM

read -r -s -p "Enter export password for $P12_INPUT: " IMPORT_PASS
echo

# Generate a dedicated hex password for ruddir-build.keychain-db and save with 0600 perms.
mkdir -p "$(dirname "$PASS_FILE")"
chmod 700 "$(dirname "$PASS_FILE")"
KC_PASS="$(openssl rand -hex 32)"
printf '%s' "$KC_PASS" > "$PASS_FILE"
chmod 600 "$PASS_FILE"

Q_BUILD_KC="$(sec_quote "$BUILD_KC")"
Q_P12_INPUT="$(sec_quote "$P12_INPUT")"
Q_KC_PASS="$(sec_quote "$KC_PASS")"
Q_IMPORT_PASS="$(sec_quote "$IMPORT_PASS")"

# Create, configure, import ONLY the provided .p12 (restricted to codesign/security, no -A),
# and set partition list via `security -i` stdin so no password ever appears in argv/ps.
KC_CREATED=1
security -i >/dev/null <<EOF
create-keychain -p ${Q_KC_PASS} ${Q_BUILD_KC}
set-keychain-settings -lut 300 ${Q_BUILD_KC}
unlock-keychain -p ${Q_KC_PASS} ${Q_BUILD_KC}
import ${Q_P12_INPUT} -k ${Q_BUILD_KC} -P ${Q_IMPORT_PASS} -T /usr/bin/codesign -T /usr/bin/security
set-key-partition-list -S apple-tool:,apple:,codesign: -s -k ${Q_KC_PASS} ${Q_BUILD_KC}
EOF

unset KC_PASS IMPORT_PASS Q_KC_PASS Q_IMPORT_PASS

# Verify imported identity and lock ruddir-build.keychain-db.
echo "Identities in $BUILD_KC:"
security find-identity -v -p codesigning "$BUILD_KC"
security lock-keychain "$BUILD_KC"

echo "Done."
echo "  Keychain: $BUILD_KC (locked; auto-locks after 300s)"
echo "  Password: $PASS_FILE (chmod 0600)"
echo "  login.keychain-db was NOT touched."
