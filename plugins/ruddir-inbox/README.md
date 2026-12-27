# Needs Me

The Inbox as one feed. Every request waiting for you is a full card with its own plugin's form (a Rule 2 card's Approve,
Decline and Ask a question, a question's choices, an access request), so answering takes no detail pane. History has what was
settled, newest first; press a row to see it in full. **Classic Inbox** opens Pi Roam's own.

## Nothing moves under a press

Approve and Decline act at once, so a card on screen keeps its place. A settled card stays, as high as it was; a newer
request waits behind the bar's **1 new**, an older one goes below. The bar's press, a press on **Waiting** or opening the
page again sets the list in order. `press.ts` guards the buttons as well: a press counts only if it began on that same button and the
button had been still for 400 ms (scrolling by hand excepted). Otherwise, and while a request is being read again, the card
asks for the press again. The keyboard always counts. `ruddir-approvals` has the same file for its own buttons, so they are guarded in the chat and the Inbox too; Pi Roam's
own cards are guarded in Needs Me only.

## Questions

Agents ask with `ruddir__inbox__feed__ask`, not with Pi Roam's own question tool: its answers hold a choice or words, never
both, and nobody can ask back. This one is the same card in Needs Me, the Inbox and the chat: choices (none needed), a text
box, **Ask a question** and **Send answer**. The tool returns at once; the choice and the note come to the agent as one
message from the person who answered.

**Ask a question** sends the text to the asking agent and settles nothing. An idle agent gets it as a message in its
conversation, and its reply shows on the card. A busy one (an agent behind a Rule 2 card waits for that card) is answered
for: its model reads the conversation and replies without tools, and the agent reads both afterwards. Whoever may answer the
request and read its conversation may ask back and read the exchange; nobody else. Exchanges are kept for 180 days.

`ruddir-approvals` shows the same panel through the registry `ask-back-panel` (`web-plugin.ts`). Every other request, such as
an older question of Pi Roam's own tool, gets a box for asking back below its form, in Needs Me only.

One thing, `ruddir.inbox.feed`, is seeded at Root and gives the feed its address. It stores only the exchanges: requests, their count
and who may answer come from Pi Roam's `RequestInbox` and `useRequest`, so each person sees only their own. The Inbox icon
of `ruddir-rail` opens it, and the native Inbox while this plugin is off.

- `feed.ts`: paging, which cards stay in place, who asks, and how a request ended, as plain functions.
- `ask.tsx`: the question's card, the ask-back panel, and both in the transcript.
- `desk.ts`: the exchanges and who may read and add to them. `worker.ts`, `tasks.ts`: the tool, and the two tasks that carry
  answers and questions to the agent over a restart. `words.ts`: what the agent reads.
- `web.tsx`: the page. Cards stay mounted through rereads, reconnects and the History tab, so a draft isn't lost to them.

`node --test ~/.config/pi/tests/ruddir-inbox.test.mjs` runs the rules. `test/feed.test.tsx` runs the page on Pi Roam's
page stand-ins (`node --import @earendil-works/pi-roam/v1/testing/page --test`), `test/ask.test.ts` the questions on a real
server with `ruddir-approvals` beside this folder; they need `@earendil-works/pi-roam` and `jsdom` in a `node_modules` above it.
Run page tests one file at a time, under a memory cap, and never give elements to `assert.equal`: when they differ, node
prints both with React and the whole page behind them, without end.
