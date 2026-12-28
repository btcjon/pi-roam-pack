#!/usr/bin/env bash
set -euo pipefail

# Pi Roam Starter Pack Installer
# Supports:
#   ./install.sh --core   Install essential UX/QoL + GenUI + Offload + Inbox + Work
#   ./install.sh --all    Install every included plugin + skills + templates
#   ./install.sh --list   List all included plugins with 1-line descriptions

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PI_CONFIG_DIR="${PI_CONFIG_DIR:-$HOME/.config/pi}"
PLUGINS_DST="$PI_CONFIG_DIR/plugins"
SKILLS_DST="${SKILLS_DST:-$HOME/.agents/skills}"
COUNCIL_DST="$PI_CONFIG_DIR/council"
BACKUP_DIR="$PI_CONFIG_DIR/backups/starter-pack-$(date +%Y%m%d-%H%M%S)"

CORE_PLUGINS=(
  offload-tasks
  ruddir-genui
  ruddir-inbox
  ruddir-work
  ruddir-composer-qol
  ruddir-message-actions
  ruddir-selection-bar
  ruddir-tab-copy
  ruddir-theme
  ruddir-rail
  ruddir-checkpoints
  ruddir-auto-continue
)

describe_plugin() {
  case "$1" in
    offload-tasks)          echo "Background subagents with queues, checks, and git worktrees" ;;
    rcarmo-notify)          echo "Pushover & HTTPS Web Push / webhook alerts with vault secrets" ;;
    rcarmo-powertoys)       echo "Opt-in UX enhancements (model allowlist, tool preview scrubber)" ;;
    rcarmo-subscriptions)   echo "Provider subscription window, pacing, and prepaid credit meters" ;;
    rcarmo-telemetry)       echo "Remote Carbon TCP / VictoriaMetrics exporter and query tools" ;;
    rcarmo-usage)           echo "Local 30-day token/cost ledger & prompt-cache diagnostics" ;;
    ruddir-approvals)       echo "Rule 2 approval gate holding sends, deletes, spends, and access changes" ;;
    ruddir-auto-continue)   echo "Auto-continue interrupted or stalled agent turns safely" ;;
    ruddir-browser)         echo "Embedded preview iframe + Aside remote-control browser panel" ;;
    ruddir-canvas)          echo "Blood Canvas HTML/CSS design canvas with + Import, Inspector, and CSP fixes" ;;
    ruddir-checkpoints)     echo "Lightweight session checkpoints and restore helpers" ;;
    ruddir-cockpit)         echo "Live host telemetry, Burn Guard pacing, and cockpit dashboard" ;;
    ruddir-composer-qol)    echo "Live prompt-cache hit meter and composer quality-of-life tweaks" ;;
    ruddir-connectors)      echo "External bot webhook/dispatch bridge (bring your own bridge URL/token)" ;;
    ruddir-genui)           echo "Live native UI blocks in chat (A2UI v1.0, OpenUI Lang, dsh-ui)" ;;
    ruddir-inbox)           echo "Needs Me / Inbox decision cards with choices and text reply" ;;
    ruddir-message-actions) echo "Quick actions toolbar on transcript messages" ;;
    ruddir-rail)            echo "Enhanced navigation rail and quick-jump controls" ;;
    ruddir-routines)        echo "Scheduled daily/periodic routines for autonomous agents" ;;
    ruddir-screenshot)      echo "Zight (⇧⌘5) screenshot staging with inline On/Off composer toggle" ;;
    ruddir-selection-bar)   echo "Inline action bar when selecting text in the transcript" ;;
    ruddir-sites)           echo "Publish self-contained HTML pages as lightweight shareable sites" ;;
    ruddir-studio)          echo "Image, video, and speech generation studio + searchable gallery" ;;
    ruddir-tab-copy)        echo "One-click tab/URL/title copy shortcuts" ;;
    ruddir-theme)           echo "Refined visual theme and quiet UI polish" ;;
    ruddir-voice)           echo "Push-to-talk voice input (HTTPS/Tailscale or localhost)" ;;
    ruddir-work)            echo "Project Work board, Focus/Moving/Parked cards, and privacy zones" ;;
    ruddir-world)           echo "Durable world context & memory card viewer" ;;
    superdao-genui)         echo "Extended GenUI with bundled Mermaid, ECharts, MapLibre & Three.js" ;;
    superdao-secrets)       echo "Secrets manager UI & tools backed by the open-source fnox CLI" ;;
    superdao-studio)        echo "Superdao Studio media workbench (requires superdao-secrets)" ;;
    *)                      echo "Pi Roam plugin" ;;
  esac
}

list_plugins() {
  echo "Pi Roam Starter Pack — Included Plugins:"
  echo ""
  for d in "$SCRIPT_DIR/plugins"/*/; do
    [ -d "$d" ] || continue
    name="$(basename "$d")"
    tag="all"
    for c in "${CORE_PLUGINS[@]}"; do
      if [ "$c" = "$name" ]; then
        tag="core"
        break
      fi
    done
    printf "  %-24s [%-4s] %s\n" "$name" "$tag" "$(describe_plugin "$name")"
  done
  echo ""
  echo "Skipped plugin: ruddir-phone (draft tied to a private Xcode iPhone app & APNs key)."
  echo "Skills included: $(ls -1 "$SCRIPT_DIR/skills" | tr '\n' ' ')"
  echo "Templates included: templates/AGENTS.md, templates/council/{README,opus,astra,gemini}.md"
}

usage() {
  echo "Usage: ./install.sh [--core | --all | --list]"
  echo ""
  echo "  --core   Install core UX/QoL + GenUI + Offload + Inbox + Work (${#CORE_PLUGINS[@]} plugins)"
  echo "  --all    Install all included plugins + skills + templates"
  echo "  --list   List included plugins with descriptions"
}

MODE="${1:-}"
case "$MODE" in
  --list)
    list_plugins
    exit 0
    ;;
  --core)
    SELECTED=("${CORE_PLUGINS[@]}")
    INSTALL_EXTRAS=0
    ;;
  --all)
    SELECTED=()
    for d in "$SCRIPT_DIR/plugins"/*/; do
      [ -d "$d" ] || continue
      SELECTED+=("$(basename "$d")")
    done
    INSTALL_EXTRAS=1
    ;;
  *)
    usage
    exit 1
    ;;
esac

mkdir -p "$PLUGINS_DST"

backed_up=0
installed=0
failed_checks=0

for name in "${SELECTED[@]}"; do
  src="$SCRIPT_DIR/plugins/$name"
  dst="$PLUGINS_DST/$name"
  if [ ! -d "$src" ]; then
    echo "WARN: plugin '$name' not found in pack, skipping."
    continue
  fi
  if [ -d "$dst" ]; then
    mkdir -p "$BACKUP_DIR/plugins"
    cp -a "$dst" "$BACKUP_DIR/plugins/$name"
    backed_up=$((backed_up + 1))
  fi
  rm -rf "$dst"
  cp -a "$src" "$dst"
  installed=$((installed + 1))
  echo "Installed plugin: $name"
done

if [ "$INSTALL_EXTRAS" -eq 1 ]; then
  mkdir -p "$SKILLS_DST"
  for s in "$SCRIPT_DIR/skills"/*/; do
    [ -d "$s" ] || continue
    sname="$(basename "$s")"
    if [ -d "$SKILLS_DST/$sname" ]; then
      mkdir -p "$BACKUP_DIR/skills"
      cp -a "$SKILLS_DST/$sname" "$BACKUP_DIR/skills/$sname"
      backed_up=$((backed_up + 1))
    fi
    rm -rf "$SKILLS_DST/$sname"
    cp -a "$s" "$SKILLS_DST/$sname"
    echo "Installed skill:  $sname"
  done

  mkdir -p "$COUNCIL_DST"
  if [ ! -f "$PI_CONFIG_DIR/AGENTS.md" ]; then
    cp "$SCRIPT_DIR/templates/AGENTS.md" "$PI_CONFIG_DIR/AGENTS.md"
    echo "Installed template: $PI_CONFIG_DIR/AGENTS.md"
  else
    cp "$SCRIPT_DIR/templates/AGENTS.md" "$PI_CONFIG_DIR/AGENTS.starter.md"
    echo "Existing AGENTS.md kept; starter saved to $PI_CONFIG_DIR/AGENTS.starter.md"
  fi
  cp -n "$SCRIPT_DIR/templates/council/"*.md "$COUNCIL_DST/" 2>/dev/null || true
  echo "Copied council templates to: $COUNCIL_DST (fill in your provider IDs)"
fi

if command -v pi-roam >/dev/null 2>&1; then
  echo ""
  echo "Running pi-roam plugin check on installed plugins..."
  for name in "${SELECTED[@]}"; do
    dst="$PLUGINS_DST/$name"
    [ -d "$dst" ] || continue
    if pi-roam plugin check "$dst" >/dev/null 2>&1; then
      echo "  OK:   $name"
    else
      echo "  FAIL: $name (run: pi-roam plugin check \"$dst\")"
      failed_checks=$((failed_checks + 1))
    fi
  done
else
  echo ""
  echo "NOTE: 'pi-roam' CLI not found on PATH; skipped plugin check."
fi

echo ""
echo "Summary: $installed plugin(s) installed, $backed_up backup(s) created, $failed_checks check failure(s)."
if [ "$backed_up" -gt 0 ]; then
  echo "Backups saved to: $BACKUP_DIR"
fi
echo ""
echo "Next step: apply the plugins to your running Pi Roam server:"
echo "  pi-roam apply"
