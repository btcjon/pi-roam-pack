import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	arr,
	BACKGROUND_CONTEXT,
	constant,
	contribute,
	type Ctx,
	defineFacet,
	type FacetHost,
	invalid,
	method,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	SessionId,
	type Static,
	str,
	until,
	uuidv7,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	callerKey,
	Http,
	type HttpRequest,
	type HttpResponse,
	OneThing,
	ServerRuntime,
	SessionAccess,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	BotId,
	type BotIdValue,
	ConnectorsId,
	ConnectorsKind,
	DispatchInput,
	DispatchResult,
	type DispatchResultValue,
	ExternalBot,
	type ExternalBotValue,
	ExternalReply,
	ReplyMirror,
} from "./contract.ts";
import {
	afterFailure,
	authorLabel,
	circuitState,
	closeCircuit,
	dispatchToBridge,
	initialBots,
	isDeliveryId,
	outboundRequestId,
	parseReply,
	replyForModel,
	resolveBridgeOrigin,
	stripUndefinedDeep,
	WEBHOOK_PATH,
	wasDelivered,
	withDelivery,
} from "./helpers.ts";
import { messages } from "./messages.ts";
import { connectorsPlugin } from "./plugin.ts";
import { verifyWebhook } from "./webhook-auth.ts";

/** Largest webhook body read. */
const BODY_MAX = 256 * 1024;
/** How long placing a reply may take: a session's worker may have to start. */
const PLACE_TIMEOUT_MS = 30_000;

const BRIDGE_ORIGIN = resolveBridgeOrigin(process.env.RUDDIR_BRIDGE_ORIGIN);

const Bots = connectorsPlugin.thingValue(ConnectorsKind, "bots", {
	version: 1,
	schema: arr(ExternalBot),
	empty: initialBots(BRIDGE_ORIGIN),
});

/** The replies already mirrored, the newest first: a retried webhook is placed once. */
const Deliveries = connectorsPlugin.thingValue(ConnectorsKind, "deliveries", {
	version: 1,
	schema: arr(obj({ id: str({ max: 256 }), botId: BotId, at: str() })),
	empty: [],
});

const Inbound = obj({ deliveryId: str({ max: 256 }), botId: BotId, title: opt(str()), text: str() });
const InboundOutcome = oneOf("delivered", "duplicate", "disabled", "not_bound", "session_gone", "failed");
type InboundOutcome = Static<typeof InboundOutcome>;

/** The traffic of the bots of `thing`, one object for all callers and the webhook. */
const Relay = connectorsPlugin.local("relay", {
	version: 1,
	params: { thing: ConnectorsId },
	members: {
		dispatch: method(DispatchInput, DispatchResult),
		receive: method(Inbound, InboundOutcome),
	},
});

/** The bridge's bearer token and the webhook's secret: read once, kept in this process. */
function readSecrets(): { readonly token: string; readonly webhook: string } {
	const token = process.env.RUDDIR_BRIDGE_TOKEN?.trim() ?? "";
	const fromEnv = process.env.RUDDIR_BRIDGE_WEBHOOK_SECRET?.trim();
	if (fromEnv) return { token, webhook: fromEnv };
	const file = join(homedir(), ".config", "pi", "ruddir-webhook.secret");
	try {
		return { token, webhook: existsSync(file) ? readFileSync(file, "utf8").trim() : "" };
	} catch {
		return { token, webhook: "" };
	}
}

export default defineFacet((host) => {
	const secrets = readSecrets();
	serveRelay(host, secrets.token);
	serveWebhook(host, secrets.webhook);

	thingServer(host, ConnectorsKind, {
		values: [Bots, Deliveries],
		implement: ({ thing, self }) => {
			const bots = Bots.at(self, thing);
			const relay = self.get(Relay, { thing });
			const runtime = self.registry(ServerRuntime);
			const setup = constant({ tokenConfigured: secrets.token !== "", webhookConfigured: secrets.webhook !== "" });

			/** Refuses a session that is gone, and one the person asking has no access to. */
			const mustBeBindable = async (session: SessionId, asker: PiRoamPrincipal | undefined) => {
				const principal = asker?.kind === "person" ? asker : ({ kind: "server" } as const);
				if (!(await hasSession(runtime.value, session, principal))) {
					throw invalid("args", "ruddir-connectors: no such session", { message: messages.message("noSession") });
				}
			};

			return {
				bots: () => bots.value,
				setup: () => setup,
				dispatch: async (input, ctx) => {
					if (input.sessionId !== undefined) await mustBeBindable(input.sessionId, ctx.principal);
					return relay.dispatch(input, ctx);
				},
				bindSession: async ({ botId, sessionId }, ctx) => {
					if (sessionId !== undefined) await mustBeBindable(sessionId, ctx.principal);
					return change(bots, botId, (bot) => bound(bot, sessionId), ctx);
				},
				toggleBot: ({ botId, enabled, wakeAgent }, ctx) =>
					change(bots, botId, (bot) => ({ ...bot, enabled, wakeAgent: wakeAgent ?? bot.wakeAgent }), ctx),
				resetCircuit: ({ botId }, ctx) => change(bots, botId, closeCircuit, ctx),
			};
		},
	});
});

type BotsHandle = ReturnType<typeof Bots.at>;

/** Changes bot `botId` and answers it as stored. */
async function change(
	bots: BotsHandle,
	botId: BotIdValue,
	edit: (bot: ExternalBotValue) => ExternalBotValue,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<ExternalBotValue> {
	let changed: ExternalBotValue | undefined;
	await bots.update(
		(prev) =>
			stripUndefinedDeep(
				prev.map((bot) => {
					if (bot.id !== botId) return bot;
					changed = stripUndefinedDeep(edit(bot));
					return changed;
				}),
			),
		ctx,
	);
	if (changed === undefined) throw new Error(`ruddir-connectors: no bot ${botId}`);
	return changed;
}

/** `bot` mirroring into `sessionId`; another session's mirror is not proven yet. */
function bound(bot: ExternalBotValue, sessionId: SessionId | undefined): ExternalBotValue {
	if (bot.sessionId === sessionId) return bot;
	return stripUndefinedDeep({ ...bot, sessionId, liveReturnMirror: false });
}

/** Whether `session` is there, not archived, and open to `principal`. */
function hasSession(runtime: ServerRuntime, session: SessionId, principal: PiRoamPrincipal): Promise<boolean> {
	return runtime.host.root(async (root) => {
		const access = await root.get(SessionAccess, { session, callerKey: callerKey(principal) });
		try {
			return (await until(access.answer, (answer) => answer !== undefined, root)) !== null;
		} finally {
			access.release();
		}
	}, BACKGROUND_CONTEXT);
}

function serveRelay(host: FacetHost<PiRoamPrincipal>, token: string): void {
	host.serve(Relay, ({ thing }, self) => {
		const bots = Bots.at(self, thing);
		const deliveries = Deliveries.at(self, thing);
		const runtime = self.registry(ServerRuntime);
		const botOf = (botId: BotIdValue): ExternalBotValue => {
			const bot = bots.value.value.find(({ id }) => id === botId);
			if (bot === undefined) throw new Error(`ruddir-connectors: no bot ${botId}`);
			return bot;
		};
		// Traffic is recorded whatever became of the caller by then: the message has left, or the reply is placed.
		const detached = <T>(work: (root: Ctx<PiRoamPrincipal>) => Promise<T>) =>
			runtime.value.host.root(work, BACKGROUND_CONTEXT);
		const record = (botId: BotIdValue, edit: (bot: ExternalBotValue) => ExternalBotValue) =>
			detached((root) => change(bots, botId, edit, root));

		/** Places a reply: without a turn, or as an input that starts one where the bot is set to wake the agent. */
		const place = (bot: ExternalBotValue, session: SessionId, reply: Static<typeof Inbound>) => {
			const { name } = bot;
			const { title, text } = reply;
			// Its own dedupe in the session too, should the server stop before the delivery is recorded.
			const requestId = `external:${bot.id}:${createHash("sha256").update(reply.deliveryId).digest("hex")}`;
			return runtime.value.host.root(
				async (root) => {
					if (!bot.wakeAgent) {
						const mirror = await root.get(ReplyMirror, { session });
						await mirror.place({ name, text, requestId, ...(title === undefined ? {} : { title }) }, root);
						return;
					}
					const control = await root.get(SessionControl, { session });
					await control.send(
						{
							text: replyForModel(name, title === undefined ? { text } : { title, text }),
							author: { kind: "plugin", plugin: connectorsPlugin.name, name: authorLabel(name) },
							entry: { kind: ExternalReply.kind, data: { name, title: title ?? null, text, placed: false } },
							requestId,
							whenBusy: "followUp",
						},
						root,
					);
				},
				withAbortSignal(AbortSignal.timeout(PLACE_TIMEOUT_MS), BACKGROUND_CONTEXT),
			);
		};

		/** Mirrors an outbound message into the bound session's transcript without starting a turn. */
		const mirrorOutbound = async (
			bot: ExternalBotValue,
			session: SessionId,
			message: string,
			assignmentId: string | undefined,
		) => {
			if (!(await hasSession(runtime.value, session, { kind: "server" }))) return;
			const requestId = outboundRequestId(bot.id, assignmentId, uuidv7());
			await runtime.value.host.root(
				async (root) => {
					const mirror = await root.get(ReplyMirror, { session });
					await mirror.place({ name: bot.name, text: message, requestId, direction: "outbound" }, root);
				},
				withAbortSignal(AbortSignal.timeout(PLACE_TIMEOUT_MS), BACKGROUND_CONTEXT),
			);
		};

		const receive = async (reply: Static<typeof Inbound>): Promise<InboundOutcome> => {
			const { deliveryId, botId } = reply;
			if (wasDelivered(deliveries.value.value, deliveryId, botId)) return "duplicate";
			const bot = botOf(botId);
			if (!bot.enabled) return "disabled";
			const refused = async (outcome: InboundOutcome, lastError: string) => {
				await record(botId, (now) => ({ ...now, paired: true, liveReturnMirror: false, lastError }));
				return outcome;
			};
			if (bot.sessionId === undefined) return refused("not_bound", "reply_without_session");
			const session = bot.sessionId as SessionId;
			if (!(await hasSession(runtime.value, session, { kind: "server" }))) {
				return refused("session_gone", "bound_session_gone");
			}
			try {
				await place(bot, session, reply);
			} catch {
				return refused("failed", "reply_not_placed");
			}
			const at = new Date().toISOString();
			await detached((root) =>
				deliveries.update(
					(prev) => stripUndefinedDeep(withDelivery(prev, { id: deliveryId, botId, at })),
					root,
				),
			);
			await record(botId, (now) => ({
				...now,
				paired: true,
				liveReturnMirror: now.sessionId === session,
				lastInboundAt: at,
				// A failing outbound side keeps its error.
				lastError: now.consecutiveFailures > 0 ? now.lastError : undefined,
			}));
			return "delivered";
		};

		/** Replies being placed: a retry that comes meanwhile waits for the first. */
		const placing = new Map<string, Promise<InboundOutcome>>();
		return {
			receive: (reply) => {
				const key = `${reply.botId}:${reply.deliveryId}`;
				const running = placing.get(key);
				if (running !== undefined) return running;
				const started = receive(reply).finally(() => placing.delete(key));
				placing.set(key, started);
				return started;
			},

			dispatch: async ({ botId, message, sessionId }): Promise<DispatchResultValue> => {
				const bot =
					sessionId === undefined ? botOf(botId) : await record(botId, (now) => bound(now, sessionId));
				if (!bot.enabled) return { status: "disabled", detail: `${bot.name} is switched off.`, bot };
				if (token === "") {
					const detail = "Not sent: the server has no bridge token. Set RUDDIR_BRIDGE_TOKEN for the Pi's server.";
					return {
						status: "unconfigured",
						detail,
						bot: await record(botId, (now) => ({ ...now, lastError: "bridge_token_missing" })),
					};
				}
				if (circuitState(bot, Date.now()) === "open") {
					const detail = `Not sent: paused after ${bot.consecutiveFailures} failures (${bot.lastError ?? "unknown"}) until ${bot.circuitOpenUntil}. Reset the circuit to try now.`;
					return { status: "circuit_open", detail, bot };
				}
				const answer = await dispatchToBridge(fetch, { origin: BRIDGE_ORIGIN, token }, { bot: botId, message });
				if (!answer.ok) {
					const { error } = answer;
					return {
						status: "failed",
						detail: `${bot.name} did not get it (${error}).`,
						bot: await record(botId, (now) => ({
							...afterFailure(now, error, Date.now()),
							outboundWake: false,
							paired: error === "no_active_binding" ? false : now.paired,
						})),
					};
				}
				const updated = await record(botId, (now) => ({
					...closeCircuit(now),
					bridgeOrigin: BRIDGE_ORIGIN,
					paired: true,
					outboundWake: answer.woke,
					lastOutboundAt: new Date().toISOString(),
				}));
				if (updated.sessionId !== undefined) {
					try {
						await mirrorOutbound(updated, updated.sessionId as SessionId, message, answer.assignmentId);
					} catch {
						// Best-effort: the message has already left for the external bot.
					}
				}
				return stripUndefinedDeep({
					status: "sent" as const,
					detail: answer.woke
						? `Sent to ${bot.name}.`
						: `The bridge took it, but could not wake ${bot.name}: it reads it when it next checks its mailbox.`,
					assignmentId: answer.assignmentId,
					bot: updated,
				});
			},
		};
	});
}

/** The status a caller gets: the bridge retries a 5xx and gives up on a 4xx. */
const STATUS: Readonly<Record<InboundOutcome, number>> = {
	delivered: 200,
	duplicate: 200,
	disabled: 409,
	not_bound: 409,
	session_gone: 409,
	failed: 503,
};

function serveWebhook(host: FacetHost<PiRoamPrincipal>, secret: string): void {
	contribute(host, connectorsPlugin.id("webhook"), (self) => {
		const one = self.get(OneThing, { kind: ConnectorsKind.name });
		const runtime = self.registry(ServerRuntime);
		self.contribute(Http, {
			routes: {
				[`POST ${WEBHOOK_PATH}`]: {
					// No sign-in: the shared secret or the bridge's signature is what lets a request in.
					public: true,
					crossSite: true,
					handler: async (request) => {
						const body = await bytesOf(request);
						const auth = verifyWebhook(secret, request.headers, body, Date.now());
						if (!auth.ok) return json(401, { ok: false, error: "unauthorized" });
						let payload: unknown;
						try {
							payload = JSON.parse(body.toString("utf8"));
						} catch {
							return json(400, { ok: false, error: "invalid_json" });
						}
						const reply = parseReply(payload);
						if (reply === "ignored") return json(200, { ok: true, status: "ignored" });
						const deliveryId = auth.deliveryId ?? (payload as { deliveryId?: unknown } | null)?.deliveryId;
						if (reply === "invalid" || !isDeliveryId(deliveryId)) {
							return json(400, { ok: false, error: reply === "invalid" ? "invalid_payload" : "invalid_delivery_id" });
						}
						const thing = one.thing.value as ConnectorsId | "";
						if (thing === "") return json(503, { ok: false, error: "not_ready" });
						const outcome = await runtime.value.host.root(async (root) => {
							const relay = await root.get(Relay, { thing });
							try {
								return await relay.receive({ deliveryId, ...reply }, root);
							} finally {
								relay.release();
							}
						}, BACKGROUND_CONTEXT);
						const status = STATUS[outcome];
						return json(status, status === 200 ? { ok: true, status: outcome } : { ok: false, error: outcome });
					},
				},
			},
		});
	});
}

async function bytesOf(request: HttpRequest): Promise<Buffer> {
	const chunks: Uint8Array[] = [];
	for await (const chunk of request.body(BODY_MAX)) chunks.push(chunk);
	return Buffer.concat(chunks);
}

function json(status: number, value: { ok: boolean; status?: string; error?: string }): HttpResponse {
	return { kind: "json", status, value };
}
