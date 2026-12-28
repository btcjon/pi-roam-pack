# Blood Canvas

Thin **Pi Roam 1.12.0** plugin paired with the single-binary **Blood `0.0.24`** HTML/CSS Design Canvas + Paper-compatible MCP engine (`~/work/blood-canvas/blood_canvasd`, override with `BLOOD_CANVASD_BIN` / `BLOOD_CANVAS_DATA`).

## Features
- Supervises local loopback `blood_canvasd` on `127.0.0.1:29985` (never `0.0.0.0`).
- Owner-authenticated same-origin HTTP proxy at `/x/ruddir.canvas/api/*`.
- Native Pi agent tools: `get_basic_info`, `create_artboard`, `write_html`, `update_styles`, `get_jsx`, `finish_working_on_nodes`, `undo`.
- The canvas pane:
  - **Canvas:** dot grid; wheel pans, pinch or Ctrl+wheel zooms at the pointer, Space or middle mouse drags, ⌘0 fits, ⌘Z / ⇧⌘Z undo and redo. The jump bar shows from two artboards on.
  - **Artboards:** drag by the header (16 px snap), resize at the right, bottom or corner (snaps to device sizes), Alt for no snapping. Desktop / Tablet / iPhone, double-click to rename, Duplicate, Delete with undo. Double-click a page to use it, Escape to leave.
  - **Inspector:** HTML and CSS (Apply, ⌘S), JSX with Copy, and the `:root` tokens, live on every artboard.
  - **Import:** a live page, an editable snapshot or a local HTML file. A site that refuses to be framed says so in the form.
  - **Agents:** coral frame and "Agent editing…" on what an agent changes, until it calls `finish_working_on_nodes` or someone clears it.

## Why it is built this way
- Editable artboards load the plugin's own empty page (`/x/ruddir.canvas/frame`, `frame-page.ts`) and the pane writes into it. A `srcdoc` frame takes over Pi's page policy, whose `style-src` blocks every inline style. No script ever runs in them.
- Live pages need `frame-src https: http:` in Pi's page policy (`server.ts`). It holds for the whole Pi page.
- The pane's root carries `data-main-foot` and `flex: 1`: a side pane has only a least height, so `height: 100%` is 0 there and hides every artboard.

## Check
`node --test` here, and `pi-roam plugin check .`
