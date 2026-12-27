# Ruddir Tab Copy

Right-click a pane tab to copy from it:

| Row | Copies |
| --- | --- |
| ID | Chat: the session ID. A thing: its ID. A subagent: its conversation ID. Anything else: the pane ID (`side:pi.files.pane`) |
| Path | An open file: its full path. Anything else: the address that opens the tab, without the host |
| Link | The same address with the host |
| Title | The tab's label |

**Share to Ruddir Sites**, on a widget's or document's tab, publishes it and copies its public address (`ruddir-sites`).

**Close options…** opens Pi Roam's own tab menu (Close, Close others…), which has no place for more items. A long press
on touch still opens that one directly.

## Left sidebar sessions

Session rows in Pi Roam's left sidebar (pinned, recent, or inside a folder/workspace) get the matching four copy actions
natively through `CodingRailActions` (orders 70–73, between Share/Disable here and Settings) in right-click, `⋯`,
`Shift+F10`/`ContextMenu`, and the phone `⋯` sheet, without replacing Pi Roam's own row menu. Clicking any item reuses
`target.ts`'s `copyables()` and shows the same `✓ Copied` / `Couldn’t copy` toast.

`messages.ts` holds the sidebar menu labels, `target.ts` works out the values, `web.tsx` draws the tab menu and
registers the sidebar actions. Test: `node --test ~/.config/pi/tests/ruddir-tab-copy.test.mjs`.
