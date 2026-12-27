# Common Compiler Errors, Runtime Traps, `v0.0.24` Breaks & Known Bugs

## 1. High-Frequency Compiler Errors & Fixes

| Diagnostic Code | Typical Cause | Exact Fix |
|---|---|---|
| `unbound_name` | Missing full path, typo, or private symbol across files | Blood has no imports: write `std.num.parse_i64`, `std.sys.Fs.read_text`. Verify exact path with `blood map --sig 'std.*name*'`. For `priv fn Type.m` from a sibling file, convert to a free `priv fn helper(...)`. |
| `syntax_error` | `/* */` comment, trailing `;`, bare `{}` closure in `if`/`while`/`for`/`match` header, or `region`/`recur` identifier | Use `//` only; drop `;`; parenthesize `(f { x => ... })` in headers; write `r#region` / `r#recur`; zero-arg closure is `retry() { ... }`. |
| `untyped_literal` | Bare integer `0` or empty `[]` with no type from slot/use | Annotate `let n: u64 = 0`, `let v: Vec<str> = []`, or suffix `0u64`. |
| `convention_mismatch` | Forgot `mut` or `move` at call site (or wrote it on read param) | Repeat `mut x` / `move x` at the call (`f(mut x)`). Dot-call receiver `mut` is automatic. |
| `moved_read_param` | Trying to store, return, or `move` a borrowed param | Change param to `move x: T`, or `.clone()` it explicitly. |
| `use_after_move` / `live_view` | Used value after `move`, or mutated container while a `view` borrow is still live | Finish reading the view before mutating, bind `.clone()`, or use `std.mem.take`/`replace`. |
| `view_escapes` / `region_escape_return` | Returned a slice/`view` of a local or `Arena` block | Return an owned value (`.to_owned()`, `.to_vec()`, `.clone()`), or keep the scan inside the block. |
| `linear_not_consumed` / `linear_copy` | Forgot to release a `linear` handle (`Fd`, `Shared`, `Channel`, `Sink`, `TempDir`, `Task`) or tried to copy it | Consume exactly once via `close`/`release` (or `defer close(move h)`). |
| `unhandled_failure` / `undeclared_failure` | Called `?` or `fail` without listing error type in `fails { ... }` or catching it | Add error type to `fails { ... }` (placed **after** `-> Ret`), or handle with `try { ... } catch { ... }` / `??`. |
| `unsupported_pattern` | Used struct pattern `MyEnum { .. }` on an enum error in `catch` | Name a variant (`MyEnum.Bad { .. } => ...`), bind directly (`e => ...`), or use `_ => ?`. |
| `non_exhaustive_match` | `match` or `catch` misses a variant or partial field match (e.g. `BadRow { line: 2, .. }` without fallback for other lines) | Cover remaining variants/cases, or convert with `try expr` -> `Result` + `is .Err(...)`. |
| `service_wiring` / `missing_provider` | Called a service without `needs { S }` or `provide { L }` | Declare `needs { S }` on helpers; `provide { L }` in `main`/`test` (and include any service `L` itself needs). |
| `worker_violation` | Moved a non-`Copy` or `linear` outer local (e.g. `Sink`, `Shared`) into `fork { ... }` | Borrow `Shareable` handles (`Channel`) across `scope`, call `ch.sink()` or `shared.share()` **inside** `fork { ... }`. |
| `unsupported construct: layer_step` | Generic `defer` call inside a `layer` (e.g. `defer std.sync.Shared.release_mutex(move x)`) | Wrap the cleanup in a non-generic `priv fn release_x(move x: ConcreteType)` and `defer release_x(move x)`. |
| `derive_attr` | Wrote `@derive(Clone)` or `impl std.Clone` | Remove `Clone` — `.clone()` is built-in. |
| `second_class_closure` | Tried to store/return a capturing closure (`A -> B`) | Use non-capturing `fn(A) -> B` if storing, or pass capturing closures directly to a call taking `A -> B`. |
| `lint[silent_catch]` | `catch { _ => false }` or `_ => ()` drops errors | Name expected error variants, propagate with `_ => ?`, or use `try expr` -> `Result`. |
| `lint[unwired_export]` | `pub fn` in a binary package only called by tests | Change helper to `priv fn` (sibling `*_tests.blood` can still call free `priv fn`). |
| `lint[unmarked_copy]` | All-`Copy` struct missing `@derive(Copy)` | Add `@derive(Copy)` (or `linear struct` if intentionally move-only). |
| `[lower] callee_facts` | Cascade from an earlier refused callee | Ignore it and fix the first root error reported above it. |

## 2. Runtime Traps vs Uncaught Failures

- **Uncaught `fail` in `main`:** prints `blood failure: ...` + trace to stderr, exits **`1`**.
- **Runtime trap:** prints `blood trap: <code>` to stderr, **skips all `defer` blocks**, exits **`101`**:
  - `integer_overflow` (`+`, `-`, `*`, unary `-` are checked even in `--release`; use `.checked_add()?` or `.wrapping_add()`)
  - `division_by_zero`, `shift_out_of_bounds`
  - `bounds_check` (`v[i]` past end — use `v.get_view(i)` or `v.get(i)?`)
  - `utf8_boundary` (`s[a..b]` splits multi-byte char — use `.is_char_boundary(i)` / `.chars()`)
  - `requires_violation` / `ensures_violation` / `assertion_failed`
  - `heap_budget_exceeded` / `step_budget_exceeded` (`@budget(...)` — put on test wrappers, not hot leaves)

## 3. `v0.0.24` Breaking Changes (from `UPGRADE.md`)

- **Stricter ownership:** taking an owning/linear part from a borrowed value requires `.clone()`; writing through a returned read-only slice is refused (use `.view_of_mut()`).
- **Derives & `Tasks`:** raw `std.tasks.Tasks` lifecycle ops restricted to `std`/compiler or local `ffi` with `std.Unsafe`.
- **`--frozen`:** now means `--locked` + `--offline` with caching enabled; use `--read-only-store` for a read-only store.
- **`blood lint --json`:** replaced `diagnostics` with `{ schema_version: 1, findings }`; unknown keys in `blood-lint.json` exit `2`.
- **Reserved type names:** `Self`, `r#Self`, and primitive names rejected on `struct`/`enum`/`trait`/`service`/`type`.
- **API removals:** `http.Pool` and `http.FetchRequest` removed (use `http.Client.Host` / `http.Client.Reactor` / `http.ClientRequest`).
- **Apple floor (since `v0.0.23`):** iOS/tvOS/Catalyst minimum is `17.4` (and `v0.0.23+` removes private `___ulock_wait`/`___ulock_wake` symbols).

## 4. Active Upstream P1 Compiler Bugs to Work Around (Dec 2026)

- **`#3777` Concurrent store conflict:** running `blood check`/`test` and `blood lint` simultaneously against the same store cancels one with `"source was superseded by a newer owner"`. **Workaround:** run `check`, `lint`, `test`, `build` sequentially, or pass separate `--db` paths.
- **`#1610` Named `view str` -> owned return:** a named `view str` local passed into an owned-return function can fail with `view_escapes`. **Workaround:** call `.to_owned()` or pass the slice expression directly.
- **`#1428` `match move x` with nested arm:** `match move x` can keep a borrow when another arm has a nested pattern. **Workaround:** simplify arms or extract the inner field before moving.
- **`#3750` Callback result captured in closure inside `loop`:** can fail with `UseUninit`. **Workaround:** hoist the binding outside the loop or avoid capturing inside a loop closure.
- **`str.clear()` in pure tests:** `str.clear()` calls a non-deterministic runtime op and demotes pure tests to uncacheable `HostEffectful`. **Workaround:** use a fresh `let s = ""` or reuse `std.bytes.Bytes` (`b.clear()` is pure).
