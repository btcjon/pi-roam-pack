#!/usr/bin/env bash
set -euo pipefail

# Recompile and test every Blood skill template against a given Blood binary.
# Usage:
#   ./verify-templates.sh [--blood /path/to/blood] [--mac-host ssh-alias] [--mac-blood /path/to/blood]

SKILL_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TEMPLATES="$SKILL_DIR/templates"
BLOOD="${BLOOD:-blood}"
MAC_HOST=""
MAC_BLOOD=""

while [ $# -gt 0 ]; do
  case "$1" in
    --blood) BLOOD="$2"; shift 2 ;;
    --mac-host) MAC_HOST="$2"; shift 2 ;;
    --mac-blood) MAC_BLOOD="$2"; shift 2 ;;
    -h|--help)
      echo "Usage: $0 [--blood PATH] [--mac-host HOST] [--mac-blood PATH]"
      exit 0
      ;;
    *) echo "Unknown arg: $1" >&2; exit 2 ;;
  esac
done

TMP="$(mktemp -d "${TMPDIR:-/tmp}/blood-verify.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

OS="$(uname -s)"
CAP=()
if [ "$OS" = "Linux" ] && command -v systemd-run >/dev/null 2>&1; then
  if systemd-run --user --scope -q -p MemoryMax=4G -p MemorySwapMax=0 true 2>/dev/null; then
    CAP=(systemd-run --user --scope -q -p MemoryMax=4G -p MemorySwapMax=0 timeout -k 5 180)
  fi
fi

run_cap() {
  if [ ${#CAP[@]} -gt 0 ]; then
    "${CAP[@]}" "$@"
  else
    "$@"
  fi
}

VERSION="$("$BLOOD" --version 2>&1 || true)"
echo "Blood version: $VERSION"
echo "Host OS: $OS ($(uname -m))"
echo ""

PASS=0
FAIL=0
RESULTS=()

record() {
  local name="$1" status="$2" detail="$3"
  RESULTS+=("$name | $status | $detail")
  if [ "$status" = "PASS" ]; then PASS=$((PASS + 1)); else FAIL=$((FAIL + 1)); fi
}

verify_cli_csv() {
  local d="$TMP/cli-csv"
  cp -r "$TEMPLATES/cli-csv" "$d"
  (
    cd "$d"
    run_cap "$BLOOD" --db "$TMP/csv.db" check >/dev/null
    run_cap "$BLOOD" --db "$TMP/csv.db" lint >/dev/null
    run_cap "$BLOOD" --db "$TMP/csv.db" test >/dev/null
    run_cap "$BLOOD" --db "$TMP/csv.db" build -o "$TMP/csv_bin" >/dev/null
    local out
    out="$(printf 'cat,amt\na,10\nb,5\na,7\n' | "$TMP/csv_bin")"
    [ "$out" = "$(printf 'a\t17\nb\t5')" ]
  )
}

verify_lib_c_abi() {
  local d="$TMP/lib-c-abi"
  cp -r "$TEMPLATES/lib-c-abi" "$d"
  (
    cd "$d"
    run_cap "$BLOOD" --db "$TMP/lib.db" check >/dev/null
    run_cap "$BLOOD" --db "$TMP/lib.db" lint >/dev/null
    run_cap "$BLOOD" --db "$TMP/lib.db" test >/dev/null
    mkdir -p "$TMP/lib-out"
    local ext="so"
    [ "$OS" = "Darwin" ] && ext="dylib"
    run_cap "$BLOOD" --db "$TMP/lib.db" build stats_lib --emit cdylib \
      --emit-header "$TMP/lib-out/stats_lib.h" -o "$TMP/lib-out/libstats_lib.$ext" >/dev/null
    local cc="${BLOOD_CC:-clang}"
    "$cc" host.c -I"$TMP/lib-out" -L"$TMP/lib-out" -lstats_lib -Wl,-rpath,"$TMP/lib-out" -o "$TMP/lib-out/host"
    "$TMP/lib-out/host" >/dev/null
  )
}

verify_lib_wasm() {
  local d="$TMP/lib-wasm"
  cp -r "$TEMPLATES/lib-c-abi" "$d"
  (
    cd "$d"
    run_cap "$BLOOD" --db "$TMP/wasm.db" build stats_lib --emit cdylib \
      --target wasm32-unknown-unknown -o "$TMP/stats_lib.wasm" >/dev/null
    [ -s "$TMP/stats_lib.wasm" ]
  )
}

verify_concurrency() {
  local d="$TMP/concurrency"
  cp -r "$TEMPLATES/concurrency" "$d"
  (
    cd "$d"
    run_cap "$BLOOD" --db "$TMP/conc.db" check >/dev/null
    run_cap "$BLOOD" --db "$TMP/conc.db" lint >/dev/null
    run_cap "$BLOOD" --db "$TMP/conc.db" test --engine vm -k deterministic >/dev/null
    run_cap "$BLOOD" --db "$TMP/conc.db" test -k PoolTasks >/dev/null
    run_cap "$BLOOD" --db "$TMP/conc.db" build -o "$TMP/conc_bin" >/dev/null
    "$TMP/conc_bin" | grep -q "sum=55"
  )
}

verify_http_json() {
  local d="$TMP/http-json"
  cp -r "$TEMPLATES/http-json" "$d"
  (
    cd "$d"
    if [ ! -f package.lock ]; then run_cap "$BLOOD" pkg lock >/dev/null; fi
    run_cap "$BLOOD" --db "$TMP/http.db" check >/dev/null
    run_cap "$BLOOD" --db "$TMP/http.db" lint >/dev/null
    run_cap "$BLOOD" --db "$TMP/http.db" test >/dev/null
    run_cap "$BLOOD" --db "$TMP/http.db" build -o "$TMP/http_bin" >/dev/null
    local port=18093
    PORT="$port" "$TMP/http_bin" >"$TMP/http.log" 2>&1 &
    local pid=$!
    trap "kill $pid 2>/dev/null || true" RETURN
    for _ in $(seq 1 40); do
      if curl -sf "http://127.0.0.1:$port/health" >/dev/null 2>&1; then break; fi
      sleep 0.1
    done
    curl -sf "http://127.0.0.1:$port/health" | grep -q '"ok":true'
    curl -sf -X POST -H 'Content-Type: application/json' -d '{"text":"probe"}' \
      "http://127.0.0.1:$port/notes" | grep -q '"id":1'
    kill -INT "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  )
}

verify_tui_app() {
  local d="$TMP/tui-app"
  cp -r "$TEMPLATES/tui-app" "$d"
  (
    cd "$d"
    if [ ! -f package.lock ]; then run_cap "$BLOOD" pkg lock >/dev/null; fi
    run_cap "$BLOOD" --db "$TMP/tui.db" check >/dev/null
    run_cap "$BLOOD" --db "$TMP/tui.db" lint >/dev/null
    run_cap "$BLOOD" --db "$TMP/tui.db" test >/dev/null
    run_cap "$BLOOD" --db "$TMP/tui.db" build -o "$TMP/tui_bin" >/dev/null
    [ -x "$TMP/tui_bin" ]
  )
}

for pair in \
  "cli-csv:verify_cli_csv:Linux/macOS CLI + MemFs tests" \
  "lib-c-abi:verify_lib_c_abi:cdylib + generated C header + C host" \
  "concurrency:verify_concurrency:VM fibers + PoolTasks + channels" \
  "http-json:verify_http_json:pkg/http loopback + live localhost curl" \
  "tui-app:verify_tui_app:pkg/tui headless TestApp + native build"; do
  IFS=: read -r name fn desc <<< "$pair"
  if "$fn" >"$TMP/$name.err" 2>&1; then
    record "$name" "PASS" "$desc"
  else
    record "$name" "FAIL" "$(tail -n 3 "$TMP/$name.err" | tr '\n' ' ')"
  fi
done

if [ -n "${BLOOD_WASM_LD:-}" ] || command -v wasm-ld >/dev/null 2>&1; then
  if verify_lib_wasm >"$TMP/wasm.err" 2>&1; then
    record "lib-c-abi (wasm32)" "PASS" "wasm32-unknown-unknown cdylib"
  else
    record "lib-c-abi (wasm32)" "FAIL" "$(tail -n 3 "$TMP/wasm.err" | tr '\n' ' ')"
  fi
fi

run_apple_local() {
  local b="$1"
  local d1="$TMP/macos-appkit"
  cp -r "$TEMPLATES/macos-appkit" "$d1"
  if (cd "$d1" && "$b" --db "$TMP/mac.db" check . >/dev/null && "$b" --db "$TMP/mac.db" lint . >/dev/null && "$b" --db "$TMP/mac.db" build mac_app.main -o "$TMP/mac_bin" >/dev/null && "$TMP/mac_bin" | grep -q "clicks=2"); then
    record "macos-appkit" "PASS" "offscreen AppKit build + run"
  else
    record "macos-appkit" "FAIL" "macos-appkit failed"
  fi
  local d2="$TMP/ios-uikit"
  cp -r "$TEMPLATES/ios-uikit" "$d2"
  if (cd "$d2" && BLOOD="$b" BLOOD_DB="$TMP/ios.db" OUT_DIR="$TMP/ios-out" bash ./build-ios.sh >/dev/null); then
    record "ios-uikit" "PASS" "ios-sim-arm64 + ios-arm64 + symbol audit"
  else
    record "ios-uikit" "FAIL" "ios-uikit failed"
  fi
}

if [ "$OS" = "Darwin" ]; then
  run_apple_local "$BLOOD"
elif [ -n "$MAC_HOST" ]; then
  MB="${MAC_BLOOD:-blood}"
  if tar -C "$TEMPLATES" -cf - macos-appkit ios-uikit | ssh -o ConnectTimeout=5 "$MAC_HOST" "
    set -euo pipefail
    RTMP=\$(mktemp -d /tmp/blood-verify-mac.XXXXXX)
    trap 'rm -rf \"\$RTMP\"' EXIT
    tar -C \"\$RTMP\" -xf -
    cd \"\$RTMP/macos-appkit\"
    \"$MB\" --db \"\$RTMP/mac.db\" check . >/dev/null
    \"$MB\" --db \"\$RTMP/mac.db\" lint . >/dev/null
    \"$MB\" --db \"\$RTMP/mac.db\" build mac_app.main -o \"\$RTMP/mac_bin\" >/dev/null
    \"\$RTMP/mac_bin\" | grep -q 'clicks=2'
    cd \"\$RTMP/ios-uikit\"
    BLOOD=\"$MB\" BLOOD_DB=\"\$RTMP/ios.db\" OUT_DIR=\"\$RTMP/ios-out\" bash ./build-ios.sh >/dev/null
  " >"$TMP/mac.err" 2>&1; then
    record "macos-appkit (via $MAC_HOST)" "PASS" "offscreen AppKit build + run"
    record "ios-uikit (via $MAC_HOST)" "PASS" "ios-sim-arm64 + ios-arm64 + symbol audit"
  else
    record "apple-templates (via $MAC_HOST)" "FAIL" "$(tail -n 3 "$TMP/mac.err" | tr '\n' ' ')"
  fi
fi

echo "Template | Status | Details"
echo "---|---|---"
for row in "${RESULTS[@]}"; do
  echo "$row"
done
echo ""
echo "Summary: $PASS passed, $FAIL failed (against $VERSION)"
[ "$FAIL" -eq 0 ]
