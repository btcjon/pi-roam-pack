# Effects, Errors, Concurrency & Testing

Verified against `blood 0.0.24` (see runnable `templates/concurrency/` and `templates/cli-csv/`).

## 1. Effects (`service`, `layer`, `needs`, `provide`)

Functions declare every capability they use in `needs { ... }` (after `-> Ret`). Roots (`main`, `test`) wire concrete implementations with `provide { ... } { ... }`.

```blood
pub service Store {
    fn get(key: str) -> u64 fails { std.NotFound }
    fn put(key: str, val: u64)
}

priv fn release_store(move s: std.sync.Shared<std.sync.Mutex<Map<str, u64>>>) {
    std.sync.Shared.release_mutex(move s)
}

pub layer Store.Memory: Store {
    let data: std.sync.Shared<std.sync.Mutex<Map<str, u64>>> =
        std.sync.Shared.new_mutex<Map<str, u64>>(Map.new())
    defer release_store(move data)   // layer defer must be a direct non-generic call!

    fn get(key: str) -> u64 fails { std.NotFound } {
        let hit = std.sync.Shared.with_mutex(data) { m => m.lookup(key) }
        hit ?? fail std.NotFound {}
    }
    fn put(key: str, val: u64) {
        std.sync.Shared.with_mutex(data) { mut m => m.insert(key.clone(), val) }
    }
}
```

- **Key rules:**
  - `needs` accepts services/bundles only — never a `layer`, value, or plain function (`effect_kind_mismatch`).
  - `provide { std.sys.Host }` lazily wires standard OS services (`Fs`, `Net`, `Env`, `Stdio`, `Clock`, `Random`, `Process`, `Signals`, `PoolTasks`) at roots (`main` / `test`). **`std.os.Libc` is NOT in `Host`** (requires `ffi: Ffi {}`).
  - `main` can omit services it `provide`s itself from its `needs`. Non-`main` helpers are not capability roots: they must declare matching `needs { ... }`.
  - Layers cannot capture `mut` borrows (`layer_captures_borrow`). A `defer` inside a `layer` must be a single direct **non-generic** function call (wrap generic `Shared.release_mutex` in a tiny `priv fn`).

## 2. Typed Failures, `?`, `??`, `try`/`catch` & `defer`

- **Declaring & raising:** `fn parse(s: str) -> u64 fails { std.Malformed, std.Overflow }`. Raise with `fail MyError.Bad { line: 3 }` or inferred `fail .Bad { line: 3 }`.
- **Propagation & defaults:**
  - `expr?` propagates a failure (or `.Err(e)` when returning `Result<T, E>`, or `.None` when returning `Option<T>`).
  - `expr ?? fallback` replaces failure or `.None` with `fallback` (right-associative).
  - `try expr` (single failure type) converts a failing call into `Result<T, E>` — ideal for test assertions: `assert (try parse("x")) is .Err(.Malformed { .. })`.
- **Handling with `try { ... } catch { ... }`:**
  - Every failure type reachable in the `try` block must be covered (or forwarded with `_ => ?`).
  - **Enum vs struct error patterns:** struct errors match `std.sys.IoError { path, .. } => ...`; **enum errors must name a variant** (`CsvError.BadRow { line, .. } => ...`) or bind directly (`e => ...`) — `EnumError { .. }` is rejected with `unsupported_pattern`.
  - `blood lint` flags `_ => false` or `_ => ()` as `silent_catch` — name expected variants explicitly or convert with `try expr`.
- **`defer` / `errdefer`:**
  - `defer action` runs in LIFO order on normal exit, `return`, `?`, `fail`, `break`, `continue`. **Runtime traps skip `defer`.**
  - `errdefer action` runs only on failure and cannot fail.
  - Never `?` or `return` out of a `defer` body (`jump_out_of_defer`).

## 3. Structured Concurrency & Synchronization

Task code declares `needs { std.tasks.Tasks }`.
- **Runtime providers:** `provide { std.tasks.PoolTasks }` (OS thread pool, width controlled by `BLOOD_THREADS`; inline on `wasm32`) or `provide { std.tasks.Tasks.Deterministic }` (cooperative fibers with virtual time on `blood test --engine vm`; `std.tasks.SimClock` advances `std.sys.Clock` with `sleep`).
- **Structured blocks (all join children before exiting):**
  - `scope { let t = fork { work() }; ...; std.tasks.Task.join_ok(move t) }` (or `scope(max_concurrency = 4) { ... }`).
  - `all { a(), b() }` — runs concurrently; failure cancels & joins siblings.
  - `race { a(), b() }` — first result wins, cancels & joins others. `race_ok` waits for first success.
  - `with_timeout(std.time.millis(500)) { ... }` — fails `std.tasks.Timeout` on expiry.
  - `std.tasks.scope_token()` -> `CancelToken` (`is_cancelled()`, `cancel()`, `wait()`).
- **Parallel data processing:**
  - `std.tasks.par_map(xs) { x => compute(x) }` (order-preserving `Vec<U>`).
  - `std.tasks.par_for(xs) { x => ... }`, `par_map_dynamic(xs, chunk, f)`, `par_for_chunks_mut(mut xs, chunk) { idx, mut slice => ... }`.
- **Sync primitives (`std.sync.*`):**
  - `Atomic<T>`: inline `load`/`store`/`fetch_add`/`compare_exchange` with `std.sync.Ordering.{Relaxed,Acquire,Release,AcqRel,SeqCst}`.
  - `Mutex<T>`: inline linear lock (`Mutex.new(move v)`, `m.with { mut v => ... }`, `Mutex.into_inner(move m)`).
  - `Shared<T>`: linear atomic-RC (`Shared.new_mutex(v)`, `Shared.with_mutex(s) { mut v => ... }`, `Shared.release_mutex(move s)`). Call `s.share()` **inside** `fork { ... }` — do not move non-`Copy`/linear outer locals directly into `fork` (`worker_violation`).
  - `Channel<T>` & `Sink<T>`: linear MPMC FIFO (`Channel.new<T>(cap)` where `0` = unbounded). Inside `fork { ... }`, call `let s = ch.sink()`, send with `let _ = s.send(v)` (returns `Result<(), SendError<T>>`, does **not** use `fails`!), then `Sink.release(move s)` (releasing the last sink closes the channel). Consumer loops on `try ch.recv()` until `.Err(_)`, then `Channel.release(move ch)`.

## 4. Testing & Verification

Put tests in sibling `*_tests.blood` files (excluded automatically from production builds) or inline `test "name" { ... }`. Tests infer `fails` and may use `?` and `provide`.

- **Deterministic fake host layers (zero disk/network I/O):**
  - `provide { std.sys.MemFs } { std.sys.write_text("/a.txt", "hi")?; ... }`
  - `provide { std.sys.Stdio.Capture } { run()?; assert std.sys.Stdio.Capture.stdout_text()? == "..." }`
  - `provide { std.sys.Env.Test } { std.sys.Env.Test.set("K", "V"); ... }`
  - `provide { std.sys.Clock.Fixed }` or `Clock.Test` + `Clock.TestControl`, `Random.Fixed`, `Fs.Empty`.
  - Real temp directory when needed: `let dir = std.r#test.TempDir.with_prefix("app-")?; defer { std.r#test.TempDir.close(move dir) ?? () }`.
- **Property-based testing with shrinking (VM engine):**
  ```blood
  test "roundtrip" (seed: u64, mut t: std.Tape) {
      let n = t.pick(1000)
      assert decode(encode(n)) == n
  }
  ```
  Run with `blood test --seeds 0:64` or `blood test --fuzz 10s`; replay failures with `blood test --replay bt1_...`.
- **Finite-state model checking (`pkg/verify`):** add `test_deps: [Dep { name: "verify", source: .Blood }]` for `verify.property`, `verify.compare`, and `Model<S, A>` exhaustive `explore` / `liveness` / `linearizable` checks.
- **Note:** `blood test` exits `2` if zero tests match `-k`. Keep assertions visible (or name cross-file check helpers `assert_*`/`check_*`/`verify_*`) to avoid `assertless_test`.
