# Syntax, Type System, Ownership, Modules & Capabilities

Verified against `blood 0.0.24`. Query live exact details with `blood guide language`, `blood guide ownership`, and `blood guide packages`.

## 1. Files, Namespaces & Visibility

- **No imports.** Every `.blood` file declares `namespace a.b` (no semicolon) at the top. Items in other namespaces are referenced by full dotted path (`std.num.parse_i64`, `http.serve`). Only `@prelude` items resolve bare (`Vec`, `Option`, `Result`, `Map`, `Set`, `Box`, `Eq`, `Ord`, `Hash`, `Show`, `Copy`, `Ordering`, `NotFound`).
- **Visibility:**
  - `pub` exports an item or struct field.
  - `priv` hides an item to its file and (by bare name for free functions/types) sibling files in the **same package and namespace**.
  - **Trap:** `priv fn Type.method(...)` is visible **only in its own file**, not sibling files in the same namespace. Use a free `priv fn helper(...)` for package-private helpers shared with sibling `*_tests.blood`.
  - In binary packages, `blood lint` flags `pub fn` (and bare `fn`) reached only by tests as `unwired_export`. Mark test-only helpers `priv fn`.
- **Comments:** `//` and `///` doc comments only. `/* ... */` is a syntax error.
- **No trailing semicolons** (one statement per line). Empty block is `{}`.

## 2. Types, Structs, Enums, Refinements & Contracts

- **Primitives:** `u8`, `u16`, `u32`, `u64`, `i8`, `i16`, `i32`, `i64`, `f32`, `f64`, `bool`, `str`, `()`.
  - No `as` casts: use `.to_u64()`, `.to_i64()`, `.to_f64()`, `.to_u8()`, etc. Integer conversions wrap without trapping; clamp first (`std.num.clamp(n, 0, 255).to_u8()`).
  - Integer `+`, `-`, `*`, unary `-`, and shifts are **checked in both dev and release builds** (trap `integer_overflow` / `shift_out_of_bounds`). Use `.checked_add(b)?` (fails `std.Overflow`), `.wrapping_add(b)`, or function-level `@overflow(wrap)`.
- **Strings (`str`) & Bytes (`std.bytes.Bytes`, `[u8]`):**
  - 24-byte UTF-8 value with `<= 23` bytes inline SSO (zero heap alloc).
  - Interpolation: `"$name"` or `"${expr}"` (needs `Show`; `$$` is literal `$`). Raw strings: `r#"..."#`.
  - Append with `s.push(other)` (no `+` on `str`).
  - String slicing `s[a..b]` traps `utf8_boundary` if splitting a scalar. Annotate `let tail: view str = s[a..b]` to avoid heap allocation; otherwise untyped `let tail = s[a..b]` synthesizes an owned `str`.
  - Build dynamic byte/text output in `std.bytes.Bytes` (`push_byte`, `push_str`, `push_bytes`, `push_u64`, `push_i64`), then `.to_str()?` (already owned — never write `.to_str()?.clone()`).
- **Structs & Enums:**
  ```blood
  @derive(Copy, Eq, Show)
  pub struct Point { pub x: i64 = 0, pub y: i64 = 0 }

  @derive(Eq, Show)
  pub enum Event {
      Ping,
      Click(u64, u64),
      Message { from: str, body: str },
  }
  ```
  - Trailing labeled args fill a struct parameter: `f("a", limit: 10)` == `f("a", .{ limit: 10 })`.
  - Struct update: `Point { x: 5, ..old }` (moves non-`Copy` fields).
  - Enum construction: `.Ping`, `.Click(1, 2)`, `.Message { from: "a", body: "b" }` when expected type is known; otherwise `Event.Ping`.
  - **No bare `Some(x)` / `Ok(x)`:** always `.Some(x)` / `.None` / `.Ok(x)` / `.Err(e)` (or `Option.Some(x)` when type is unconstrained).
- **Refinement types & runtime contracts:**
  ```blood
  pub type Percent = u64 where self <= 100   // traps on violation; Percent.check(n) -> Option<Percent>

  pub fn divide_positive(a: u64, b: u64) -> u64
      requires b > 0
      ensures { r => r <= a }
  {
      a / b
  }
  ```
  `requires` / `ensures` are checked at runtime (`requires_violation` blames caller, `ensures_violation` blames callee; `ensures` skipped on `fail`). Helpers called in contracts must be pure and bounded (`totality_violation`).

## 3. Pattern Matching, Loops, Generics & Closures

- **Matching:**
  - `if x is .Some(v) { ... }`, `if k is .A | .B { ... }`, `let .Some(v) = x else { return }`.
  - `match` is exhaustive; guards (`x if x > 0 => ...`) must be pure and read-only (`invalid_pattern_guard`).
  - Braced patterns accept `..` (`.Message { from, .. }`); positional patterns must name every slot (`.Click(x, _)`).
- **Loops:**
  - `for i in 0..n`, `for i in 1..=n`, `for x in xs` (borrows), `for x in mut xs` (mutates in place), `for x in move xs` (consumes `Vec`).
  - Stateful loop (preferred over recursion — Blood has no guaranteed tail-call elimination):
    ```blood
    loop (i: u64 = 0, acc: u64 = 0) {
        if i >= n { break acc }
        continue(i + 1, acc + i)
    }
    ```
- **Generics & Traits:**
  - Plain `<T>` on `fn`/`impl`/`trait` implies `Discard`; write `<T: ?Discard>` to accept `linear` types.
  - `.clone()` is built-in: **never** write `@derive(Clone)` or `impl std.Clone` / `impl std.Copy` / `impl Discard`.
  - Only `std.Eq` (`==`, `!=`) and `std.Ord` (`<`, `<=`, `>`, `>=`) overload operators.
  - **No `dyn` trait objects, no associated types, no generic trait methods, no blanket `impl<T> Trait for T`.** Use enums, static `<T: Trait>`, or `service`/`layer`.
- **Closures:**
  - Inline / second-class (`A -> B`, `(A, B) -> R`, `() -> R`): may capture outer locals, passed straight to calls (`xs.filter { x => x > 0 }`, zero-arg `retry() { work() }`). Parenthesize in `if`/`while`/`for`/`match` headers (`if (f { x => x > 0 }) { ... }`).
  - Stored / first-class (`fn(A) -> R`): **cannot capture**, no `needs` or `fails`.

## 4. Memory & Ownership Model (Zero GC, Zero Lifetimes, Zero Hidden RC)

- **24-byte buffers:** `buf<T>` (`{ ptr, len, cap }`), `Vec<T>`, and `str` (`<= 23B` inline) have **one owner** and **no hidden refcounting or CoW**. `Box<T>` is 8 bytes (single owner).
- **Parameter & call-site modes:**
  - `x: T` -> read borrow (cannot mutate or move out).
  - `mut x: T` -> exclusive borrow; caller MUST write `f(mut x)` (dot receiver `x.push(v)` supplies `mut` automatically).
  - `move x: T` -> transfers ownership; caller MUST write `f(move x)` (sinks like `Vec.push`/`Map.insert` take `move`).
- **Views (`view T`, `view str`, `[T]`):**
  - Borrow without allocating; loan ends at last use.
  - Views cannot escape their lender or `provide { std.mem.Arena } { .. }` (`view_escapes`, `region_escape_return`).
  - Convert view -> owner with `.to_owned()` (or `.to_vec()` for slices); duplicate an owner with `.clone()`.
- **Linear types (`linear struct`):** must be consumed exactly once (`linear_not_consumed`, `linear_copy`). Examples: `std.os.Fd`, `std.tasks.Task<T, E>`, `std.sync.Shared<T>`, `std.sync.Channel<T>`, `std.sync.Sink<T>`, `std.r#test.TempDir`. Use `Vec.new_linear<T>()` / `push_linear` / `drain_with` or `std.mem.replace` / `Vec.take`.
- **Avoid silent clones:**
  | Clones | Prefer (zero-clone borrow/move) |
  |---|---|
  | `v.get(i)?` | `v.get_view(i)` (`Option<view T>`) or `v[i]` |
  | `v.slice(a, b)` | `v.view_of()[a..b]` or `v.slice_mut(a, b)` |
  | `v.append_cloned(more)` | `v.append_move(move more)` / `v.append_copy(more)` |
  | `m.get(k)?` / `m.lookup(k)` | `m.get_view(k)` / `m.get_view_str(k)` |
  | `m.keys()` / `m.values()` / `m.entries()` | `m.keys_view()`, `m.values_view()`, `m.for_each`, `m.into_entries()` |
  | `std.json.Value.get(k)?` | `Value.get_view(k)` or `std.json.Cursor` |

## 5. Packages, Workspaces & Capabilities (`caps` / `grants`)

```blood
// workspace.blood
Workspace {
    members: ["core", "cli"]
    toolchain: "0.0.24"
    grants: [
        Grant { via: ["http", "schedule"], caps: [.Clock] }
        Grant { via: ["http", "tls"], caps: [.Fs] }
        Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
    ]
}
```
```blood
// core/package.blood — pure library with zero host access
Package { name: "core", caps: [] }
```
- **Capability set (`caps`):** `.Fs`, `.Net`, `.Process`, `.Env`, `.Stdio`, `.Tty`, `.Clock`, `.Random`, `.Db`, `.Scheduler`, or `[]` for none (omitting `caps` allows all).
- **Important security rule:** `caps` constrains what a package may `provide`, what its `main` may need, and what it may grant to deps. In a workspace, set `caps` explicitly on **every** member you want restricted (an omitted `caps` allows all). `caps` does **not** restrict a service passed in by a caller via `needs { ... }`.
- **Transitive deps:** A direct dep is bounded by `Dep { caps: [...] }`. Any transitive dep needing capabilities or FFI requires a root `Grant { via: ["direct", "transitive"], caps: [...], allow_ffi: true }` in `workspace.blood` (or standalone `package.blood`). Run `blood pkg add <pkg>` to print the exact `Dep` + `Grant` lines.
