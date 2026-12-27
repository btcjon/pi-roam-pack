---
name: reverse-api-engineer
description: "Reverse engineer a website's internal/private HTTP API into a clean, typed, runnable client (Python, TypeScript, JavaScript, Go, Java, C#, PHP, Ruby, C, or PowerShell) using the MIT-licensed `reverse-api-engineer` (`rae`) CLI. Captures real browser network traffic (or HAR files) and generates client code (+ optional CLI/MCP server). Use when a user wants to call a site programmatically and it has no public API, or the public API lacks data/actions visible in the browser. Skip when an official API, SDK, or Executor app already covers the task."
---

# Reverse API Engineer

Source: [kalil0321/reverse-api-engineer](https://github.com/kalil0321/reverse-api-engineer) (MIT; featured in [`@atakantech`'s post](https://x.com/atakantech/status/2135442754192978299)). Checked Dec 27, 2026.

`reverse-api-engineer` (`rae`) visits a website in a browser (driven autonomously in `agent` mode or by the user in `manual` mode), captures the site's real background network requests, and uses a configured model SDK to generate a working, typed API client in Python, JavaScript, TypeScript, Go, Java, C#, PHP, Ruby, C, or PowerShell (plus optional `cli.<ext>` and `mcp_server.<ext>`).

> **Note on this machine:** `uv` is installed at `/home/dev/.local/bin/uv`, but `reverse-api-engineer` itself is **not** installed yet. Ask Owner before installing packages, linking sign-ins/API keys, or enabling Chrome remote debugging.

## When to Use
- A website has no public API, or its public API omits data/actions you can see in the browser (e.g., Steam charts, job boards, competitor pricing, listing sites, internal report portals).
- You want a repeatable, lightweight HTTP client instead of scraping DOM or manually copying cURL commands from DevTools.
- You already have a saved `rae` capture (`.har`) and want to regenerate or refine a client (`engineer <run_id>`).

## Do Not Use When
- An official public API, SDK, or connected **Executor** app already covers the task.
- A one-off public page read or research query is enough (`ruddir-web-research`).
- The target site prohibits automated access/scraping under its terms, or requires bypassing CAPTCHAs, 2FA, DRM, or auth walls.

## 1. Check Install (Ask Before Installing)

```bash
reverse-api-engineer --version
```

If missing, get Owner's approval before running:

```bash
uv tool install reverse-api-engineer   # or: pipx install reverse-api-engineer
```

- Agent mode requires **Node.js 20.19+** on `PATH` (launches browser tooling via `npx`).
- Manual mode uses Chrome, or Playwright via `uv tool install "reverse-api-engineer[manual]"` + `playwright install chromium`.
- See [setup and configuration](references/setup.md) for SDK/auth options (`claude`, `opencode`, `codex`, `cursor`, `copilot`, `hermes`, `agy`, `antigravity`), isolated local Ollama runs, and sandboxing.

## 2. Reuse an Earlier Capture First

```bash
reverse-api-engineer list --search "<site or task>" --json
reverse-api-engineer show <run_id> --json
```

- `file_count > 0`: a client already exists — verify and reuse it if it covers the task.
- `har_entries > 0`: traffic was saved — iterate with `engineer <run_id>` instead of re-browsing. (`chrome-mcp` runs save **no** HAR and cannot be re-engineered.)

## 3. Preflight

```bash
reverse-api-engineer agent -p "<goal>" -u "<start url>" --dry-run
```

Write `<goal>` as the **data and variations** you want (fields, pagination, filters, sorting), not click steps. Fix any `error` check before running. Check `would_run.agent_provider`:
- `chrome-mcp`: attaches to the user's real Chrome (keeps logins, saves no HAR; requires Chrome 146+ with auto-connect at `chrome://inspect/#remote-debugging` and user approval of Chrome's prompt).
- `auto`: Playwright MCP (fresh browser, saves HAR; no Chrome setup).
- `agent-browser`: Vercel `agent-browser` CLI (fresh browser, saves HAR).

## 4. Capture and Generate

Runs take ~1+ minute; launch in the background when using scripted mode:

```bash
reverse-api-engineer agent -p "<goal>" -u "<start url>" --json-stream > rae-run.ndjson 2> rae-run.log &
echo $! > rae-run.pid
```

Useful flags:
- `--headless`: run without a visible browser window for public sites. *(Per Ruddir standards, avoid headless Chromium on Owner's screen; confirm before running headed `chrome-mcp` on his browser.)*
- `--max-cost <usd>`: cap spend (`claude` and `opencode` SDKs).
- `--sandbox`: restrict agent writes/network (supported on `claude`/`opencode` on macOS and Linux with `bubblewrap`/`socat`).
- `--isolated`: local-only `engineer` mode that strips credentials/values and sends only sanitized structure to a local Ollama model.
- `-o <dir>`: write runs outside `~/.reverse-api/runs`.
- Batch mode: `reverse-api-engineer batch sites.txt -p "<goal for {url}>" --parallel 4 --max-cost 0.50 --max-total-cost 10 > results.ndjson` (supports `--resume`).

The final NDJSON line has `{"event":"result", ...}` with:
- `status` (`"ok"` | `"error"`), `run_id`, `script_path`, `har_path` (`null` for `chrome-mcp`)
- `report` (`outcome`, `reason`, endpoints, pagination, sample items)
- `browser` (`status`, `calls`, `error`) — verify `status !== "failed"`
- `warnings` (always inspect even when `status` is `"ok"`)
- `usage.total_cost_usd` (always report cost)
- `error_kind` (see [troubleshooting](references/troubleshooting.md))

Exit codes: `0` success, `1` failed, `2` misuse.

## 5. Review & Verify Before Running

Generated clients are **model-written code executing locally**. Always read `script_path` and its `README.md` before running:

```bash
reverse-api-engineer run <run_id> --ls
reverse-api-engineer run <run_id> --file <client file> --json -- <script args>
```

- Do **not** pass `--auto-install` without approval.
- Verify real returned data (not just HTTP 200), check `warnings`, and confirm credentials are read from `.env` / environment rather than hardcoded.

## 6. Iterate on a Saved Capture (HAR Only)

```bash
reverse-api-engineer engineer <run_id> -p "add pagination and a typed model" --json
reverse-api-engineer engineer <run_id> --fresh -p "only the search endpoint" --json
```

If the original run used `chrome-mcp` (no HAR), `engineer` exits `2`; rerun `agent` with a refined goal.

## 7. Security, Privacy & Ruddir Rules
- **Rule 2:** Get Owner's yes before installing `reverse-api-engineer`, changing sign-ins/keys, spending money beyond approved limits, or attaching to his Chrome session.
- **Rule 3:** Captured HAR files contain **cookies, tokens, and session data**. Never paste HAR contents into chat, logs, memory, shared boards, or git repos. Prefer `"isolated": true` for sensitive account portals.
- **Terms & Rate Limits:** Only capture sites you are authorized to access; respect ToS and rate limits.
- **CAPTCHAs / 2FA:** Never bypass. Have the user capture once in `manual` mode, then continue with `engineer <run_id>` (see [sessions](references/sessions.md)).
