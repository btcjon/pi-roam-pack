# Zight Screenshot Staging

Automatically stages macOS Zight (`⇧⌘5`) screenshots into the active Pi Roam chat composer without auto-sending.

## How it works

1. On startup, `server.ts` ensures a random 32-byte hex secret exists at `~/.config/pi/zight-to-pi.token` (`0600`). It is never logged or printed.
2. `POST /x/ruddir.screenshot/stage` validates the `X-Zight-Token` header with `timingSafeEqual`, enforces a 10 MB body cap, validates MIME (`image/jpeg`, `image/png`, `image/webp`), and publishes the staged packet with a monotonic `seq`.
3. `web.tsx` renders a tiny `Zight: On` / `Zight: Off` pill below the composer (persisted in `localStorage`, default **On**). When On and the tab is visible, each new `seq` is claimed once and attached via `composer.attach([file])`. It never calls `composer.submit()`.

## Companion Mac Watcher

The macOS LaunchAgent `com.ruddir.zight-to-pi` runs `~/.local/bin/zight-to-pi.py` (stdlib Python 3, polls every 0.75s), reads `~/.config/pi/zight-to-pi.token` (`0600`), and POSTs new screenshots to `https://pi.example.com/x/ruddir.screenshot/stage`.
