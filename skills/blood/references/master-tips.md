# Blood Master Tips & Hacks (v0.0.26+)

Meaningful upgrades from official guides, Kit Langton posts, community ports (Alfred 27x, Rust→Blood <12h, LLM gateways), and deep dives. Pre-alpha: pin versions, use live tools.

## Live Truth Every Session

```bash
blood --version                  # compare to 0.0.26
blood update --check
blood guide traps                # or ownership / effects / perf
blood map --sig 'std.SecureMap'  # live signatures
blood show --docs std.os.Fd      # full docs
blood rewrite --to 0.0.26 --from 0.0.25 --dry-run
```

Pin in `package.blood`:
```blood
Package { name: "app", entry: "app.main", toolchain: "0.0.26", caps: [.Stdio] }
```

**0.0.26 silent break:** `{ CONST }` in patterns always binds a local. To match a constant or unit variant write `{ CONST: CONST }`.

## Effects Superpower (Compile-Time DI)

Functions declare what they touch. Tests swap implementations with zero runtime cost.

```blood
fn page_size() -> u64 needs { std.sys.Fs } fails { std.sys.IoError } {
    let text = std.sys.Fs.read_text("page_size.txt") ?? ""
    std.num.parse_u64(text.trim()) ?? 25
}

test "in-memory fs" {
    provide { std.sys.MemFs } {
        std.sys.Fs.write_text("page_size.txt", "50\n")?
        assert page_size() == 50
    }
}
```

Power combos:
- `provide { std.sys.MemFs, std.sys.Stdio.Capture, std.sys.Clock.Fixed }`
- `provide { std.tasks.Tasks.Deterministic }` for virtual-time concurrency tests
- Layers stack left-to-right; stateful ones drop LIFO

No mocks. Compiler resolves the service call.

## Ownership & Linear Hacks

No lifetime syntax. Compiler infers views.

- Prefer `get_view` / slices over `.get()` (avoids clone).
- Linear resources must be consumed exactly once:
```blood
fn with_fd(move fd: std.os.Fd) needs { std.sys.Net } {
    defer std.sys.Net.close_quiet(move fd)
    // use fd
}
```
- Small-string optimization: `str` ≤23 bytes is inline (zero heap).
- Recursive enums: wrap in `Box` + `.take()` or use index arenas. `match move` on tails can O(N²) clone.
- Compiler often suggests the fix (`.clone()`, `view_of_mut`, etc.). Trust it, then verify.

## Testing & Verification 100x

**Property tests with shrinking:**
```blood
fn page_count(rows: u64) -> u64 { rows / 25 }

test "all rows fit" (seed: u64, mut random: std.Tape) {
    let rows = random.pick(1000)
    assert page_count(rows) * 25 >= rows
}
```
Failure shrinks to minimal input and prints a `bt1_...` replay token. `blood test --replay bt1_...` re-runs exactly.

**Model checking:**
Use `pkg/verify` for exhaustive state exploration (airlock example: both doors never open).

**Other:**
- `@budget(max_heap_allocs: 0)` on wrappers for allocation limits.
- `requires` / `ensures` / `where` are runtime traps, not proofs. Prefer `.check()` → `Option` for user input.
- Incremental: only tests that can have changed re-run.

## Perf Recipes

Community wins came from:
- Buffer reuse: `bytes.clear()` / `truncate` keeps capacity.
- `std.SecureMap<K, V>` for any untrusted keys (Map/Set are unseeded → HashDoS).
- Profile: `blood profile`.
- Safe SIMD via `std.simd`.
- `@inline(always)` / `never` where measured.
- Zero-copy views wherever possible.

## Agent Loop That Works

1. Give the task + “read AGENTS.md and blood guide”.
2. Let it write.
3. `blood test` then `blood check` / `lint`.
4. Paste the full diagnostic (it includes the suggested fix).
5. Repeat. Finish with full check.

Use `blood --json check` for structured output. `blood rewrite` handles most migrations.

## Updated Red Lines (still true)

- No backward compatibility before 1.0.
- Ownership checker still accepts some unsafe programs.
- Crypto and TLS unaudited — never in production. Terminate TLS at a proxy (Caddy/nginx).
- Pin toolchain. Re-check live docs after every release.
- Use `SecureMap` for untrusted keys.

## Quick Reference Commands

```bash
blood new app
blood test --engine vm          # no Clang needed
blood check --json
blood lint --fix
blood rewrite --to 0.0.26 --dry-run
blood guide perf
blood map --sig 'std.simd.*'
```

Sources: official skill + guides, blood-lang.org changelog, Kit Langton posts, community ports (Dec 22–29 2026).
