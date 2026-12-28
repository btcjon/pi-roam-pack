# Pi Roam Starter Pack

A sanitized, ready-to-share collection of **32 Pi Roam plugins**, a **companion iOS 17+ app (`mobile/`)**, **7 global agent skills**, and **operating standard + 3-model Council templates**.

All personal identifiers, private domains, tailnet hostnames/IPs, client names, and credentials have been stripped or replaced with generic placeholders (`primary-host`, `pi.example.com`, `Owner`, `private-client`, `<YOUR_*_PROVIDER_ID>`).

## Quick Start (Official Pi Roam Install)

This repository uses Pi Roam's native multi-plugin layout (`package.json` declares `"chord": { "plugins": ["plugins/*"] }`), so Pi Roam installs, verifies, and tracks updates for the whole pack directly — no manual file copying required.

```bash
# Install the plugin pack on your running Pi Roam server
pi-roam plugin install git:github.com/btcjon/pi-roam-pack
```

Or in the Pi Roam web UI: open **Plugins → Add plugin** and enter `git:github.com/btcjon/pi-roam-pack`.

### Managing & Updating Plugins
```bash
# Check for upstream updates (read-only)
pi-roam plugin check-updates

# Pull and roll out updates
pi-roam plugin update git:github.com/btcjon/pi-roam-pack

# Turn individual plugins off or on without removing the pack
pi-roam plugin off ruddir-connectors ruddir-telemetry
pi-roam plugin on ruddir-canvas ruddir-screenshot
```

You can also pin a specific commit or tag with `git:github.com/btcjon/pi-roam-pack@<ref>`.

> **Note:** On headless/non-interactive shells, pass `--yes` to `pi-roam plugin install`.

---

## Optional: Skills & Templates (Not Plugins)

Pi Roam manages plugins via `pi-roam plugin install`. If you also want the optional global **skills** (`~/.agents/skills/`) and **operating standard / Council templates** (`~/.config/pi/`), clone this repo and copy only what you want:

```bash
git clone https://github.com/btcjon/pi-roam-pack.git
cd pi-roam-pack

# Copy optional global skills
mkdir -p ~/.agents/skills
cp -r skills/* ~/.agents/skills/

# Copy optional AGENTS.md template (never overwrites an existing AGENTS.md)
[ -f ~/.config/pi/AGENTS.md ] || cp templates/AGENTS.md ~/.config/pi/AGENTS.md

# Copy optional 3-model Council templates (fill in your own provider IDs)
mkdir -p ~/.config/pi/council
cp -n templates/council/*.md ~/.config/pi/council/
```

---

## Included Plugins (32)

### Core Daily Drivers
| Plugin | Description |
|---|---|
| `offload-tasks` | Background subagents with queues, checks, and git worktrees |
| `ruddir-genui` | Live native UI blocks in chat (`a2ui`, `openui`, `dsh-ui`) with inline `Image(...)` + lightbox |
| `ruddir-inbox` | Needs Me / Inbox decision cards with choices and text reply |
| `ruddir-work` | Project Work board, Focus/Moving/Parked cards, and privacy zones |
| `ruddir-composer-qol` | Frameless prompt-cache hit meter (`⚡`) and search toggle (`🔍`) |
| `ruddir-message-actions` | Quick actions toolbar on transcript messages (incl. `Reply` inline `QuoteChip`) |
| `ruddir-selection-bar` | Inline action bar when selecting text in the transcript (incl. `Quote` inline `QuoteChip`) |
| `ruddir-tab-copy` | One-click tab/URL/title copy shortcuts |
| `ruddir-theme` | Morphing 46px pill composer, Orb B2 stop indicator, scrollback fixes, and quiet footer |
| `ruddir-rail` | Enhanced navigation rail and quick-jump controls |
| `ruddir-checkpoints` | Lightweight session checkpoints and restore helpers |
| `ruddir-auto-continue` | Auto-continue interrupted or stalled agent turns safely |

### Safety, Telemetry & Operations
| Plugin | Description |
|---|---|
| `ruddir-approvals` | Approval gate holding sends, deletes, spends, and access changes |
| `ruddir-cockpit` | Live host telemetry, pacing, and cockpit dashboard |
| `ruddir-routines` | Scheduled daily/periodic routines for autonomous agents |
| `ruddir-world` | Durable world context & memory card viewer |
| `rcarmo-notify` | Pushover & HTTPS Web Push / webhook alerts with vault secrets |
| `rcarmo-powertoys` | Opt-in UX enhancements (model allowlist, `(Ultra)` label shortener, tool preview scrubber) |
| `rcarmo-subscriptions` | Provider subscription window, pacing, and prepaid credit meters |
| `rcarmo-telemetry` | Remote Carbon TCP / VictoriaMetrics exporter and query tools |
| `rcarmo-usage` | Local 30-day token/cost ledger & prompt-cache diagnostics |

### Design, Capture, Media, Browser & Integrations
| Plugin | Description | Notes |
|---|---|---|
| `ruddir-canvas` | Blood Canvas HTML/CSS design canvas with `+ Import`, Inspector, and CSP-isolated artboards | Requires local `blood_canvasd` binary (`BLOOD_CANVASD_BIN` / `BLOOD_CANVASD_DATA`) |
| `ruddir-screenshot` | Zight (`⇧⌘5`) screenshot staging into the active composer with inline On/Off footer toggle | Generates its own local `0600` token at `~/.config/pi/zight-to-pi.token` on first start |
| `ruddir-browser` | Preview iframe + Aside remote-control browser panel | Configure your own Aside path/host if using remote SSH |
| `ruddir-sites` | Publish self-contained HTML pages as shareable sites | Set your own `PUBLIC_ORIGIN` in `helpers.ts` |
| `ruddir-studio` | Image, video, and speech generation studio + gallery | Bring your own media provider API keys |
| `ruddir-voice` | Push-to-talk voice input | Requires HTTPS (Tailscale Serve / TLS) or `localhost` |
| `ruddir-connectors` | External bot webhook/dispatch bridge | **Needs your own config:** set `RUDDIR_BRIDGE_ORIGIN`, `RUDDIR_BRIDGE_TOKEN`, and `RUDDIR_BRIDGE_WEBHOOK_SECRET` |
| `ruddir-phone` | Companion iPhone push-alert & Face ID-signed approval server plugin | Pairs with `mobile/`; configure `RUDDIR_APNS_PRIVATE_KEY`, `RUDDIR_APNS_KEY_ID`, and `RUDDIR_APNS_TEAM_ID` via fnox |
| `superdao-genui` | Extended GenUI with Mermaid, ECharts, MapLibre & Three.js | Bundled assets included |
| `superdao-secrets` | Secrets manager UI & tools backed by open-source `fnox` CLI | Requires `fnox` installed locally; contains zero secrets |
| `superdao-studio` | Superdao Studio media workbench | Requires `superdao-secrets` |

---

## Companion iOS App (`mobile/`)
A scrubbed, ready-to-configure **iOS 17+ Expo / React Native + native Swift** shell that pairs with `plugins/ruddir-phone`:
- Face ID-gated web shell with 60-second background re-lock
- Encrypted lock-screen push notifications via Notification Service Extension (`plugins/alert-service/`)
- Hardware-backed P-256 signing keys (`modules/pi-alerts/`) — plain questions answerable on lock screen; approvals always require Face ID inside the app
- On-device speech recognition module (`modules/pi-voice/`)

See `mobile/README.md` for step-by-step instructions to set your `DEVELOPMENT_TEAM`, `PRODUCT_BUNDLE_IDENTIFIER`, and Pi Roam URL and build on a Mac with Xcode.

---

## Included Skills (7)
Located in `skills/` (copy to `~/.agents/skills/` if desired):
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
