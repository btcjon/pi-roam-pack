---
name: blood
description: "Build, test, lint, debug, and ship software in the Blood programming language (blood-lang.org, github.com/anomalyco/blood). Use whenever a task creates, edits, compiles, tests, or debugs `.blood` files, `package.blood`, `workspace.blood`, `@derive`, Blood C/Objective-C/Wasm FFI, Blood CLI/HTTP/UI apps, or evaluates whether Blood fits a project."
---

# Blood Master Skill

> **Tested against:** `blood 0.0.26` (latest as of Dec 29 2026) on Linux x86-64, WebAssembly (`wasm32-unknown-unknown`), macOS arm64, and iOS (`ios-sim-arm64`, `ios-arm64`).
> **Pre-alpha warning:** No backward compatibility before `1.0`. The ownership checker still has known gaps. **All Blood cryptography and TLS (`std.crypto`, BLAKE3 in `std.hash`, `pkg/tls`, `pkg/tls/io`, `pkg/http/tls`, `pkg/jwt`, `pkg/bls`, `pkg/kzg`, `pkg/merkle`, `pkg/secp256k1`) are unaudited — NEVER use them in production.**
> **Credit:** Builds on Anomaly's official MIT-licensed `skills/blood/` and built-in `blood guide` (`github.com/anomalyco/blood`, `https://blood-lang.org/llms.txt`).
> **Keep current:** Official skill at https://github.com/anomalyco/blood/blob/dev/skills/blood/SKILL.md. Prefer live `blood guide` / `blood map` / installed `share/skill/` over this snapshot. Re-check after every `blood update`.

## 1. Check Version Drift & Live Docs First

Coding agents have no training knowledge of Blood, and Blood breaks APIs across `0.0.x` releases. Before trusting cached syntax:

1. **Check installed version:** `blood --version` (compare against `0.0.26`).
2. **Check if a newer release exists:** `blood update --check` (exits `0` current, `1` update available) or check `https://github.com/anomalyco/blood/releases/latest`.
3. **If newer:** read `<toolchain>/share/migrations/UPGRADE.md`, `api-diff.txt`, and `<toolchain>/share/skill/SKILL.md` (or `https://blood-lang.org/llms.txt`), then run `blood rewrite --to <ver> --from <old> --dry-run`.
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
| Compiler error codes & fixes, runtime traps, version breaks, upstream P1 compiler bugs | `references/errors-and-traps.md` |
| **Advanced mastery (effects superpower, ownership hacks, testing 100x, perf recipes, agent loop)** | `references/master-tips.md` |
| Verified runnable templates | `templates/` |
| Recompile all templates against any Blood binary | `scripts/verify-templates.sh` |

## 3. Workflow & Fast Loop

- **Create:** `blood new app` (`--lib`, `--workspace`).
- **Inner loop:** edit -> `blood test` (incremental; checks selected tests and reachable code; `--engine vm` runs without Clang).
- **Finish gate (once at end, sequentially):** `blood check` -> `blood lint` -> `blood test` -> `blood build`.
- **Isolated store & checkout rules:** pass `--db /path/to/store.db` (or `$BLOOD_DB`) on store-opening verbs. Do **not** pass `--db` to non-store verbs. Run from inside a package or workspace directory. Never commit `.blood/`.
- **Upgrades:** `blood pkg update` then `blood rewrite --to 0.0.26 --from 0.0.25` (preview, then `--apply`).

## 4. Essential Syntax Cheat Card (`v0.0.26`)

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
| `{ CONST: CONST }` to match constant/unit variant | `{ CONST }` (now always binds local in 0.0.26) |

**`@prelude` bare names:** `Vec`, `Option`, `Result`, `Map`, `Set`, `Box`, `Eq`, `Ord`, `Hash`, `Show`, `Copy`, `Ordering`, `NotFound`. Everything else uses dotted paths.

## 5. Advanced Mastery (100x)

See `references/master-tips.md` for the full deep dive. Core upgrades:

- **Effects superpower:** `needs` + `provide` for compile-time DI. Perfect test isolation with `MemFs`, `Stdio.Capture`, `Tasks.Deterministic`. Zero runtime cost.
- **Ownership hacks:** Prefer views (`get_view`) over clones. Linear types force cleanup. Small-string optimization. Avoid deep clones on recursive enums.
- **Testing 100x:** Property tests with shrinking + `bt1_` replay tokens. Model checking via `pkg/verify`. Incremental so only affected tests re-run.
- **Perf recipes:** Buffer reuse, `SecureMap`, profile, LTO/PGO, safe SIMD.
- **Agent loop:** AGENTS.md + skill + paste JSON errors. `blood --json check`. `blood rewrite` for migrations.
- **Silent 0.0.26 break:** `{ CONST }` always binds local; use `{ CONST: CONST }` to match.

**Minimal verified starter (`package.blood` + `main.blood`):**
```blood
// package.blood
Package { name: "hello", entry: "hello.main", toolchain: "0.0.26", caps: [.Stdio] }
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
