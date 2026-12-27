# Sessions and Blocked Sites (`reverse-api-engineer`)

## Logged-In Sites
- **`chrome-mcp`** drives the user's real Chrome so existing logins carry over, but saves **no HAR** (cannot re-run `engineer <run_id>`). Requires Chrome 146+ with `chrome://inspect/#remote-debugging` auto-connect enabled and user clicking Allow when prompted.
- **`auto` / `agent-browser`** use a fresh browser with no cookies, and **save a HAR** so you can iterate with `engineer <run_id>`.
- Always ask the user before switching `agent_provider` in `~/.reverse-api/config.json`.
- Ensure generated clients read cookies/tokens from `.env` or environment variables — never hardcode captured credentials.

## When Agent Mode Cannot Get Through
For CAPTCHAs, 2FA, device checks, or bot protection, **do not bypass**. Ask the user to capture in `manual` mode:
1. Run `reverse-api-engineer` in a terminal, press `Shift+Tab` to switch to `manual`, and enter the goal.
2. Complete login and perform the target action in the browser, then close it.
3. Resume with:

```bash
reverse-api-engineer list --mode manual -n 5 --json
reverse-api-engineer engineer <run_id> -p "<refinements>" --json
```

## Writing Good Capture Goals
- Specify the exact data and fields ("title, current players, 24h peak for top 100 games").
- Mention variations the client must handle (pagination, filters, sorting, detail endpoints).
- Keep one focused goal per run.
