# Aside Browser

A session side panel that shows and drives the owner's logged-in Aside browser on their Mac via native **Aside Remote Control**.

- **Path:** panel → `/x/ruddir-browser/*` (the Pi's owner only) → two `aside mcp` stdio clients (pictures; input), opened when needed → Aside's `repl` tool. Prefers Mac's local daemon directly over Tailscale SSH (`ssh mac /Users/YOUR_USER/.local/bin/aside mcp --host local`, bypassing the cloud relay and its 1 RPC/s cap with zero consent prompts), falling back automatically to `/home/dev/.aside/cli/aside mcp` if SSH is unavailable. Never touches `:9222`.
- **Bar:** back, forward, reload, address or search, tabs. The tab menu holds New tab and search. Below 620px the tabs show as a count.
- **Size:** a tab in the background on the Mac is laid out at the panel's size while it shows, and gets its own size back after. The tab in front in a Mac window keeps its size; the panel offers a copy that fits.
- **Pictures:** Aside is asked for the next picture that differs from the last (~3 fps sustained over Tailscale SSH `--host local`, ~1 fps over cloud relay).
- **Limit:** Cloud Remote Control takes some 60 calls at once, then about one a second for each connection (`CLOUD_BUDGET`). Over Tailscale SSH `--host local`, `LOCAL_BUDGET` allows ~20 RPC/s without artificial cloud throttling.
- **Tabs:** open in the background on the Mac. × only on those opened here: Aside closes no others. Aside also closes those opened here when the connection ends: 25 minutes after the panel closes, or when the plugin reloads.
- **Links to a new tab** are followed. Loads are waited for at most 2.5 s, as Aside takes no other input meanwhile.
- **Keys:** click the page to type, Shift+Escape to leave; on a phone the round button raises the keyboard. Copy and cut go to the Mac's clipboard, paste comes from yours.
- **Not shown:** what Aside draws outside the page: alerts, permission prompts, file pickers, native menus.

Test: `node --test test/browser.test.mjs` in this folder (a stand-in for Aside; no browser).
