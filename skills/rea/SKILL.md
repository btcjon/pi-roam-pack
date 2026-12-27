---
name: rea
description: "Reverse engineer anything locally with REA (rea.tools, MIT, installed on the Mac as `rea` v4.x): analyze apps, binaries, JS/Electron bundles, browser scenarios and native windows with Evidence output. Use when a task needs to understand how a built app, game or website feature works, decompile a part of an app, capture a running process or browser scenario, or compare versions/bundles."
---

# REA (Reverse Engineer Anything)

Runs on the Mac (`rea` on PATH, v4.0.1 installed Dec 26, 2026; source github.com/morluto/rea, MIT). Upstream docs: https://rea.tools/get-started/

## When
You have a built artifact or recording and need to know how a feature works, with evidence. AK 47 teardown, app interop, debugging our own builds.

## Commands (run `rea --help` for the full list)
- `rea analyze <app>` — overview of an app
- `rea decompile` — read one part of an app as code
- `rea analyze-web-bundle` / `capture-browser-scenario` / `capture-web-screenshot` — web
- `capture-native-ui-scenario` / `capture-process` — running apps, with the user's awareness
- `compare*` — versions, bundles, exports, screenshots

## Rules
- Output is Evidence JSON: what was examined and what was NOT. Quote the limits in reports.
- Own work only for UI captures (never watch someone's screen); reverse engineering for interop/personal use per project decisions; never bypass DRM or copy code/assets.
- Long runs: cap memory and keep artifacts out of git repos.

## Verify
`rea --version` — if newer than 4.x, re-read `rea --help` and the upstream changelog before trusting command shapes.
