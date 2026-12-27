// A session's live call, outside React: the composer's button and pill and the Live Voice pane all show and steer the
// same one. The page has one call at a time; it ends when nothing shows its controls any more.

import {
	canInterrupt,
	FLAT_LEVELS,
	levelOf,
	levelsWith,
	livePhase,
	QUIET,
	turnAfter,
	type VoicePhase,
	type VoiceTurn,
} from "./call-state.ts";
import {
	buildRealtimeSessionConfig,
	resultForVoice,
	VOICE_ROUTES,
	type VoiceDelegateResponse,
	type VoiceSessionResponse,
	type VoiceSettings,
	type VoiceTranscriptRole,
} from "./contract.ts";

export type TranscriptRow = {
	readonly id: string;
	readonly role: VoiceTranscriptRole;
	readonly text: string;
	readonly at: number;
};

/** Why a call failed or stumbled: the names of its messages, or words from the server or provider. */
export type CallError = {
	readonly title:
		| "insecureOriginTitle"
		| "micDeniedTitle"
		| "micMissingTitle"
		| "connectionLostTitle"
		| "startFailedTitle"
		| "providerErrorTitle";
	readonly body?: "insecureOriginBody" | "micDeniedBody" | "micMissingBody" | "connectionLostBody";
	readonly detail?: string;
};

export type CallSnapshot = {
	readonly phase: VoicePhase;
	/** The conversation the call was started in; it hears the call's requests. */
	readonly conversation: string | undefined;
	readonly muted: boolean;
	/** Whether the agent works on a request of the call. */
	readonly working: boolean;
	readonly provider: string | null;
	readonly error: CallError | null;
	readonly rows: readonly TranscriptRow[];
};

type RealtimeEvent = {
	readonly type?: string;
	readonly delta?: string;
	readonly transcript?: string;
	readonly call_id?: string;
	readonly name?: string;
	readonly arguments?: string;
	readonly error?: { readonly message?: string; readonly code?: string };
	readonly response?: {
		readonly status?: string;
		readonly status_details?: { readonly error?: { readonly message?: string } };
	};
};

export type AuthHeaders = (extra?: Record<string, string>) => Record<string, string>;

const IDLE: CallSnapshot = {
	phase: "idle",
	conversation: undefined,
	muted: false,
	working: false,
	provider: null,
	error: null,
	rows: [],
};
const MAX_ROWS = 60;
const POLL_INTERVAL_MS = 2_000;
/** Idle polls without a new answer after which a task counts as ended without one (stopped or failed). */
const IDLE_POLLS_MAX = 15;
const LEVEL_INTERVAL_MS = 80;
/** How long a call outlives the last surface with its controls: a remount or a plugin reload, not a walk away. */
const UNSEEN_MS = 2_000;

export function isSecureVoiceContext(): boolean {
	if (typeof window === "undefined") return false;
	if (window.isSecureContext) return true;
	const host = window.location.hostname;
	return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

/** A value its readers follow (`useSyncExternalStore`). */
class Followed<T> {
	#value: T;
	readonly #followers = new Set<() => void>();
	constructor(value: T) {
		this.#value = value;
	}
	readonly read = (): T => this.#value;
	readonly subscribe = (changed: () => void): (() => void) => {
		this.#followers.add(changed);
		return () => this.#followers.delete(changed);
	};
	set(next: T): void {
		if (Object.is(next, this.#value)) return;
		this.#value = next;
		for (const changed of [...this.#followers]) changed();
	}
}

const calls = new Map<string, VoiceCall>();

/** The call of `session`, idle until started: one per session for the page's life. */
export function voiceCall(session: string, headers: AuthHeaders): VoiceCall {
	let call = calls.get(session);
	if (call === undefined) {
		call = new VoiceCall(session, headers);
		calls.set(session, call);
	}
	return call;
}

export class VoiceCall {
	readonly state = new Followed<CallSnapshot>(IDLE);
	/** The latest levels of who speaks, oldest first: apart from `state`, as they change many times a second. */
	readonly levels = new Followed<readonly number[]>(FLAT_LEVELS);
	readonly #session: string;
	readonly #headers: AuthHeaders;

	#pc: RTCPeerConnection | undefined;
	#dc: RTCDataChannel | undefined;
	#stream: MediaStream | undefined;
	#audio: HTMLAudioElement | undefined;
	#audioCtx: AudioContext | undefined;
	#micMeter: AnalyserNode | undefined;
	#voiceMeter: AnalyserNode | undefined;
	#levelTimer: ReturnType<typeof setInterval> | undefined;
	#pollTimer: ReturnType<typeof setInterval> | undefined;
	#unseenTimer: ReturnType<typeof setTimeout> | undefined;
	#surfaces = 0;

	/** Counts calls: what an ended call still had under way finds another number and stops. */
	#number = 0;
	#connected = false;
	#turn: VoiceTurn = QUIET;
	/** Whether another response waits for the end of the one under way: the provider refuses two at once. */
	#respondNext = false;
	#callId: string | undefined;
	#draft = "";
	#instructions: string | undefined;
	/** The model and voice the server started the call with: a `session.update` with others would change them. */
	#settings: Pick<VoiceSettings, "model" | "voice"> | undefined;
	#lastAnswerAt = 0;
	#idlePolls = 0;

	constructor(session: string, headers: AuthHeaders) {
		this.#session = session;
		this.#headers = headers;
	}

	get active(): boolean {
		const { phase } = this.state.read();
		return phase !== "idle" && phase !== "offline";
	}

	/** Counts a surface showing the call's controls, until what it answers is called. */
	show(): () => void {
		this.#surfaces += 1;
		clearTimeout(this.#unseenTimer);
		let shown = true;
		return () => {
			if (!shown) return;
			shown = false;
			this.#surfaces -= 1;
			if (this.#surfaces > 0) return;
			// The microphone never stays on where nobody can see or end the call.
			this.#unseenTimer = setTimeout(() => {
				if (this.active) this.end();
			}, UNSEEN_MS);
		};
	}

	async start(conversation: string | undefined): Promise<void> {
		if (this.active) return;
		for (const other of calls.values()) if (other !== this && other.active) other.end();
		this.#release();
		const call = this.#number;
		this.#patch({ phase: "starting", conversation, error: null });
		if (!isSecureVoiceContext()) return this.#fail({ title: "insecureOriginTitle", body: "insecureOriginBody" });
		if (!navigator.mediaDevices?.getUserMedia) return this.#fail({ title: "micMissingTitle", body: "micMissingBody" });

		// Made in the press itself, before anything is awaited: browsers let sound play from there.
		this.#prepareSound();
		let stream: MediaStream;
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
			});
		} catch (error) {
			if (call !== this.#number) return;
			const denied = error instanceof DOMException && error.name === "NotAllowedError";
			return this.#fail(
				denied
					? { title: "micDeniedTitle", body: "micDeniedBody" }
					: { title: "micMissingTitle", body: "micMissingBody" },
			);
		}
		// Ended while the browser asked for the microphone: it goes off again.
		if (call !== this.#number) {
			for (const track of stream.getTracks()) track.stop();
			return;
		}
		this.#stream = stream;
		// Muted while the browser asked.
		for (const track of stream.getAudioTracks()) track.enabled = !this.state.read().muted;
		this.#micMeter = this.#meter(stream);

		try {
			const pc = new RTCPeerConnection();
			this.#pc = pc;
			for (const track of stream.getTracks()) pc.addTrack(track, stream);
			pc.ontrack = (event) => {
				const voice = event.streams[0];
				if (call !== this.#number || !voice || !this.#audio) return;
				this.#audio.srcObject = voice;
				void this.#audio.play().catch(() => undefined);
				this.#voiceMeter = this.#meter(voice);
			};
			pc.onconnectionstatechange = () => {
				if (call !== this.#number) return;
				if (pc.connectionState === "failed" || pc.connectionState === "disconnected")
					this.#fail({ title: "connectionLostTitle", body: "connectionLostBody" });
			};
			const dc = pc.createDataChannel("oai-events");
			this.#dc = dc;
			dc.onmessage = (message) => {
				if (call !== this.#number || typeof message.data !== "string") return;
				let event: RealtimeEvent;
				try {
					event = JSON.parse(message.data) as RealtimeEvent;
				} catch {
					return;
				}
				this.#take(event);
			};

			const offer = await pc.createOffer();
			await pc.setLocalDescription(offer);
			if (!offer.sdp) throw new Error("The browser made no call offer.");
			const res = await fetch(VOICE_ROUTES.session, {
				method: "POST",
				headers: this.#headers({ "Content-Type": "application/json" }),
				credentials: "same-origin",
				body: JSON.stringify({ sdp: offer.sdp, sessionId: this.#session, conversation }),
			});
			if (!res.ok) {
				const refusal = (await res.json().catch(() => undefined)) as { readonly message?: string } | undefined;
				throw new Error(refusal?.message ?? `Voice session failed (${res.status}).`);
			}
			const answer = (await res.json()) as VoiceSessionResponse;
			if (call !== this.#number) return;
			this.#callId = answer.callId;
			this.#instructions = answer.instructions;
			this.#settings = { model: answer.model, voice: answer.voice };
			await pc.setRemoteDescription({ type: "answer", sdp: answer.sdp });
			if (call !== this.#number) return;
			this.#connected = true;
			this.#patch({ provider: answer.provider });
			this.#rephase();
			this.#say("system", `Connected via ${answer.provider} (${answer.model})`);
		} catch (error) {
			if (call !== this.#number) return;
			this.#fail({
				title: "startFailedTitle",
				detail: error instanceof Error ? error.message : "The connection could not be set up.",
			});
		}
	}

	/** Ends the call, or puts a failed one away. */
	end(): void {
		const was = this.active;
		this.#release();
		this.#patch({ phase: "idle", error: null });
		if (was) this.#say("system", "Voice call ended.");
	}

	toggleMute(): void {
		if (!this.active) return;
		const muted = !this.state.read().muted;
		for (const track of this.#stream?.getAudioTracks() ?? []) track.enabled = !muted;
		this.#patch({ muted });
		this.#rephase();
	}

	/** Stops what the voice says or is about to say; a task of the agent goes on. */
	interrupt(): void {
		if (!canInterrupt(this.state.read().phase)) return;
		if (this.#turn.responding) this.#send({ type: "response.cancel" });
		this.#send({ type: "output_audio_buffer.clear" });
		this.#draft = "";
		// The provider still says when the response is over.
		this.#turn = { ...this.#turn, drafting: false, playing: false };
		this.#rephase();
	}

	async stopAgent(): Promise<void> {
		const call = this.#number;
		const res = await this.#delegate({ action: "cancel_agent" }).catch(() => undefined);
		if (call !== this.#number) return;
		if (!res?.ok) return this.#say("tool", "The task could not be stopped.");
		this.#taskOver();
		this.#say("tool", "Agent stop requested.");
	}

	#patch(change: Partial<CallSnapshot>): void {
		this.state.set({ ...this.state.read(), ...change });
	}

	#rephase(): void {
		if (!this.#connected) return;
		const phase = livePhase(this.#turn, this.state.read().muted);
		if (phase !== this.state.read().phase) this.#patch({ phase });
	}

	#fail(error: CallError): void {
		// The microphone goes off with the call.
		this.#release();
		this.#patch({ phase: "offline", error });
	}

	/** Lets go of everything a call holds. */
	#release(): void {
		this.#number += 1;
		this.#connected = false;
		this.#turn = QUIET;
		this.#respondNext = false;
		this.#callId = undefined;
		this.#draft = "";
		this.#instructions = undefined;
		this.#settings = undefined;
		this.#stopPolling();
		clearInterval(this.#levelTimer);
		this.#levelTimer = undefined;
		this.#dc?.close();
		this.#dc = undefined;
		this.#pc?.close();
		this.#pc = undefined;
		for (const track of this.#stream?.getTracks() ?? []) track.stop();
		this.#stream = undefined;
		void this.#audioCtx?.close().catch(() => undefined);
		this.#audioCtx = undefined;
		this.#micMeter = undefined;
		this.#voiceMeter = undefined;
		if (this.#audio) {
			this.#audio.srcObject = null;
			this.#audio.remove();
			this.#audio = undefined;
		}
		this.levels.set(FLAT_LEVELS);
		this.#patch({ muted: false, working: false, provider: null });
	}

	#prepareSound(): void {
		const audio = document.createElement("audio");
		audio.autoplay = true;
		audio.hidden = true;
		document.body.append(audio);
		this.#audio = audio;
		if (typeof AudioContext === "undefined") return;
		this.#audioCtx = new AudioContext();
		void this.#audioCtx.resume().catch(() => undefined);
		const data = new Uint8Array(128);
		this.#levelTimer = setInterval(() => {
			const { phase } = this.state.read();
			const meter = phase === "speaking" ? this.#voiceMeter : phase === "listening" ? this.#micMeter : undefined;
			let level = 0;
			if (meter) {
				meter.getByteFrequencyData(data);
				level = levelOf(data);
			}
			this.levels.set(levelsWith(this.levels.read(), level));
		}, LEVEL_INTERVAL_MS);
	}

	#meter(stream: MediaStream): AnalyserNode | undefined {
		if (!this.#audioCtx) return undefined;
		const analyser = this.#audioCtx.createAnalyser();
		analyser.fftSize = 256;
		this.#audioCtx.createMediaStreamSource(stream).connect(analyser);
		return analyser;
	}

	#say(role: VoiceTranscriptRole, text: string, logRemote = false): void {
		const clean = text.trim();
		if (!clean) return;
		const at = Date.now();
		const row = { id: `${at}-${Math.random().toString(36).slice(2, 7)}`, role, text: clean, at };
		this.#patch({ rows: [...this.state.read().rows, row].slice(-MAX_ROWS) });
		if (logRemote) void this.#delegate({ action: "log_transcript", role, text: clean }).catch(() => undefined);
	}

	#send(payload: Record<string, unknown>): void {
		if (this.#dc?.readyState === "open") this.#dc.send(JSON.stringify(payload));
	}

	#respond(): void {
		if (this.#turn.responding) this.#respondNext = true;
		else this.#send({ type: "response.create" });
	}

	#delegate(body: Record<string, unknown>): Promise<Response> {
		return fetch(VOICE_ROUTES.delegate, {
			method: "POST",
			headers: this.#headers({ "Content-Type": "application/json" }),
			credentials: "same-origin",
			body: JSON.stringify({ sessionId: this.#session, conversation: this.state.read().conversation, ...body }),
		});
	}

	#take(event: RealtimeEvent): void {
		this.#turn = turnAfter(this.#turn, event.type);
		switch (event.type) {
			case "session.created":
				this.#send({
					type: "session.update",
					session: buildRealtimeSessionConfig(this.#instructions, this.#settings),
				});
				break;
			case "conversation.item.input_audio_transcription.completed":
				if (event.transcript) this.#say("user", event.transcript, true);
				break;
			case "response.created":
				if (this.state.read().error !== null) this.#patch({ error: null });
				break;
			case "response.output_audio_transcript.delta":
			case "response.audio_transcript.delta":
				this.#draft += event.delta ?? "";
				break;
			case "response.output_audio_transcript.done":
			case "response.audio_transcript.done": {
				const text = event.transcript ?? this.#draft;
				this.#draft = "";
				if (text) this.#say("voice", text, true);
				break;
			}
			case "response.done":
				if (event.response?.status === "failed") this.#stumble(event.response.status_details?.error?.message);
				if (this.#respondNext) {
					this.#respondNext = false;
					this.#respond();
				}
				break;
			case "response.function_call_arguments.done":
				void this.#tool(event);
				break;
			case "error":
				// An interruption that came just after the response ended: nothing went wrong.
				if (event.error?.code !== "response_cancel_not_active") this.#stumble(event.error?.message);
				break;
		}
		this.#rephase();
	}

	/** The provider refused something and the call goes on. */
	#stumble(message: string | undefined): void {
		if (!message) return;
		this.#say("system", message);
		this.#patch({ error: { title: "providerErrorTitle", detail: message } });
	}

	#stopPolling(): void {
		clearInterval(this.#pollTimer);
		this.#pollTimer = undefined;
	}

	#taskOver(): void {
		this.#stopPolling();
		this.#patch({ working: false });
	}

	/** Hands `text` to the voice as an input to say. */
	#handBack(text: string): void {
		this.#send({
			type: "conversation.item.create",
			item: { type: "message", role: "user", content: [{ type: "input_text", text }] },
		});
		this.#respond();
	}

	async #poll(): Promise<void> {
		const call = this.#number;
		try {
			const res = await this.#delegate({ action: "poll_answer" });
			if (!res.ok) return;
			const data = (await res.json()) as VoiceDelegateResponse;
			if (data.action !== "poll_answer" || call !== this.#number || !this.state.read().working) return;
			if (data.state !== "idle") {
				this.#idlePolls = 0;
				return;
			}
			if (data.at && data.at > this.#lastAnswerAt && data.spokenText) {
				this.#lastAnswerAt = data.at;
				this.#taskOver();
				this.#say("tool", `Agent replied: ${data.spokenText}`);
				this.#handBack(resultForVoice(data.spokenText));
				return;
			}
			this.#idlePolls += 1;
			if (this.#idlePolls < IDLE_POLLS_MAX) return;
			this.#taskOver();
			this.#say("tool", "The task ended without an answer.");
			this.#handBack(
				"[Status, not from the user. Say briefly that the task ended without an answer and offer to try again.]",
			);
		} catch {
			// The next poll tries again.
		}
	}

	async #tool({ call_id: callId, name, arguments: given }: RealtimeEvent): Promise<void> {
		if (!callId || !name) return;
		let args: Record<string, unknown> = {};
		try {
			if (given) args = JSON.parse(given) as Record<string, unknown>;
		} catch {
			// Nothing asked, answered below.
		}
		const call = this.#number;
		const hand = async (body: Record<string, unknown>): Promise<VoiceDelegateResponse | undefined> => {
			try {
				const res = await this.#delegate({ callId: this.#callId, ...body });
				return res.ok ? ((await res.json()) as VoiceDelegateResponse) : undefined;
			} catch {
				return undefined;
			}
		};

		let output = "Unsupported tool.";
		if (name === "ask_agent" || name === "steer_agent") {
			const asking = name === "ask_agent";
			const words = asking ? args.request : args.message;
			const text = typeof words === "string" ? words.trim() : "";
			if (text) {
				this.#say("tool", `${asking ? "Delegating" : "Steering"}: ${text}`);
				const wasWorking = this.state.read().working;
				this.#patch({ working: true });
				const data = await hand({ action: name, [asking ? "request" : "message"]: text });
				if (call !== this.#number) return;
				if (data?.action === "ask_agent" || data?.action === "steer_agent") {
					// The server's clock, as the answers' times are.
					this.#lastAnswerAt = data.at;
					this.#idlePolls = 0;
					this.#patch({ working: true });
					this.#pollTimer ??= setInterval(() => void this.#poll(), POLL_INTERVAL_MS);
					output = asking
						? "Started; nothing is finished yet. Restate the task in one short sentence, at most twelve words."
						: "The running task was changed. Confirm it in one short sentence, at most twelve words.";
				} else {
					if (!wasWorking) this.#taskOver();
					output = asking ? "The task could not be started." : "The task could not be changed.";
				}
			} else output = "Nothing was asked. Ask the user what they need.";
		} else if (name === "cancel_agent") {
			this.#say("tool", "Stopping active agent turn…");
			const data = await hand({ action: "cancel_agent" });
			if (call !== this.#number) return;
			if (data?.action === "cancel_agent") {
				this.#taskOver();
				output = data.stopped ? "The task was stopped." : "No task was running.";
			} else output = "The task could not be stopped.";
		}
		this.#send({
			type: "conversation.item.create",
			item: { type: "function_call_output", call_id: callId, output },
		});
		this.#respond();
	}
}
