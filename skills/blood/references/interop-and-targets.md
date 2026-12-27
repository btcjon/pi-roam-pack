# C/Objective-C Interop, Build Targets & Distribution

Verified against `blood 0.0.24` on Linux x86-64, `wasm32-unknown-unknown`, macOS arm64, `ios-sim-arm64`, and `ios-arm64`.

## 1. C FFI: Calling C (`extern service`)

Every package using `extern service`, `@export`, `@c_fn`, or `std.os.Libc` must declare `ffi: Ffi { symbols: [...] }` in `package.blood` (exact symbol names or trailing `*`; `"@indirect"` is never matched by `*`).

```blood
// package.blood
Package {
    name: "stats"
    entry: "stats.main"
    ffi: Ffi {
        symbols: ["stats_*"]
        common: Link { c_sources: ["stats.c"], include_dirs: ["include"] }
        macos: Link { frameworks: ["Foundation"], libs: ["z"] }
        linux: Link { libs: ["z"], ld_flags: ["-pthread"] }
    }
}
```
```blood
extern service Stats {
    fn mean(xs: [f64]) -> f64 = "stats_mean"                          // slice -> (const double*, size_t)
    fn raw_fill(@ptr mut buf: [u8], len: u64) -> i32 = "stats_fill"    // @ptr -> uint8_t* (flat C pointer)
    fn open_fd(p: std.ffi.CStr) -> i32 = "stats_open" fails { std.os.Errno }
}
```
- **ABI lowering rules:**
  - `x: [T]` / `mut x: [T]` -> `(const T*, size_t)` / `(T*, size_t)`. Add `@ptr` for a bare `T*` (`@ptr x: Option<[T]>` passes `NULL` on `.None`).
  - `@repr(C)` flat structs/enums: `s: S` -> `const S*`, `mut s: S` -> `S*`, `move s: S` -> `S` by value. `@repr(transparent)` passes by value unless `mut`.
  - **Lifetime trap:** Blood frees buffers after last Blood-side use even if C retained the pointer! Keep alive with `defer keep(v)` (`priv fn keep<T>(_v: T) {}`).
  - Raw pointers (`std.ffi.Ptr<T>`, `MutPtr<T>`): `from_raw`/`read`/`write`/arithmetic require `provide { std.Unsafe }` (only allowed in `std`, compiler, or local packages declaring `ffi` — fetched deps can never use `std.Unsafe`, even with `allow_ffi: true`).

## 2. Exporting Blood to C (`@export`, `cdylib`, `staticlib`)

See verified `templates/lib-c-abi/`.
```blood
@repr(C) @derive(Copy, Eq, Show)
pub struct Summary { pub count: u64, pub sum: i64 }

@export("stats_lib_summarize")
pub fn c_summarize(xs: [i64]) -> Summary { ... }
```
Build shared library + auto-generated C11 header (with `_Static_assert` layout checks and trap API):
```sh
blood build stats_lib --emit cdylib --emit-header out/stats_lib.h -o out/libstats_lib.so
```
- Generated header declares `blood_thread_enter()`, `blood_thread_leave()`, `blood_last_trap_code()` (0 = ok), and `blood_last_trap_msg()`.
- On a trap inside an exported call, native `cdylib`/`staticlib` entries return a zero sentinel and record the trap on the current thread (except `@c_fn(..., signal_safe: true)` which lowers to `@llvm.trap()`).
- To link two or more Blood staticlibs in one C/Swift/Obj-C host binary, pass distinct `--rt-prefix NAME` per staticlib.

## 3. Objective-C Interop (macOS & iOS)

Blood has **two** first-party Objective-C paths (both verified on `v0.0.24`):

### Path A: `pkg/objc` (recommended when using blocks, `NSException` guards, or weak refs)
Add `Dep { name: "objc", source: .Blood, allow_ffi: true }` for `objc.Retained<T>`, `objc.Id<T>`, `@objc_block("once"|"repeatable")`, `objc.Weak<T>`, `objc.TryRuntime`, and `dispatch_async_main_f`. List Obj-C classes/selectors and `"_Block_copy"` in `ffi.symbols`.

### Path B: Direct `@objc` + `objc_allocateClassPair` (zero external deps, proven on macOS AppKit & iOS UIKit + AVFoundation)
See verified `templates/macos-appkit/` and `templates/ios-uikit/`:
1. Wrap opaque Obj-C handles in `@derive(Copy) @repr(transparent) pub struct Obj { priv raw: u64 }` (and `Sel`). Note: `NULL`/`nil` return into non-`Option` handle traps `assertion_failed` — use `u64` or `Option<Obj>` for nullable returns (`URLWithString:`, `error`).
2. Declare selectors with `@objc("selector:withArg:")` inside `priv extern service Kit { ... }`, and list every class/selector/C symbol in `package.blood` `ffi.symbols`.
3. Register runtime subclasses (`NSObject`, `UIResponder`) via `objc_allocateClassPair` + `class_addMethod` using `@c_fn("sym")` + `@c_symbol("sym") fn cb() -> std.ffi.CFn<fn(...) -> ()>` and store compact `@repr(C)` heap state via `objc_setAssociatedObject`.
4. **iOS entry point:** export `@export("app_main") pub fn app_main(argc: i32, argv: u64) -> i32`, build `--emit staticlib --target ios-sim-arm64` (or `ios-arm64`), and link with `xcrun --sdk iphoneos clang -Wl,-e,_app_main -Wl,-dead_strip -framework UIKit -framework Foundation -lobjc`.

### Apple App Store Private-Symbol Audit (Critical)
- **Pin `v0.0.23+` (tested `v0.0.24`).** Blood `v0.0.22` emitted private Apple symbols `___ulock_wait` / `___ulock_wake` (App Store rejection under Guideline 2.5.1). `v0.0.24` uses public iOS 17.4+ `_os_sync_wait_on_address` / `_os_sync_wake_by_address_all`.
- Always audit linked iOS binaries before TestFlight/App Store submission:
  ```sh
  otool -L MyApp | grep -i PrivateFrameworks        # must be empty
  nm -u MyApp | grep -E 'ulock_wait|ulock_wake'     # must be empty
  ```
  (Verified in `templates/ios-uikit/build-ios.sh` — 0 PrivateFrameworks, 0 private ulock symbols, ~72 KB binary.)

## 4. Build Targets Matrix (`blood build --target <TRIPLE>`)

| Short name | Canonical Triple | `--emit` Outputs | Notes / Status |
|---|---|---|---|
| `macos-arm64` | `aarch64-apple-darwin` | `exe`, `cdylib`, `staticlib`, `dylib`, `ir` | CI tested, macOS 15.0+ floor |
| `macos-x64` | `x86_64-apple-darwin` | `exe`, `cdylib`, `dylib`, `ir` | Cross-compile only (no `staticlib`, no CI) |
| `linux-x64` | `x86_64-unknown-linux-gnu` | `exe`, `cdylib`, `staticlib`, `dylib`, `ir` | CI tested (glibc 2.27+) |
| `linux-arm64` | `aarch64-unknown-linux-gnu` | `exe`, `cdylib`, `staticlib`, `dylib`, `ir` | Release CI |
| *(triple)* | `x86_64-unknown-linux-musl` / `aarch64-...-musl` | `exe`, `staticlib`, `ir` | Needs `musl-dev` or `BLOOD_MUSL_SYSROOT` |
| `windows-x64` | `x86_64-pc-windows-msvc` | `exe`, `cdylib`, `dylib`, `ir` | Experimental (`windows-arm64` cross-only) |
| `wasm32-unknown` | `wasm32-unknown-unknown` | `exe`, `cdylib`, `ir` | Needs `wasm-ld`; 1 thread; SIMD128 on |
| `wasm32-wasi` | `wasm32-wasip1` | `exe`, `cdylib`, `ir` | `Stdio` only; needs `wasm-ld` |
| `ios-arm64` / `ios-sim-arm64` | `arm64-apple-ios17.4[-simulator]` | `staticlib`, `ir` | Cross-compile on macOS (`BLOOD_IOS_SDK` / `BLOOD_IOS_SIMULATOR_SDK`) |
| `maccatalyst-arm64` / `tvos-*` / `visionos-*` / `watchos-*` | Apple 17.4+ / visionOS 1.1+ / watchOS 26.0+ | `staticlib`, `ir` | Cross-compile on macOS with Xcode SDK |
| `android-arm64` | `aarch64-unknown-linux-android28` | `exe`, `cdylib`, `dylib`, `ir` | Android NDK API 28+ (`ANDROID_NDK_HOME`; no `staticlib`) |

## 5. Release Builds & Distribution

- **Portable CPUs:** Default is `x86-64-v3` (AVX2) / `apple-m1`. For older CPUs set `BLOOD_CPU=generic`.
- **Optimization:** `blood build --release --opt 3 --lto thin` (Linux `--lto thin` needs `ld.lld`). PGO: `--pgo generate` -> run workload -> `--pgo use=merged.profdata`.
- **Windows metadata:** Optional `windows: Windows { icon, product, description, company, copyright }` in `package.blood` embeds `.ico` and `VERSIONINFO` with no `rc.exe`.
- **Library publishing:** No registry — push a `blood new mylib --lib` repo to Git and tag `v0.1.0`; consumers add `github:owner/mylib@v0.1.0`. Keep `main` examples in a separate workspace member so consumers don't have to grant host capabilities to the library.
