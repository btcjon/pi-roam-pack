import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { pluginFile } from "@earendil-works/chord/plugins";
import {
	checkValue,
	contribute,
	type Ctx,
	defineFacet,
	isChordError,
	type JsonValue,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	SessionId,
	ThingsList,
	until,
	uuidv7,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	callerKey,
	Http,
	type HttpRequest,
	type HttpResponse,
	OneThing,
	OwnerAccess,
	ServerRuntime,
	SessionAccess,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { CockpitKind } from "../ruddir-cockpit/contract.ts";
import { WorkBoardKind } from "../ruddir-work/contract.ts";
import { WorldKind } from "../ruddir-world/contract.ts";
import { clipResponse } from "./clips.ts";
import {
	buildRealtimeSessionConfig,
	callProvider,
	CODEX_REALTIME_CALLS_URL,
	DEFAULT_VOICE_SETTINGS,
	DELEGATE_ACTIONS,
	type DelegateAction,
	detectProvidersFromSources,
	extractCodexAuthInfo,
	formatVoiceContext,
	MAX_SDP_LENGTH,
	MAX_TRANSCRIPT_LOG,
	modelOf,
	OPENAI_REALTIME_CALLS_URL,
	sanitizeTranscriptText,
	SDP_TIMEOUT_MS,
	spokenReply,
	usesOpenAIApiBase,
	validateSdp,
	VOICE_NAMES,
	VOICE_ROUTES,
	type VoiceContextSources,
	type VoiceDelegateResponse,
	voiceInstructions,
	type VoiceName,
	voiceSenderName,
	type VoiceSessionResponse,
	type VoiceSettings,
	type VoiceStatusResponse,
	type VoiceTranscriptEntry,
	type VoiceTranscriptRole,
} from "./contract.ts";
import { type VoiceId, VoiceKind, VoiceSettingsSchema } from "./own.ts";
import { voicePlugin } from "./plugin.ts";

const Settings = voicePlugin.thingValue(VoiceKind, "settings", {
	version: 2,
	schema: VoiceSettingsSchema,
	empty: DEFAULT_VOICE_SETTINGS,
	migrate: (old, from) => {
		if (from === 1 && old && typeof old === "object" && !Array.isArray(old)) {
			const prev = old as Partial<VoiceSettings>;
			return {
				...DEFAULT_VOICE_SETTINGS,
				...(prev.provider !== undefined ? { provider: prev.provider } : {}),
				...(prev.voice !== undefined ? { voice: prev.voice } : {}),
				...(prev.model !== undefined ? { model: prev.model } : {}),
				...(prev.includeContext !== undefined ? { includeContext: prev.includeContext } : {}),
			};
		}
		return DEFAULT_VOICE_SETTINGS;
	},
});

const FALLBACK_STATUSES = new Set([400, 401, 403, 429]);
const CONVERSATION_KEY_RE = /^[1-9][0-9]{0,19}$/u;
const MAX_JSON_BODY = 128 * 1024;
const ALLOWED_ROLES = new Set<VoiceTranscriptRole>(["user", "voice", "tool", "system"]);

const transcriptLogs = new Map<string, VoiceTranscriptEntry[]>();

type AuthCredentialResult = {
	readonly codexAccess?: string;
	readonly codexAccountId?: string;
	readonly openAiApiKey?: string;
};

type ExchangeResult =
	| { readonly ok: true; readonly provider: "codex-live" | "openai-live"; readonly sdp: string }
	| { readonly ok: false; readonly status: number; readonly message: string };

function codexAuthPath(): string {
	return join(homedir(), ".codex", "auth.json");
}

async function readCodexAuthRaw(): Promise<string | null> {
	try {
		return await readFile(codexAuthPath(), "utf8");
	} catch {
		return null;
	}
}

function nonEmpty(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

function readCredentialsFromRaw(raw: string | null): AuthCredentialResult {
	const envApiKey = usesOpenAIApiBase(process.env.OPENAI_BASE_URL)
		? nonEmpty(process.env.OPENAI_API_KEY)
		: undefined;
	if (!raw) return envApiKey ? { openAiApiKey: envApiKey } : {};

	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return envApiKey ? { openAiApiKey: envApiKey } : {};
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		return envApiKey ? { openAiApiKey: envApiKey } : {};
	}
	const root = parsed as Record<string, unknown>;
	const info = extractCodexAuthInfo(raw);
	const tokens =
		nonEmpty(root.auth_mode) === "chatgpt" &&
		root.tokens &&
		typeof root.tokens === "object" &&
		!Array.isArray(root.tokens)
			? (root.tokens as Record<string, unknown>)
			: null;
	const codexAccess = info.hasCodexAccess ? nonEmpty(tokens?.access_token) : undefined;
	const openAiApiKey = envApiKey ?? info.apiKey;
	return {
		...(codexAccess ? { codexAccess } : {}),
		...(info.accountId ? { codexAccountId: info.accountId } : {}),
		...(openAiApiKey ? { openAiApiKey } : {}),
	};
}

async function requireOwner(
	ctx: Ctx,
): Promise<{ readonly ok: true; readonly principal: Extract<PiRoamPrincipal, { kind: "person" }> } | { readonly ok: false; readonly response: HttpResponse }> {
	const principal = ctx.principal as PiRoamPrincipal | undefined;
	if (principal?.kind !== "person") {
		return {
			ok: false,
			response: {
				kind: "json",
				status: 403,
				value: { ok: false, error: "owner_only", message: "Voice endpoints are restricted to the Pi owner." },
			},
		};
	}
	const access = await ctx.get(OwnerAccess, { callerKey: callerKey(principal) });
	try {
		if (!access.owner.value) {
			return {
				ok: false,
				response: {
					kind: "json",
					status: 403,
					value: { ok: false, error: "owner_only", message: "Voice endpoints are restricted to the Pi owner." },
				},
			};
		}
		return { ok: true, principal };
	} finally {
		access.release();
	}
}

async function readLimitedText(response: Response, limit: number): Promise<string> {
	if (!response.body) return "";
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			const next = await reader.read();
			if (next.done) break;
			total += next.value.byteLength;
			if (total > limit) throw new Error("upstream_body_too_large");
			chunks.push(next.value);
		}
		return Buffer.concat(chunks).toString("utf8");
	} finally {
		reader.releaseLock();
	}
}

async function requestRealtimeAnswer(
	url: string,
	credential: string,
	body: string | FormData,
	headers: Record<string, string>,
	signal: AbortSignal,
): Promise<{ readonly ok: true; readonly sdp: string } | { readonly ok: false; readonly status: number; readonly retryable: boolean }> {
	const response = await fetch(url, {
		method: "POST",
		redirect: "error",
		headers: {
			...headers,
			Authorization: `Bearer ${credential}`,
		},
		body,
		signal,
	});
	if (!response.ok) {
		await response.body?.cancel().catch(() => undefined);
		const retryable = FALLBACK_STATUSES.has(response.status);
		return { ok: false, status: retryable ? 409 : 502, retryable };
	}
	const text = await readLimitedText(response, MAX_SDP_LENGTH);
	const checked = validateSdp(text);
	if (!checked.ok) return { ok: false, status: 502, retryable: false };
	return { ok: true, sdp: checked.sdp };
}

async function exchangeRealtimeOffer(
	sdp: string,
	requested: "auto" | "codex-live" | "openai-live",
	sessionConfig: Record<string, unknown>,
): Promise<ExchangeResult> {
	const raw = await readCodexAuthRaw();
	const creds = readCredentialsFromRaw(raw);
	const signal = AbortSignal.timeout(SDP_TIMEOUT_MS);

	try {
		if (requested !== "openai-live" && creds.codexAccess) {
			const headers: Record<string, string> = {
				"Content-Type": "application/json",
				...(creds.codexAccountId ? { "ChatGPT-Account-ID": creds.codexAccountId } : {}),
			};
			const codexAttempt = await requestRealtimeAnswer(
				CODEX_REALTIME_CALLS_URL,
				creds.codexAccess,
				JSON.stringify({ sdp, session: sessionConfig }),
				headers,
				signal,
			);
			if (codexAttempt.ok) {
				return { ok: true, provider: "codex-live", sdp: codexAttempt.sdp };
			}
			if (requested === "codex-live" || !creds.openAiApiKey || !codexAttempt.retryable) {
				return {
					ok: false,
					status: codexAttempt.status,
					message: "Codex Realtime rejected the voice call offer.",
				};
			}
		}

		if (requested === "codex-live" || !creds.openAiApiKey) {
			return {
				ok: false,
				status: 503,
				message: "No WebRTC voice provider credentials are available on this host.",
			};
		}

		const form = new FormData();
		form.set("sdp", sdp);
		form.set("session", JSON.stringify(sessionConfig));
		const apiAttempt = await requestRealtimeAnswer(
			OPENAI_REALTIME_CALLS_URL,
			creds.openAiApiKey,
			form,
			{},
			signal,
		);
		if (!apiAttempt.ok) {
			return {
				ok: false,
				status: apiAttempt.status,
				message: "OpenAI Realtime rejected the voice call offer.",
			};
		}
		return { ok: true, provider: "openai-live", sdp: apiAttempt.sdp };
	} catch {
		return {
			ok: false,
			status: signal.aborted ? 504 : 502,
			message: signal.aborted ? "Voice provider timed out." : "Voice provider request failed.",
		};
	}
}

function asObject(value: JsonValue): Record<string, JsonValue> | null {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, JsonValue>)
		: null;
}

function parseConversationKey(value: unknown): ConversationKey | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	if (!CONVERSATION_KEY_RE.test(trimmed)) return undefined;
	return trimmed as ConversationKey;
}

function parseAction(value: unknown): DelegateAction | undefined {
	if (typeof value !== "string") return undefined;
	return (DELEGATE_ACTIONS as readonly string[]).includes(value) ? (value as DelegateAction) : undefined;
}

function appendTranscript(sessionId: string, entry: VoiceTranscriptEntry): number {
	const existing = transcriptLogs.get(sessionId) ?? [];
	existing.push(entry);
	if (existing.length > MAX_TRANSCRIPT_LOG) {
		existing.splice(0, existing.length - MAX_TRANSCRIPT_LOG);
	}
	transcriptLogs.set(sessionId, existing);
	return existing.length;
}

async function handleStatus(asServer: AsServer, ctx: Ctx): Promise<HttpResponse> {
	const auth = await requireOwner(ctx);
	if (!auth.ok) return auth.response;
	const codexAuthJson = await readCodexAuthRaw();
	const status: VoiceStatusResponse = {
		...detectProvidersFromSources({ codexAuthJson, env: process.env }),
		selectedProvider: (await savedSettings(asServer, ctx)).provider,
	};
	return {
		kind: "json",
		value: status as unknown as JsonValue,
		headers: { "Cache-Control": "no-store" },
	};
}

/** The server's own scope: what runs in it acts as the server. */
type AsServer = <T>(run: (root: Ctx<PiRoamPrincipal>) => Promise<T>, ctx: Parameters<typeof withAbortSignal>[1]) => Promise<T>;

/** Longest the call's start waits for its context: past it, the call starts without what is missing. */
const CONTEXT_TIMEOUT_MS = 2_000;
/** The same for its settings. */
const SETTINGS_TIMEOUT_MS = 2_000;

/** A signal that aborts in `ms`, and a promise that rejects then. */
function deadline(ms: number): { readonly signal: AbortSignal; readonly late: Promise<never> } {
	const signal = AbortSignal.timeout(ms);
	const late = new Promise<never>((_, reject) => {
		signal.addEventListener("abort", () => reject(new Error("timed out")), { once: true });
	});
	late.catch(() => undefined);
	return { signal, late };
}

/**
 * The Live Voice thing's settings, read as the owner. Unreadable in time, a call still starts, on the defaults but
 * without the context snapshot: the owner may have turned that off.
 */
async function savedSettings(asServer: AsServer, owner: Ctx): Promise<VoiceSettings> {
	const { signal, late } = deadline(SETTINGS_TIMEOUT_MS);
	const ctx = withAbortSignal(signal, owner);
	const read = async () => {
		const at = await asServer(async (server) => {
			const one = await server.get(OneThing, { kind: VoiceKind.name });
			return {
				workspace: await (await server.get(Things, {})).pi({}, server),
				thing: (await until(one.thing, (now) => now !== "", server)) as VoiceId,
			};
		}, ctx);
		const voice = await owner.get(VoiceKind.contract, at);
		try {
			if (voice.settings === undefined) throw new Error("Live Voice may not be read");
			return await until(voice.settings, (now) => now !== undefined, ctx);
		} finally {
			voice.release();
		}
	};
	try {
		return await Promise.race([read(), late]);
	} catch (error) {
		console.warn("ruddir.voice: a call starts without its saved settings:", String(error));
		return { ...DEFAULT_VOICE_SETTINGS, includeContext: false };
	}
}

/**
 * The snapshot a call starts with, read from the Work board, Memory & World and Cockpit that live at Root, as the
 * owner. A part that can't be read in time is left out: context never keeps a call from starting.
 */
async function voiceContext(asServer: AsServer, owner: Ctx): Promise<string> {
	const { signal, late } = deadline(CONTEXT_TIMEOUT_MS);
	const ctx = withAbortSignal(signal, owner);
	const root = asServer(async (server) => (await server.get(Things, {})).pi({}, server), ctx);
	// Its failure is each part's own below; with no part waiting for it, nobody's.
	root.catch(() => undefined);
	/** The id of the thing of `kind` that lives at Root. */
	const atRoot = async (kind: string) => {
		const things = await owner.get(ThingsList, { workspace: PI_WORKSPACE, kind: kind as never, from: "" });
		try {
			const list = await until(things.list, (now) => now !== undefined, ctx);
			const row = list.rows.findLast((each) => !each.hidden && each.letIn);
			if (row === undefined) throw new Error(`no ${kind} at Root`);
			return { workspace: await root, thing: row.thing as never };
		} finally {
			things.release();
		}
	};
	const readWork = async (): Promise<VoiceContextSources> => {
		const board = await owner.get(WorkBoardKind.contract, await atRoot(WorkBoardKind.name));
		try {
			if (board.items === undefined) throw new Error("the Work board may not be read");
			return { work: await until(board.items, (now) => now !== undefined, ctx) };
		} finally {
			board.release();
		}
	};
	const readWorld = async (): Promise<VoiceContextSources> => {
		const brain = await owner.get(WorldKind.contract, await atRoot(WorldKind.name));
		try {
			if (brain.entries === undefined) throw new Error("Memory & World may not be read");
			return { world: await until(brain.entries, (now) => now !== undefined, ctx) };
		} finally {
			brain.release();
		}
	};
	const readCockpit = async (): Promise<VoiceContextSources> => {
		const hub = await owner.get(CockpitKind.contract, await atRoot(CockpitKind.name));
		try {
			if (hub.burnGuard === undefined || hub.hostStats === undefined) throw new Error("Cockpit may not be read");
			const guard = await until(hub.burnGuard, (now) => now !== undefined, ctx);
			return { burnMode: guard.mode, host: await hub.hostStats({}, ctx) };
		} finally {
			hub.release();
		}
	};
	const read = await Promise.allSettled([readWork(), readWorld(), readCockpit()].map((part) => Promise.race([part, late])));
	let sources: VoiceContextSources = {};
	for (const part of read) {
		if (part.status === "fulfilled") sources = { ...sources, ...part.value };
		else console.warn("ruddir.voice: a call starts without part of its context:", String(part.reason));
	}
	return formatVoiceContext(sources);
}

async function handleSession(asServer: AsServer, request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	const auth = await requireOwner(ctx);
	if (!auth.ok) return auth.response;

	const rawBody = await request.json(MAX_JSON_BODY);
	const body = asObject(rawBody);
	if (!body) {
		return { kind: "json", status: 400, value: { ok: false, error: "invalid_body", message: "Expected JSON object." } };
	}

	const sdpCheck = validateSdp(body.sdp);
	if (!sdpCheck.ok) {
		return { kind: "json", status: 400, value: { ok: false, error: "invalid_sdp", message: sdpCheck.reason } };
	}

	const settings = await savedSettings(asServer, ctx);
	const voiceOverride =
		typeof body.voice === "string" && (VOICE_NAMES as readonly string[]).includes(body.voice)
			? (body.voice as VoiceName)
			: undefined;
	const modelOverride = typeof body.model === "string" ? modelOf(body.model) : undefined;
	const effectiveSettings: VoiceSettings = {
		...settings,
		...(voiceOverride ? { voice: voiceOverride } : {}),
		...(modelOverride ? { model: modelOverride } : {}),
	};
	const provider = callProvider(body.provider, effectiveSettings);
	if (provider === "gemini-live") {
		return {
			kind: "json",
			status: 501,
			value: {
				ok: false,
				error: "provider_unsupported",
				message: "Gemini Live calls aren't supported yet. Choose another provider in Live Voice settings.",
			},
			headers: { "Cache-Control": "no-store" },
		};
	}

	const instructions = voiceInstructions(effectiveSettings.includeContext ? await voiceContext(asServer, ctx) : "");
	const sessionConfig = buildRealtimeSessionConfig(instructions, effectiveSettings);
	const result = await exchangeRealtimeOffer(sdpCheck.sdp, provider, sessionConfig);
	if (!result.ok) {
		return {
			kind: "json",
			status: result.status,
			value: { ok: false, error: "exchange_failed", message: result.message },
			headers: { "Cache-Control": "no-store" },
		};
	}

	const response: VoiceSessionResponse = {
		ok: true,
		callId: `voice-${uuidv7()}`,
		provider: result.provider,
		model: effectiveSettings.model,
		voice: effectiveSettings.voice,
		transport: "webrtc",
		sdp: result.sdp,
		instructions,
	};
	return {
		kind: "json",
		value: response as unknown as JsonValue,
		headers: { "Cache-Control": "no-store" },
	};
}

/** The tick on the session's agent each action needs, as the page's own composer and Stop do. */
const ACTION_TICK = { ask_agent: "send", steer_agent: "send", cancel_agent: "stop", poll_answer: "read" } as const;

async function mayAct(
	session: SessionId,
	principal: Extract<PiRoamPrincipal, { kind: "person" }>,
	tick: string,
	ctx: Ctx,
): Promise<boolean> {
	const access = await ctx.get(SessionAccess, { session, callerKey: callerKey(principal) });
	try {
		return (await until(access.answer, (now) => now !== undefined, ctx))?.ticks.includes(tick) === true;
	} finally {
		access.release();
	}
}

async function handleDelegate(asServer: AsServer, request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	const auth = await requireOwner(ctx);
	if (!auth.ok) return auth.response;

	const rawBody = await request.json(MAX_JSON_BODY);
	const body = asObject(rawBody);
	if (!body) {
		return { kind: "json", status: 400, value: { ok: false, error: "invalid_body", message: "Expected JSON object." } };
	}

	const action = parseAction(body.action);
	if (!action) {
		return { kind: "json", status: 400, value: { ok: false, error: "invalid_action", message: "Unsupported delegate action." } };
	}

	const sessionRaw = nonEmpty(body.sessionId);
	if (!sessionRaw || checkValue(SessionId, sessionRaw) !== undefined) {
		return { kind: "json", status: 400, value: { ok: false, error: "invalid_session", message: "Valid sessionId is required." } };
	}
	const session = sessionRaw as SessionId;
	const conversation = parseConversationKey(body.conversation);

	if (action === "log_transcript") {
		const roleRaw = nonEmpty(body.role) as VoiceTranscriptRole | undefined;
		const textRaw = nonEmpty(body.text);
		if (!roleRaw || !ALLOWED_ROLES.has(roleRaw) || !textRaw) {
			return {
				kind: "json",
				status: 400,
				value: { ok: false, error: "invalid_transcript", message: "role and text are required." },
			};
		}
		const count = appendTranscript(session, {
			role: roleRaw,
			text: sanitizeTranscriptText(textRaw),
			at: Date.now(),
		});
		const response: VoiceDelegateResponse = { ok: true, action: "log_transcript", count };
		return { kind: "json", value: response as unknown as JsonValue, headers: { "Cache-Control": "no-store" } };
	}

	try {
		if (!(await mayAct(session, auth.principal, ACTION_TICK[action], ctx))) {
			return { kind: "json", status: 403, value: { ok: false, error: "forbidden", message: "Not allowed for this session." } };
		}
		// Only the server reaches a session's control; whom it acts for was decided above.
		return await asServer(async (root): Promise<HttpResponse> => {
			const control = await root.get(SessionControl, { session });
			const author = {
				kind: "person" as const,
				person: auth.principal.person,
				name: voiceSenderName(auth.principal.name),
			};

			if (action === "ask_agent") {
				const text = nonEmpty(body.request);
				if (!text) {
					return { kind: "json", status: 400, value: { ok: false, error: "missing_request", message: "request is required." } };
				}
				const at = Date.now();
				const requestId = `voice:${nonEmpty(body.callId) ?? uuidv7()}:${uuidv7()}`;
				await control.send(
					{
						...(conversation ? { conversation } : {}),
						text: sanitizeTranscriptText(text),
						author,
						requestId,
						whenBusy: "followUp",
					},
					root,
				);
				appendTranscript(session, { role: "tool", text: `Queued: ${sanitizeTranscriptText(text)}`, at: Date.now() });
				const response: VoiceDelegateResponse = {
					ok: true,
					action: "ask_agent",
					requestId,
					status: "queued",
					at,
				};
				return { kind: "json", value: response as unknown as JsonValue, headers: { "Cache-Control": "no-store" } };
			}

			if (action === "steer_agent") {
				const text = nonEmpty(body.message);
				if (!text) {
					return { kind: "json", status: 400, value: { ok: false, error: "missing_message", message: "message is required." } };
				}
				const at = Date.now();
				const requestId = `voice:steer:${nonEmpty(body.callId) ?? uuidv7()}:${uuidv7()}`;
				await control.send(
					{
						...(conversation ? { conversation } : {}),
						text: sanitizeTranscriptText(text),
						author,
						requestId,
						whenBusy: "steer",
					},
					root,
				);
				appendTranscript(session, { role: "tool", text: `Steered: ${sanitizeTranscriptText(text)}`, at: Date.now() });
				const response: VoiceDelegateResponse = {
					ok: true,
					action: "steer_agent",
					requestId,
					status: "steered",
					at,
				};
				return { kind: "json", value: response as unknown as JsonValue, headers: { "Cache-Control": "no-store" } };
			}

			if (action === "cancel_agent") {
				const stopped = await control.stop(conversation ? { conversation } : {}, root);
				appendTranscript(session, { role: "tool", text: stopped.stopped ? "Agent stopped" : "No active turn", at: Date.now() });
				const response: VoiceDelegateResponse = {
					ok: true,
					action: "cancel_agent",
					stopped: stopped.stopped,
				};
				return { kind: "json", value: response as unknown as JsonValue, headers: { "Cache-Control": "no-store" } };
			}

			// poll_answer
			const answer = await control.answer({ ...(conversation ? { conversation } : {}), entries: 12 }, root);
			const latest = answer.answers.length > 0 ? answer.answers[answer.answers.length - 1] : null;
			const latestText = latest ? latest.text : null;
			const response: VoiceDelegateResponse = {
				ok: true,
				action: "poll_answer",
				state: answer.state,
				latestText,
				spokenText: latestText ? spokenReply(latestText) : null,
				at: latest ? latest.at : null,
			};
			return { kind: "json", value: response as unknown as JsonValue, headers: { "Cache-Control": "no-store" } };
		}, ctx);
	} catch (error) {
		if (isChordError(error) && error.code === "forbidden") {
			return { kind: "json", status: 403, value: { ok: false, error: "forbidden", message: "Not allowed for this session." } };
		}
		return { kind: "json", status: 500, value: { ok: false, error: "delegate_failed", message: "Failed to delegate to session." } };
	}
}

export default defineFacet((host) => {
	thingServer(host, VoiceKind, {
		values: [Settings],
		implement: ({ thing, self }) => {
			const settings = Settings.at(self, thing);
			return {
				settings: () => settings.value,
				set: (change, ctx) => settings.update((now) => ({ ...now, ...change }), ctx),
			};
		},
	});
	contribute(host, voicePlugin.id("routes"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const asServer: AsServer = (run, ctx) => runtime.value.host.root(run, ctx);
		self.contribute(Http, {
			routes: {
				[`GET ${VOICE_ROUTES.status}`]: { handler: (_request, ctx) => handleStatus(asServer, ctx) },
				[`POST ${VOICE_ROUTES.session}`]: { handler: (request, ctx) => handleSession(asServer, request, ctx) },
				[`POST ${VOICE_ROUTES.delegate}`]: { handler: (request, ctx) => handleDelegate(asServer, request, ctx) },
				[`GET ${VOICE_ROUTES.clip}`]: {
					public: true,
					handler: (request) => clipResponse(request.params.clip, pluginFile("clips")),
				},
			},
		});
	});
});
