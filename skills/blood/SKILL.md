---
name: blood
description: "Build, test, lint, debug, and ship software in the Blood programming language (blood-lang.org, github.com/anomalyco/blood). Use whenever a task creates, edits, compiles, tests, or debugs `.blood` files, `package.blood`, `workspace.blood`, `@derive`, Blood C/Objective-C/Wasm FFI, Blood CLI/HTTP/UI apps, or evaluates whether Blood fits a project."
---

# Blood Master Skill

> **Tested against:** `blood 0.0.24 (store vintage #e480e909)` on Linux x86-64, WebAssembly (`wasm32-unknown-unknown`), macOS arm64, and iOS (`ios-sim-arm64`, `ios-arm64`), Dec 26, 2026.
> **Pre-alpha warning:** No backward compatibility before `1.0`. The ownership checker still has known gaps. **All Blood cryptography and TLS (`std.crypto`, BLAKE3 in `std.hash`, `pkg/tls`, `pkg/tls/io`, `pkg/http/tls`, `pkg/jwt`, `pkg/bls`, `pkg/kzg`, `pkg/merkle`, `pkg/secp256k1`) are unaudited — NEVER use them in production.**
> **Credit:** Builds on Anomaly's official MIT-licensed `skills/blood/` and built-in `blood guide` (`github.com/anomalyco/blood`, `https://blood-lang.org/llms.txt`).

## 1. Check Version Drift & Live Docs First

Coding agents have no training knowledge of Blood, and Blood breaks APIs across `0.0.x` releases. Before trusting cached syntax:

1. **Check installed version:** `blood --version` (compare against `0.0.24`).
2. **Check if a newer release exists:** `blood update --check` (exits `0` current, `1` update available) or check `https://github.com/anomalyco/blood/releases/latest`.
3. **If newer than `0.0.24`:** read `<toolchain>/share/migrations/UPGRADE.md`, `api-diff.txt`, and `<toolchain>/share/skill/SKILL.md` (or `https://blood-lang.org/llms.txt`), then run `scripts/verify-templates.sh --blood <path>` to spot breakage.
4. **Query live offline docs directly from the binary** instead of guessing:
   - `blood guide list` / `blood guide <topic>` (`std`, `language`, `ownership`, `effects`, `bytes`, `packages`, `concurrency`, `testing`, `ui`, `perf`, `ffi`, `style`, `naming`, `traps`, `upgrading`)
   - `blood map --sig 'std.text.*'` or `blood map --sig 'http.*'` (exact live signatures)
   - `blood show --docs <sym>` (full signature, fields/variants, docs)

## 2. Routing Table (Load Only What You Need)

| Need | Read / Copy |
|---|---|
| Install, SHA-256 verify, pin `toolchain:`, `--db`, `blood pkg`, `lint`, debug, profile, LSP | `references/install-and-toolchain.md` |
| Syntax, types, `where`/`requires`/`ensures`, ownership, `mut`/`move`/`view`/`linear`, `caps`/`grants` | `references/language-and-ownership.md` |
| `needs`/`fails`/`provide`/`layer`, `?`/`??`/`try`/`catch`, `defer`, concurrency, `test`, `pkg/verify` | `references/effects-errors-concurrency.md` |
| C FFI (`extern service`, `@export`, `cdylib`/`staticlib`), Obj-C (`pkg/objc` & direct `@objc`), targets, Apple App Store audit, release builds | `references/interop-and-targets.md` |
| Architecture recipes, real projects, security limits, missing features, **when NOT to use Blood** | `references/recipes-and-ecosystem.md` |
| Compiler error codes & fixes, runtime traps, `v0.0.24` breaks, upstream P1 compiler bugs | `references/errors-and-traps.md` |
| Verified runnable templates (`blood 0.0.24`) | `templates/cli-csv/`, `templates/http-json/`, `templates/lib-c-abi/`, `templates/concurrency/`, `templates/tui-app/`, `templates/macos-appkit/`, `templates/ios-uikit/` |
| Recompile all templates against any Blood binary | `scripts/verify-templates.sh` |

## 3. Workflow & Fast Loop

- **Create:** `blood new app` (`--lib`, `--workspace`).
- **Inner loop:** edit -> `blood test` (incremental; checks selected tests and reachable code; `--engine vm` runs without Clang).
- **Finish gate (once at end, sequentially — see bug `#3777`):** `blood check` -> `blood lint` -> `blood test` -> `blood build`.
- **Isolated store & checkout rules:** pass `--db /path/to/store.db` (or `$BLOOD_DB`) on store-opening verbs (`check`, `lint`, `test`, `build`, `run`, `map`, `show`). Do **not** pass `--db` to non-store verbs (`blood new`, `blood pkg`, `blood guide`, `blood toolchain`, `blood update`). Run `check`/`map`/`show` from inside a package or workspace directory. Never commit `.blood/`.

## 4. Essential Syntax Cheat Card (`v0.0.24`)

| Write this | Never write this |
|---|---|
| `namespace app` (no `;`, no `import` — use full paths `std.num.parse_i64`) | `import ...;` / `use ...;` |
| `//` and `///` comments only | `/* ... */` (rejected) |
| `pub` exported items/fields; `priv` hidden (`priv fn` for test-only helpers) | bare new items (`unwired_export`) |
| `let i: u64 = 0`; `i += 1` (all `let`s are mutable) | `let mut i` |
| `fn f(x: T) -> U needs { S } fails { E }` (`needs`/`fails` AFTER `-> U`) | `needs`/`fails` before `-> U` |
| `f(mut x)`, `f(move x)` (repeat at call site; dot `mut` receiver auto) | `f(x)` for `mut`/`move` params |
| `@derive(Copy)` / `linear struct` (`.clone()` is built-in, never derive `Clone`) | `copy struct` / `@derive(Clone)` |
| `.Some(x)`, `.None`, `.Ok(x)`, `.Err(e)`, `fail .Bad` | `Some(x)`, `Option.Some { value: x }` |
| `if x is .Some(v)`, `let .Some(v) = x else { return }` | 2-arm `match` -> `bool` |
| `x.to_u64()`, `prev.checked_add(amt)?`, `"hi $name (${u.age + 1})"` | `x as u64`, `"$u.age"`, `s1 + s2` |
| `s.len()`, `v.len()`, `m.len()`, `v.get_view(i)`, `m.get_view(k)` | `s.len`, `v.get(i)?` (clones) |
| `xs.filter { x => x.ok }`, `retry() { ... }`, `A -> B`, `fn(A) -> B` | `\|x\|`, `\|A\| -> B` |
| `try expr` -> `Result<T, E>`; `f() ?? default`; `try { .. } catch { E { .. } => .. }` | `catch { _ => false }` (`silent_catch`) |
| `loop (i: u64 = 0) { if i >= n { break }; continue(i + 1) }` | `recur(..)` |
| `provide { std.mem.Arena } { .. }` | `region { .. }` |
| `std.os.args()[0]` (first user argument, NOT argv[0] binary name) | `std.os.args()[1]` |
| `pub fn main() -> u8` (exit code) + `std.sys.Stdio.write_out(s)?` | `std.os.exit(1)` / `std.os.print` |
| `std.SecureMap<K, V>` for untrusted keys | `std.Map` on untrusted keys (unseeded) |

**`@prelude` bare names:** `Vec`, `Option`, `Result`, `Map`, `Set`, `Box`, `Eq`, `Ord`, `Hash`, `Show`, `Copy`, `Ordering`, `NotFound`. Everything else uses dotted paths (`std.num.parse_i64`, `std.json.encode`, `std.bytes.Bytes`, `std.sys.Fs`, `std.sys.Stdio`, `std.tasks.PoolTasks`).

**Minimal verified starter (`package.blood` + `main.blood`):**
```blood
// package.blood
Package { name: "hello", entry: "hello.main", toolchain: "0.0.24", caps: [.Stdio] }
```
```blood
// main.blood
namespace hello

pub fn greet(name: str) -> str { "hello, $name\n" }

pub fn main() -> u8 needs { std.sys.Stdio } {
    try { std.sys.Stdio.write_out(greet("blood"))?; 0 } catch { std.sys.IoError { .. } => 1 }
}

test "greets" { assert greet("world") == "hello, world\n" }
```
