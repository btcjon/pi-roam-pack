# Recipes, Real Projects, Security Limits & When NOT to Use Blood

## 1. Proven Architecture Recipes (All Compiled & Tested on `v0.0.24`)

| App Shape | Template | Core Pattern |
|---|---|---|
| **CLI tool** | `templates/cli-csv/` | `@derive(cli.Command)` for flags/positionals/help, `std.sys.Fs`/`Stdio`, `main() -> u8`, `MemFs` + `Stdio.Capture` tests, zero external deps. |
| **Localhost HTTP JSON API** | `templates/http-json/` | `pkg/http` + `@derive(std.Json)` + `@derive(http.Api)` service -> auto-generated router & typed client. `http.serve`/`http.listen` bind `127.0.0.1` only; `http.Call.Loopback` tests without sockets; `http.serve_on_signals` for graceful shutdown. |
| **Shared Library / C & Wasm ABI** | `templates/lib-c-abi/` | `caps: []` + `@repr(C)` + `@export("sym")` + `--emit cdylib --emit-header` (native `.so`/`.dylib` + 3.5 KB `wasm32` module). |
| **Concurrent Service / Worker** | `templates/concurrency/` | Custom `service`/`layer` with `Shared<Mutex<T>>`, `scope`/`fork`/`race`/`par_map`, bounded `Channel<T>` + `Sink<T>`, tested on VM fibers (`Tasks.Deterministic`) and native `PoolTasks`. |
| **Terminal UI (TUI)** | `templates/tui-app/` | `pkg/tui` (zero GPU/C sources) with `tui.View<Msg>`, `tui.run`, and headless `tui.TestApp` tests. |
| **Cross-platform GPU Desktop UI** | *(see `blood guide ui`)* | `pkg/ui` (`ui.app.run`, `ui.View<Msg>`, `ui.kit`). Needs Xcode CLT 16.3+ on macOS; Clang 19 + Vulkan + `wgpu-native` v29 + Wayland/XCB/FreeType/HarfBuzz/Fontconfig dev libs on Linux (headless tests work without renderer); Win32/D3D12 experimental on Windows. *Not tested live on this headless Linux host.* |
| **macOS Native AppKit App** | `templates/macos-appkit/` | Direct Blood `@objc` + `objc_allocateClassPair` + `@c_fn` callbacks (`0` lines of Swift/Obj-C/C). Verified offscreen/muted (`mac_app ok: clicks=2`). Also proven with `AVFoundation`/`AVPlayerLayer` in Owner's `ak47-blood-spike`. |
| **iPhone Native UIKit App** | `templates/ios-uikit/` | Direct Blood `@objc` + `@export("app_main")` -> `ios-sim-arm64` & `ios-arm64` staticlibs linked via `xcrun clang`, `Info.plist` scene manifest, automated `otool -L` / `nm -u` private-symbol audit. Verified on iPhone Simulator with `AVPlayer` in `ak47-blood-spike` (physical device & App Store review untested). |

**Hybrid Apple recommendation:** For rich multi-screen macOS/iOS apps, raw `@objc` boilerplate grows fast; consider putting shared business logic (`caps: []` parsers, state machines) in a Blood `staticlib` and writing the UI shell in SwiftUI.

## 2. Notable Real-World Blood Projects (Study Before Rebuilding)

- **First-party CLI & backend apps in `anomalyco/blood`:**
  - `apps/bgrep`, `apps/bfd`, `apps/bjq`, `apps/bcsv`, `apps/bdiff`, `apps/bsqlite`, `apps/btoml` — idiomatic high-speed CLI tools.
  - `bench/everyday/todobackend/` — Todo-Backend REST API + HTMX UI on `http.App` + `bsqlite`.
  - `bench/everyday/etl/` — paginated HTTP + streaming RFC 4180 CSV + SQLite.
  - `bench/everyday/webhook-hub/` — SQLite queue + HMAC webhook ingress.
  - `examples/easyracer/` (15 structured-concurrency scenarios), `examples/llm-gateway/` (streaming HTTP proxy).
- **Independent community projects (Dec 2026, pre-alpha — inspect before using):**
  - `Illyism/bloodtorrent` — macOS Metal + CLI/TUI/MCP BitTorrent streamer (~1.7 MB engine, MIT).
  - `tuancookiez-hub/bone-native` — pure-Blood iOS/Android UIKit/JNI wrapper (`v0.1.0`, 0 App Store releases, no macOS).
  - `erkamyaman/blood-native` — Blood + Expo/React Native Fabric mobile bridge.
  - Note: `danielwh2/native-kit` redirected to `danielwh2/dormer` which is **Rust**, not Blood.

## 3. Security Limits (Mandatory Guardrails)

1. **Unaudited Crypto & TLS — NEVER use in production:** `std.crypto`, BLAKE3 in `std.hash`, `pkg/tls`, `pkg/tls/io`, `pkg/http/tls`, `pkg/jwt`, `pkg/bls`, `pkg/kzg`, `pkg/merkle`, `pkg/secp256k1` (and WebSocket handshakes in `pkg/http` which use `std.crypto`).
   - **Safe production pattern:** bind Blood HTTP servers to `127.0.0.1` (`http.serve`) and terminate TLS in front with **Caddy, nginx, HAProxy, or Cloudflare**, or link an audited C library via FFI.
   - Constant-time CI checks do **not** cover `arm64`, `--dev` builds (never load real secrets in `--dev`), or Argon2.
2. **Pre-alpha ownership checker:** Known soundness gaps mean safe-looking Blood code can still hit memory bugs or compiler lowering bugs; do not treat Blood as audited memory isolation against untrusted inputs in high-stakes security boundaries.
3. **HashDoS on default collections:** `std.Map`, `std.Set`, and `std.OrderedMap` use an unseeded deterministic hash. Always use `std.SecureMap<K, V>` (keyed SipHash-1-3) for attacker-controlled keys (HTTP headers, JSON keys, query params).
4. **Traps crash the whole server process:** Any runtime trap (`bounds_check`, `integer_overflow`, `utf8_boundary`) exits the server with code `101`, skips `defer`, and drops all active connections. Never index untrusted slices with `v[i]` or raw `+` in request handlers — use `.get_view(i)`, `.checked_add()`, and `try`/`catch`.
5. **FFI is not a sandbox:** `allow_ffi: true` grants native code full process privileges. Never trust a `.blood/` cache folder from an untrusted repo.

## 4. What Is Missing Today (`v0.0.24`)

- No `blood fmt` auto-formatter, no REPL (issue `#5098`), no central package registry.
- `blood lsp` lacks completion, find-references, and live lint diagnostics (issue `#932`).
- No `dyn` trait objects, associated types, generic trait methods, or arithmetic operator overloading.
- No guaranteed tail-call optimization (use `loop` + `continue(...)`).
- No built-in video/media player widget in `pkg/ui` (use direct `@objc` + `AVFoundation` or SwiftUI on Apple).
- Windows support and `blood toolchain` downloads on Windows are experimental.

## 5. When NOT to Use Blood

**Do NOT pick Blood when:**
- You need **production TLS, auth, payments, or cryptography** without a battle-tested reverse proxy / audited native crypto library.
- You need **API stability or long-term maintenance** without frequent `0.0.x` compiler upgrades and migrations.
- You are shipping a **production iOS/iPadOS/macOS consumer app** on a deadline (use Swift + SwiftUI + AVKit; optionally keep only a tiny `caps: []` Blood `staticlib` if experimenting).
- You rely heavily on **third-party SDK ecosystems** (AWS/Stripe/Firebase/ORM/ML SDKs) that don't exist in Blood.
- You need **rock-solid Windows tooling, mature IDE refactoring/autocompletion, or audited memory safety**.

**Blood IS a great fit for:** fast local CLI tools, high-throughput parsers/converters, localhost/internal services behind a TLS reverse proxy, pure `caps: []` portable C/Wasm libraries, deterministic simulation/model-checked engines (`Tasks.Deterministic` + `pkg/verify`), and bold systems/native experiments where tiny binaries and fast incremental checks matter.
