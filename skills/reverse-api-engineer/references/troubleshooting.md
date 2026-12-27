# Troubleshooting (`reverse-api-engineer`)

| `error_kind` | Likely Cause | Fix |
|---|---|---|
| `misuse` | Missing `-p`, invalid flag/URL, or `engineer` on a `chrome-mcp` run (no HAR) | Run `--dry-run` to inspect flags; re-run `agent` if no HAR exists |
| `config_invalid` | Invalid key in `~/.reverse-api/config.json` or unreachable Chrome remote debugging | Check `--dry-run`; enable `chrome://inspect/#remote-debugging` or add `--headless` for public sites |
| `permission_denied` | OS refused access to `~/.reverse-api` or output folder | Check directory permissions |
| `network` | Target site or model API unreachable / timed out | Retry once; verify connectivity |
| `engine_failure` | Browser tooling or model session crashed mid-run | Re-run with `RAE_DEBUG=1` to inspect stderr traceback |
| `budget_exceeded` | Hit `--max-cost` or `--max-total-cost` | Raise limit or narrow the goal; treat any partial `script_path` as unchecked |
| `secret_in_output` | Generated client embedded a credential outside `.env` | Move credential to `.env` via `engineer <run_id> -p "read it from .env"` |
| `interrupted` | Process cancelled (SIGINT/Ctrl+C) | Re-run in background with `--json-stream` |
| `unknown` | Unclassified error (including rejected model auth) | Read `error` text; check SDK auth in `setup.md` |

## Common Traps
- **Headed `chrome-mcp` ends quickly with no client:** Chrome's connection prompt timed out unanswered.
- **Run hangs closing browser on Node 26 (`auto` provider):** upgrade `rae-playwright-mcp` (`npx -y rae-playwright-mcp@latest --version` should be `0.0.9+`).
- **Empty or wrong data despite HTTP 200:** capture missed the endpoint — re-run `agent` with a goal that triggers it (e.g., "scroll to load page 2").
- **Auth works once then fails:** captured cookies/tokens expired — supply fresh credentials via `.env`.
- Do not retry the exact same failed command more than twice; report the error output instead.
