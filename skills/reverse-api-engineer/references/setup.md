# Setup and Configuration (`reverse-api-engineer`)

## Requirements
- Python 3.11+ and `uv` (installed here at `/home/dev/.local/bin/uv`), or `pipx` / `pip`.
- Node.js 20.19+ with `npx` on `PATH` for `agent` mode.
- Headed `chrome-mcp`: Chrome 146+ with auto-connect enabled at `chrome://inspect/#remote-debugging`.
- Manual mode fallback: `uv tool install "reverse-api-engineer[manual]"` and `playwright install chromium`.
- Supported platforms: Linux (x86_64/arm64), Apple Silicon macOS, 64-bit Windows. (Intel macOS and 32-bit Windows are unsupported by the pinned `cryptography` dependency.)

## SDK / Model Auth Options
Settings live in `~/.reverse-api/config.json` (or interactive `/settings`).

| `sdk` | Auth / Notes |
|---|---|
| `claude` (default) | `ANTHROPIC_API_KEY` or logged-in Claude Code session (settings isolated by default) |
| `opencode` | OpenCode 2 server (defaults to free `opencode/big-pickle`; supports local Ollama) |
| `codex` | `codex login` (install extra `[codex]`) |
| `cursor` | `CURSOR_API_KEY` |
| `copilot` | `GITHUB_COPILOT_TOKEN` |
| `hermes` | Local `hermes` CLI (`engineer` mode only; not `agent`) |
| `agy` | Google Antigravity CLI (`agy login`) |
| `antigravity` | `GEMINI_API_KEY` (install extra `[antigravity]`) |

## Key Config Fields (`~/.reverse-api/config.json`)
- `agent_provider`: `chrome-mcp` (real Chrome, no HAR), `auto` (Playwright MCP, saves HAR), or `agent-browser` (Vercel CLI, saves HAR).
- `output_language`: `python`, `javascript`, `typescript`, `go`, `java`, `csharp`, `php`, `ruby`, `c`, or `powershell` (C needs `cc` + libcurl headers; PowerShell needs `pwsh` 7+).
- `generate_cli` / `generate_mcp`: `true` generates `cli.<ext>` and `mcp_server.<ext>` alongside Python/JS/TS clients.
- `sandbox`: `true` restricts agent writes and network access (`claude`/`opencode` only).
- `isolated`: `true` strips credentials/values from HAR and sends only structure to local `isolated_model` on Ollama (no hosted model fallback).
- `allowed_origins`: optional origin allowlist for isolated runs.
- `output_dir`: override default `~/.reverse-api/runs`.

Run `reverse-api-engineer agent -p "<goal>" -u "<url>" --dry-run` to inspect active config and auth checks without launching a browser.
