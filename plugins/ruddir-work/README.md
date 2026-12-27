# Ruddir Work Tracker

Active-first Work board in Pi Roam with a live pipeline progress bar, RSI self-improvement metrics, Bolder Ideas collector, independent Reviewer Verdict forms, Tester real-try proof, and code-mode agent tools.

## Brain, Live, Board

- **The deck** (`deck.tsx`, above the Brain and Live): Pi's requests that wait for Owner, one card at a time, answered in
  place with the forms of the plugins that ask. Swipe, ‹ ›, arrow keys; 1–9 picks a choice and never sends or approves.
  Cards are small here only (`deck.module.css`): details folded, long words cut, with "Show all" for every one.
  Nothing waiting: no deck. Work Only shows no request's words, only that one waits.
- **Live** (`live-view.tsx`): the chats and background agents that work now, with what they do and since when; what was
  busy in the last three days; the projects that are going. A press opens the chat, or the agent beside it; the project's
  name leads to its node. `server.ts` reads each chat's row and, for at most 32 chats that work or did in three days, its
  agent thing (`AgentKind`: `conversations`, `subagents`), which starts no worker. `pulse.ts` puts it all through the lens.
  Offload tasks are such subagents once they start: one that waits in Offload's queue is only in its worker and can't show.
- **All | Active** in the Brain: Active lists only what is worked on or changed in three days, the live first (`active.tsx`,
  `activeNodes`). A press on a node goes back to All with it in the middle.
- **Move to…** in a node's thread puts it under another realm or area (`setParent`): a private place gives its zone, to what
  is below too; a stricter zone of the node's own stays. The mode `moving` reads "Active".
- **Ask Mia…** in a node's thread (`ask.tsx`) sends one line into Mia's chat as the reader's own message, led by
  `[MyBrain · name (slug)]`: through that chat's `AgentConversation.submit`, as Enter there would. Mia's chat is the
  one below Root named "Mia" (`miaOf`, as in the rail). Without one, or without Send in it, there is no field. The chat
  icon beside the middle node's pin opens the same line in a window (`AskMiaButton`), which closes once it is sent.
- **Connections** in the graph show an icon for their kind; words and note come at the pointer, a tap or the keyboard.
- **A right-click** on any node in the Brain copies `[MyBrain · name (slug)]` and says so for 1.8 s; "Copy ID" in a node's
  thread does the same for touch. A node is what carries `data-copy-node`; `copy.ts` falls back where the clipboard is shut.
- **Assets** on a node (`assets`): where its Notion page, repo, live address, card and files are, for agents in one
  `list-projects`; a folded row in its thread. `upsert-project` replaces the list. Locked cards keep none, and Work Only
  leaves out each one whose label or target names something hidden.
- **The deck** follows each open card's own request, so one answered in a chat leaves at once; the list of all is read
  anew behind it (`useWaiting`), which can take Pi seconds.
- **Pins**: × on a pin takes it off; Pin / Unpin stands at the node in the middle and in its thread.
- **Brain**: from 600 px of its own width a graph of all projects (`@xyflow/react`), lines being the projects' own
  `links`. Dragged places are kept in this browser. Narrower, one project and its nearest neighbours (`plex.tsx`).
- **Ghost jumps** (`jumps.ts`): up to three connections the node in the middle of the Brain could have, from shared people,
  shared neighbours and words. Only there, never as a list of their own. The server puts every node through the lens and
  takes out locked ones before it compares any. Keep makes a real edge; × hides the pair until the two have clearly more
  in common (four more shared people, neighbours or words).
- **A project's thread** opens from either, and the chosen project stays chosen between them. Its mode is changed here,
  with undo.
- **Board** (the icon in the header) is the Work board as it was.

Nothing is made up: what can't be read is said to be so, and a private project shows its name alone. A request from a
chat that isn't known to be an open project's shows without its words. `model.ts` holds the rules, `live.tsx` what is
read live, `workspace.tsx` the page.

`@xyflow/react` is a dependency: run `npm install` in this folder before an apply, Pi Roam never does.

`test/model.test.ts` runs on plain node, `test/workspace-page.test.tsx` in a real browser (one file at a time, capped).

## Opening it beside the chat

While a session shows, a plain click (or Enter) on Work in the coding sidebar or in `ruddir.rail` opens the board in the
session's side area, or focuses its tab there. Anywhere else, with a modifier key or another mouse button, and for any
other link to the board, the link opens the full page as always.

Opening the pane is Pi Roam's own API (`sidePart`, `useSessionSide().open`). Taking the click is a workaround: a plugin
can't say how its thing's row opens, so `open-beside.ts` listens on the page's root element and prevents the click before
Pi Roam's link listener on the document sees it. It knows the links by `data-coding-thing` (the board's id) and
`data-ruddir-rail-item="work"`; if an update renames them, Work opens as a full page again.
