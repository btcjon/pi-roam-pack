# External Bots

Grok Bot, Meta Muse, Dot, Duet and External Hermes in Pi Roam, through `https://bridge.example.com`.

- **Sending** (`dispatch`, or the field on a bot's card): `POST /v1/tenant/dispatch` on the bridge, with the server's
  `RUDDIR_BRIDGE_TOKEN`. Without one nothing is sent and the answer says so. It leaves this Pi for another company's bot,
  so agents get approval first (Rule 2).
- **Circuit breaker:** after 3 failures in a row, sends to that bot are refused for 15 minutes. Then one send is let
  through: it closes the circuit or opens it again. **Reset circuit** clears it at once.
- **Replies:** the bridge posts to `https://pi.example.com/x/ruddir-connectors/webhook`. A request needs the bridge's
  signature (`X-OpenBot-Timestamp`, `X-OpenBot-Delivery-Id`, `X-OpenBot-Signature`), or the secret itself in
  `x-ruddir-webhook-secret` or `Authorization: Bearer` with a `deliveryId` in the body or `x-ruddir-delivery-id`. Each
  delivery id is placed once (the last 500 are kept).
- **No model use:** a reply is written into the bound session's transcript without starting a turn; the agent reads it,
  marked as untrusted outside content, with its next input. **Replies wake the agent** (off by default) starts a turn.
- **Health dots** say what traffic has proven: a send the bridge took (`Paired`), a bot it woke (`Outbound wake`), a reply
  placed in the session bound now (`Live mirror`).
- **Setup guide** (on each card, with `Setup: 2/4` until all four are done): choose the session, give the server its bridge
  token, pair the bot and paste its standing rule, send a test ping. Its rules and prompts are in `setup.ts`.

The webhook secret is `RUDDIR_BRIDGE_WEBHOOK_SECRET`, else `~/.config/pi/ruddir-webhook.secret`. Both secrets are read when
the server loads the plugin and never leave it. `RUDDIR_BRIDGE_ORIGIN` names another bridge (https, or http on loopback).
Pairing a bot, and giving the bridge this webhook's address and secret, happens on the bridge.

`node --test ~/.config/pi/tests/ruddir-connectors.test.mjs` runs the rules; `test/server.test.ts` runs a real server with a
stand-in bridge, `test/page.test.tsx` the page in jsdom (they need `@earendil-works/pi-roam` in a `node_modules` above them, the page also a JSX loader).
