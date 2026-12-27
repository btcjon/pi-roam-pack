# Live Voice

Real-time voice calls for Pi Roam sessions, held right over the composer.

## Architecture

- **Transport:** OpenAI GPT Realtime over **WebRTC** (browser negotiates audio directly with OpenAI after a server-side SDP exchange; zero API keys or OAuth tokens ever reach the browser).
- **Call:** `voice-call.ts` holds one call per session outside React (`voiceCall(session)`), and at most one at a time on the page. Every surface below shows and steers that same call. It ends two seconds after the last surface with its controls is gone (another session opened), so the microphone never stays on unseen. `call-state.ts` turns the provider's events into its phase.
- **Composer button:** a waveform beside Send (`composerPart`, slot `controls`) starts the call, or ends the live one, without opening a pane; it glows while live, with a turning ring while a delegated task runs.
- **Voice pill:** `voice-pill.tsx` (`composerPart`, slot `below`, lifted over the field by CSS `order` in the dock): status dot, 12-bar waveform (microphone while listening, the voice while speaking), Mute, Interrupt, End, a line while the agent works and the error of a failed call. It shows in the conversation the call was started in.
- **Side pane:** `Live Voice`, opened only by the person (the side area's "+" menu): the same call with its whole transcript and Stop agent.
- **Context:** each call's instructions carry a snapshot (at most 2,400 characters) of Root's active Work items, durable Memory & World entries, Burn Guard mode and host RAM/disk. It goes to OpenAI: rows naming a private domain (Rule 3), people, and credential-like text are left out by `formatVoiceContext`.
- **Delegation:** Three function tools bridged to the active session via `SessionControl`:
  - `ask_agent(request)` — queues a follow-up turn on the active session
  - `steer_agent(message)` — steers an active running turn
  - `cancel_agent()` — stops an active running turn

## Settings

One `Live Voice` thing (`ruddir.voice.live`, `own.ts`) is seeded at Root. Its Settings apply from the next call:

- **Provider:** `auto` (Codex, then the API key), `codex-live`, `openai-live` or `gemini-live`. A named provider never falls back to another; `gemini-live` calls answer 501 until its engine exists.
- **Voice** and **Model** (default `marin`, `gpt-realtime`). The session answer carries both: a client's `session.update` must repeat them.
- **Preview:** plays the shown voice's recorded sample (`clips/<voice>.mp3`) with a plain audio element (`voice-preview.ts`). Each is that voice of `gpt-realtime` itself, recorded once from a realtime session that named it. A voice added to `VOICE_NAMES` needs its own recording, never another voice's; without one Preview says the sample couldn't be loaded.
- **Share Work and Memory context:** off, no snapshot is read or sent. When the settings can't be read, a call starts on the defaults without the snapshot.
- **Providers on this host:** whether each has credentials, from the status route. It makes no test call.

## HTTP Endpoints

All routes but the samples' require a signed-in Pi Roam **owner** (`OwnerAccess`).

- `GET /x/ruddir-voice/status` — reports provider availability booleans (`codex-live`, `openai-live`, `gemini-live`) without leaking credentials, and the provider saved in Settings (`selectedProvider`).
- `POST /x/ruddir-voice/session` — exchanges a browser/Expo WebRTC SDP offer server-side. Uses the saved settings; a `provider` in the request other than `auto` goes before the saved one. `auto` tries `~/.codex/auth.json` (`chatgpt.com/backend-api/codex/realtime/calls`) first, falls back to `OPENAI_API_KEY` (`https://api.openai.com/v1/realtime/calls`) when `OPENAI_BASE_URL` is empty or official OpenAI.
- `POST /x/ruddir-voice/delegate` — handles `ask_agent`, `steer_agent`, `cancel_agent`, `poll_answer`, and `log_transcript`.
- `GET /x/ruddir-voice/clips/<voice>.mp3` — a voice's recorded sample, public (an audio element can send no sign-in), for the names in `VOICE_NAMES` only; answers byte ranges, which WebKit needs.

These endpoints are designed to be reused directly by the planned Hybrid Expo mobile shell (`react-native-webrtc`). The session answer's `instructions` go into the client's `session.update`: a `session.update` with others replaces the snapshot. `ask_agent` and `steer_agent` answer `at`, the server's time: a `poll_answer` whose `at` is later is that request's answer. Voice turns reach the agent from "<name> (Live Voice)".

## Requirements

- **Credentials (one of):**
  - Codex OAuth login at `~/.codex/auth.json` (`auth_mode: "chatgpt"`, `tokens.access_token`)
  - `OPENAI_API_KEY` in the Pi Roam server environment
  - *(Status-detected only in MVP; WS engine not yet wired)* `GEMINI_API_KEY`
- **HTTPS for microphone:** Open Pi Roam over Tailscale Serve HTTPS (`https://primary-host.example-tailnet.ts.net:8449`) or `localhost`.

## Privacy

- No raw audio is recorded or persisted.
- Credentials stay strictly server-side and are never logged or returned.
- Transcript logs are bounded in memory (100 entries/session, 2000 chars/entry).
