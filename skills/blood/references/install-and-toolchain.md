# Install, Pinning, Toolchain, Packages, Lint & Debugging

Verified on `blood 0.0.24 (store vintage #e480e909)`.

## 1. Prerequisites

| Platform | Requirements |
|---|---|
| **macOS 15+ Apple Silicon** | Xcode Command Line Tools (`xcrun -f clang`) |
| **Linux x86-64** | glibc 2.27+, Clang 16+ (`BLOOD_CC`), Haswell/Zen CPU (AVX2; set `BLOOD_CPU=generic` for older CPUs) |
| **Linux arm64** | glibc 2.27+, Clang 16+, Armv8.2 dotprod (or `BLOOD_CPU=generic`) |
| **Windows 10/11 x86-64** | Experimental in `0.x`: Clang 16+, `lld-link`, MSVC C++ Build Tools, Windows SDK (`docs/windows-bootstrap.md`) |
| **WebAssembly** | `wasm-ld` (`BLOOD_WASM_LD`) + wasm32-capable Clang |

## 2. Installing & Verifying Checksums

### Option A: Official user-level installer (POSIX)
Inspect before running:
```sh
curl -fsSLO https://raw.githubusercontent.com/anomalyco/blood/HEAD/tools/install/install.sh
less install.sh && sh install.sh
export PATH="$HOME/.blood/bin:$PATH"
blood --version
```
Installs `blood` + `std-store` into `~/.blood` (SHA-256 verified).

### Option B: Project-local verified archive (no global PATH/profile edits, no sudo)
Keep `blood` and its sibling `std-store/` directory together in the same folder:
```sh
set -euo pipefail
VER=0.0.24
HOST=linux-x86_64   # or macos-arm64 | linux-arm64
DIR="$PWD/.toolchain/blood-$VER"
mkdir -p "$DIR"
BASE="https://github.com/anomalyco/blood/releases/download/v$VER"
curl -fsSL "$BASE/SHA256SUMS.txt" -o "$DIR/SHA256SUMS.txt"
curl -fsSL "$BASE/blood-$VER-$HOST.tar.gz" -o "$DIR/blood-$VER-$HOST.tar.gz"
(cd "$DIR" && grep "  blood-$VER-$HOST.tar.gz\$" SHA256SUMS.txt | sha256sum -c -) # macOS: shasum -a 256 -c -
tar -xzf "$DIR/blood-$VER-$HOST.tar.gz" -C "$DIR"
"$DIR/blood" --version
```
Every archive also bundles `<dir>/share/skill/{SKILL.md,references/,examples/,std.sig,pkg.sig,.version}` and `<dir>/share/migrations/{UPGRADE.md,api-diff.txt,to-*.blood}`.

### Project-local Clang wrapper (Linux without system `clang`)
`BLOOD_CC` must point to an executable named `clang` or `<triple>-clang` (**no `.sh` suffix**). If `clang` is not installed system-wide, extract Ubuntu/Debian `.deb` packages (`clang-21`, `lld-21`, `libclang-common-21-dev`, `llvm-21-linker-tools`) into a local directory with `apt-get download` + `dpkg-deb -x` and point `BLOOD_CC` at a wrapper script named `clang` passing `-resource-dir=...`.

### Memory-capped builds on Linux
Cap compiler/test memory on shared hosts:
```sh
systemd-run --user --scope -q -p MemoryMax=4G -p MemorySwapMax=0 timeout -k 5 180 blood test
```

## 3. Pinning & Upgrading Toolchains

Pin in `workspace.blood` (or standalone `package.blood`):
```blood
Package {
    name: "app"
    toolchain: "0.0.24"   // no leading "v"
}
```
Commands:
```sh
blood toolchain list             # * marks active version
blood toolchain install 0.0.24   # download release
blood toolchain default 0.0.24   # point ~/.blood/bin/blood at version
blood toolchain use 0.0.24       # write toolchain: pin into manifest
blood update --check             # 0=current, 1=update available, 2=error
blood update                     # POSIX: install latest & set default
```
Environment overrides:
- `BLOOD_TOOLCHAIN=0.0.24` overrides manifest pin; `BLOOD_TOOLCHAIN=local` ignores pin (needed before `blood pkg update` on older pins).
- `BLOOD_TOOLCHAIN_AUTO=1` enables non-interactive download in CI (otherwise Blood refuses auto-download without a TTY).
- `BLOOD_OFFLINE=1` or `--frozen` refuses network access (`--frozen` means `--locked` + `--offline` with caching on; use `--read-only-store` for a read-only store).

### Upgrade workflow across `0.0.x` releases
```sh
export BLOOD_TOOLCHAIN=local
blood pkg update
blood rewrite --to 0.0.24 --from 0.0.23           # preview bundled migrations
blood rewrite --to 0.0.24 --from 0.0.23 --apply   # requires clean Git tree (or --allow-dirty)
blood lint --fix --dry-run && blood lint --fix
blood check && blood lint && blood test
```

## 4. Packages & Dependencies (`blood pkg`)

There is no central registry; dependencies resolve from Blood's official repo (`source: .Blood`, pinned to the compiler's `vX.Y.Z` tag), local workspace paths (`.Path { path: "../lib" }` or bare member name), or Git (`.Git { url, tag | branch | rev, path? }`).

```sh
blood pkg add csv                         # prints Dep + Grant lines to paste into manifest
blood pkg add http                        # prints required caps & transitive Grants
blood pkg add github:owner/repo@v0.1.0    # Git tag or 40-hex SHA
blood pkg add ../local-lib                # workspace sibling
blood pkg lock [--offline]                # writes/verifies package.lock
blood pkg fetch [--offline]               # downloads locked packages to ~/.cache/blood/v1/pkgs
blood pkg update [NAME] [--dry-run]       # updates package.lock to current toolchain tag
blood pkg why NAME / blood pkg info NAME
blood pkg remove NAME [--test]
```

## 5. Toolchain Commands Reference

| Category | Command |
|---|---|
| **Check & lint** | `blood check [PATH\|SYM...]`, `blood lint [--fix [--dry-run]] [--dead [--entry NAME]...]` |
| **Inspect** | `blood map [PATH\|GLOB] [--sig] [--docs] [--deps] [--outline] [--kind fn\|type\|trait\|impl\|test]` |
| **Show symbol** | `blood show [--sig \| --docs \| --callers \| --expanded] SYM...` |
| **Test** | `blood test [TARGET...] [-k TEXT] [--list] [--engine vm\|native] [--dev\|--release] [--guard] [--asan\|--tsan\|--ubsan] [--seed N \| --seeds N \| --fuzz 5s \| --replay TOKEN] [--trace TEST] [--show-output]` |
| **Build & run** | `blood build [ENTRY] [-o OUT] [--dev\|--release] [--emit exe\|cdylib\|staticlib\|dylib\|ir] [--opt 0..3\|s\|z] [--lto thin\|full] [--pgo generate\|use=PATH] [--target TRIPLE]`, `blood run [ENTRY\|FILE.blood] [-- ARGS...]` |
| **Perf** | `blood profile ENTRY [--lines \| --alloc \| --heap-live \| --asm \| --static \| --compare TAG]`, `blood bench [-k SUBSTR] [--save TAG \| --compare REF]` |
| **Cache & daemon** | `blood cache prune [--max-gb N] [--dry-run]`, `blood daemon start\|stop\|status` (`BLOOD_DAEMON=1`), `blood lsp` |

Global flags: `--db DIR` (store-opening verbs only — rejected by `new`, `pkg`, `guide`, `toolchain`, `update`), `--store-branch NAME`, `--json`, `--frozen`, `--read-only-store`, `--all-errors`, `--self-profile`. Run `check`, `test`, `lint`, `map`, and `show` from inside a package/workspace directory (`package.blood` or `workspace.blood`).

## 6. Formatting, Linting, Debugging & Editor Support

- **Formatting:** **There is no `blood fmt` command yet** in `v0.0.24`. Follow `blood guide style` and `blood guide naming` (4-space indent, no trailing semicolons, `//`/`///` comments). Use `blood rewrite --pass <name>` for mechanical syntax passes (`blood rewrite --list`).
- **Linting:** `blood lint` checks soundness, dead code (`--dead`), silent catches (`silent_catch`), `unwired_export`, `unmarked_copy`, `needless_clone`, etc. Configure optional `blood-lint.json` at repo root (`{"lexicon": true}` or `"affine": ["pkg.Type"]`); note that in `v0.0.24`, unknown keys in `blood-lint.json` exit `2`, and `blood --json lint` emits `{ schema_version: 1, count, errors, warnings, advice, findings }`.
- **Debugging:**
  - `dbg(expr)` prints expression + value to stderr and returns the value (compiled out in `--release`/Wasm; banned in external deps with `dbg_in_external` — use `std.Log` there).
  - `blood test --trace TEST` (or `--trace bt1_...` replay token) dumps VM frames and last 256 events.
  - Native sanitizers: `blood test --asan` / `--tsan` / `--ubsan` (`--ubsan` covers C/Obj-C; Blood already checks its own integer overflow & bounds), `--guard` (guard pages), `blood build --symbols` (DWARF symbols for `lldb`/`gdb`).
- **Editors & LSP:** `blood lsp` ships with the binary; VS Code, Zed, Neovim, and Sublime Text setups live in `anomalyco/blood/editors/`. Note: `blood lsp` is early and still lacks completion, find-references, and live lint diagnostics (issue `#932`).
- **Cache location:** Outside projects in `~/.cache/blood` (`%LOCALAPPDATA%\blood\cache` on Windows). Never trust a `.blood/` folder committed in an untrusted repo.
