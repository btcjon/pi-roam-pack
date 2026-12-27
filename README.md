# Pi Roam Starter Pack

A sanitized, ready-to-share collection of **29 Pi Roam plugins**, **7 global agent skills**, and **operating standard + 3-model Council templates**.

All personal identifiers, private domains, tailnet hostnames/IPs, client names, and credentials have been stripped or replaced with generic placeholders (`primary-host`, `pi.example.com`, `Owner`, `private-client`, `<YOUR_*_PROVIDER_ID>`).

## 2-Minute Quick Start

```bash
# 1. Inspect everything included
./install.sh --list

# 2a. Install the core daily-driver set (12 plugins)
./install.sh --core

# 2b. Or install everything (all 29 plugins + 7 skills + templates)
./install.sh --all

# 3. Roll out to your running Pi Roam server
pi-roam apply
```

> Existing plugins and skills are automatically backed up to `~/.config/pi/backups/starter-pack-<timestamp>/` before anything is replaced.
> Your existing `~/.config/pi/AGENTS.md` is never overwritten (the starter copy is saved as `~/.config/pi/AGENTS.starter.md`).

---

## Included Plugins (29)

### Core Daily Drivers (`--core`)
| Plugin | Description |
|---|---|
| `offload-tasks` | Background subagents with queues, checks, and git worktrees |
| `ruddir-genui` | Live native UI blocks in chat (`a2ui`, `openui`, `dsh-ui`) |
| `ruddir-inbox` | Needs Me / Inbox decision cards with choices and text reply |
| `ruddir-work` | Project Work board, Focus/Moving/Parked cards, and privacy zones |
| `ruddir-composer-qol` | Live prompt-cache hit meter and composer QoL tweaks |
| `ruddir-message-actions` | Quick actions toolbar on transcript messages |
| `ruddir-selection-bar` | Inline action bar when selecting text in the transcript |
| `ruddir-tab-copy` | One-click tab/URL/title copy shortcuts |
| `ruddir-theme` | Refined visual theme and quiet UI polish |
| `ruddir-rail` | Enhanced navigation rail and quick-jump controls |
| `ruddir-checkpoints` | Lightweight session checkpoints and restore helpers |
| `ruddir-auto-continue` | Auto-continue interrupted or stalled agent turns safely |

### Safety, Telemetry & Operations (`--all`)
| Plugin | Description |
|---|---|
| `ruddir-approvals` | Approval gate holding sends, deletes, spends, and access changes |
| `ruddir-cockpit` | Live host telemetry, pacing, and cockpit dashboard |
| `ruddir-routines` | Scheduled daily/periodic routines for autonomous agents |
| `ruddir-world` | Durable world context & memory card viewer |
| `rcarmo-notify` | Pushover & HTTPS Web Push / webhook alerts with vault secrets |
| `rcarmo-powertoys` | Opt-in UX enhancements (model allowlist, tool preview scrubber) |
| `rcarmo-subscriptions` | Provider subscription window, pacing, and prepaid credit meters |
| `rcarmo-telemetry` | Remote Carbon TCP / VictoriaMetrics exporter and query tools |
| `rcarmo-usage` | Local 30-day token/cost ledger & prompt-cache diagnostics |

### Media, Publishing, Browser & Integrations (`--all`)
| Plugin | Description | Notes |
|---|---|---|
| `ruddir-browser` | Preview iframe + Aside remote-control browser panel | Configure your own Aside path/host if using remote SSH |
| `ruddir-sites` | Publish self-contained HTML pages as shareable sites | Set your own `PUBLIC_ORIGIN` in `helpers.ts` |
| `ruddir-studio` | Image, video, and speech generation studio + gallery | Bring your own media provider API keys |
| `ruddir-voice` | Push-to-talk voice input | Requires HTTPS (Tailscale Serve / TLS) or `localhost` |
| `ruddir-connectors` | External bot webhook/dispatch bridge | **Needs your own config:** set `RUDDIR_BRIDGE_ORIGIN`, `RUDDIR_BRIDGE_TOKEN`, and `RUDDIR_BRIDGE_WEBHOOK_SECRET` |
| `superdao-genui` | Extended GenUI with Mermaid, ECharts, MapLibre & Three.js | Bundled assets included |
| `superdao-secrets` | Secrets manager UI & tools backed by open-source `fnox` CLI | Requires `fnox` installed locally; contains zero secrets |
| `superdao-studio` | Superdao Studio media workbench | Requires `superdao-secrets` |

### Skipped Plugin (1)
| Plugin | Why it was skipped |
|---|---|
| `ruddir-phone` | Unpublished draft tightly coupled to a private Xcode iPhone app and personal APNs sandbox push key (`RUDDIR_APNS_PRIVATE_KEY`, `RUDDIR_APNS_KEY_ID`, `RUDDIR_APNS_TEAM_ID`). |

---

## Included Skills (7)
Installed to `~/.agents/skills/` when using `--all`:
- `blood` — Build, test, lint, and debug Blood language apps
- `rea` — Local reverse engineering with REA
- `refocusing` — Path-based refocus workflow for long-running sessions
- `reverse-api-engineer` — Reverse engineer private HTTP APIs into typed clients
- `ruddir-deep-research` — Two-round deep research with primary-source citations
- `ruddir-social-research` — Read-only multi-platform social/community research
- `ruddir-web-research` — General web research router with verified citations

---

## Included Templates
- `templates/AGENTS.md` — Operating Standard (Rules 1–10, Approval Gate, privacy rules, Chief-of-Staff workflow). Copy to `~/.config/pi/AGENTS.md` and customize.
- `templates/council/` — 3-model adversarial Council templates (`README.md`, `opus.md`, `astra.md`, `gemini.md`). Replace `<YOUR_ANTHROPIC_PROVIDER_ID>`, `<YOUR_OPENAI_PROVIDER_ID>`, and `<YOUR_GOOGLE_PROVIDER_ID>` with your own Pi Roam provider IDs.

---

## Recommended Companion Stack (Optional, High Leverage)
The plugins and templates work on their own, and unlock their full power when paired with:
- **Executor (`mcp__executor`)** — Unified MCP gateway for live connected accounts & Code Mode research (Tavily, Exa, GitHub, Hacker News, Cloudflare, Notion, etc.). Used by `templates/council/` and the `ruddir-*-research` skills.
- **Aside (`mcp__aside`)** — Real browser automation & visual page checks (powers the `ruddir-browser` panel and lets agents inspect live pages without headless Chromium).
- **fnox** — Open-source secret manager CLI used by `superdao-secrets` so agents can run commands with API keys while keeping raw values out of chat and logs.

---

## Notes Before Customizing
- Search for `YOUR_USER`, `example.com`, `example-tailnet.ts.net`, and `your-github-user` if you want to wire plugins like `ruddir-approvals`, `ruddir-sites`, `ruddir-browser`, or `ruddir-connectors` to your own domain, GitHub username, or tailnet.
- `superdao-secrets` intentionally references the open-source `fnox` CLI (its backend), and `ruddir-approvals` intentionally parses `op://` URI strings in its 1Password approval guard and tests. Neither contains any real credentials.
