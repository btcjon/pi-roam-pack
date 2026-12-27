import {
	arr,
	bool,
	type IdOf,
	int,
	method,
	obj,
	oneOf,
	opt,
	PI_WORKSPACE,
	participant,
	Session,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { MESSAGE_MAX } from "./helpers.ts";
import { messages } from "./messages.ts";
import { connectorsPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const ConnectorsView = connectorsPlugin.view("bots");

export const BotId = oneOf("grok_bot", "muse", "dot", "duet", "hermes");
export type BotIdValue = Static<typeof BotId>;

export const Transport = oneOf("mcp_oauth_webhook", "muse_vault_poll", "mcp_oauth_events", "mcp_oauth_hybrid");
export type TransportValue = Static<typeof Transport>;

export const ExternalBot = obj({
	id: BotId,
	name: str({ min: 1, max: 80 }),
	transport: Transport,
	enabled: bool(),
	/** Whether a reply starts a turn of the bound session's agent; off, it is only placed in the transcript. */
	wakeAgent: bool(),
	/** The session replies are mirrored into. */
	sessionId: opt(str({ max: 120 })),
	bridgeOrigin: str({ max: 200 }),
	/** The three health dots, each as last proven by a dispatch or a reply. */
	paired: bool(),
	outboundWake: bool(),
	liveReturnMirror: bool(),
	consecutiveFailures: int({ min: 0 }),
	/** Set while the circuit is open or half open (its cooldown over, not yet proven): ISO time. */
	circuitOpenUntil: opt(str()),
	lastInboundAt: opt(str()),
	lastOutboundAt: opt(str()),
	lastError: opt(str({ max: 300 })),
});
export type ExternalBotValue = Static<typeof ExternalBot>;

/** Which secrets the server has, never the secrets. */
export const BridgeSetup = obj({ tokenConfigured: bool(), webhookConfigured: bool() });

export const DispatchInput = obj({
	botId: BotId,
	message: str({ min: 1, max: MESSAGE_MAX }),
	/** Binds the bot to this session first, so its reply is mirrored there. */
	sessionId: opt(SessionId),
});

export const DispatchResult = obj({
	status: oneOf("sent", "unconfigured", "disabled", "circuit_open", "failed"),
	detail: str({ max: 400 }),
	assignmentId: opt(str({ max: 120 })),
	bot: ExternalBot,
});
export type DispatchResultValue = Static<typeof DispatchResult>;

// One for the whole Pi (no `make`): the webhook has one address, so there is one set of bots behind it.
export const ConnectorsKind = connectorsPlugin.thing("hub", {
	version: 1,
	state: {
		bots: arr(ExternalBot),
		setup: BridgeSetup,
	},
	methods: {
		dispatch: method(DispatchInput, DispatchResult),
		/** Without a `sessionId` the bot is unbound. */
		bindSession: method(obj({ botId: BotId, sessionId: opt(SessionId) }), ExternalBot),
		toggleBot: method(obj({ botId: BotId, enabled: bool(), wakeAgent: opt(bool()) }), ExternalBot),
		resetCircuit: method(obj({ botId: BotId }), ExternalBot),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["bots", "setup"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "dispatch", "bindSession", "toggleBot", "resetCircuit"],
			atLeast: participant,
		},
	},
	seed: { name: "External Bots", input: {} },
});

export type ConnectorsId = IdOf<typeof ConnectorsKind>;
export const ConnectorsId = str<ConnectorsId>();

/** Every session the reader sees, the last used first: what a bot can be bound to. */
export const BindableSessions = connectorsPlugin.selection("sessions", {
	kinds: [SessionWorkspace],
	depth: "everything",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
export const SESSIONS_FROM = PI_WORKSPACE;

/** A mirrored reply or outbound send in a transcript. `placed`: it came without a turn, so no sender line is drawn above it. */
export type ExternalReplyData = {
	name: string;
	title: string | null;
	text: string;
	placed: boolean;
	direction?: "inbound" | "outbound";
};
export const ExternalReply = connectorsPlugin.entry<ExternalReplyData>("reply");

/**
 * Places a reply or outbound send in session `session`'s main conversation without starting a turn, for the server
 * alone: the agent reads it with its next input. (`SessionControl.send` always starts one.)
 */
export const ReplyMirror = connectorsPlugin.remote("mirror", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		place: method(
			obj({
				name: str({ min: 1, max: 80 }),
				title: opt(str({ max: 200 })),
				text: str({ min: 1 }),
				requestId: str({ min: 1, max: 200 }),
				direction: opt(oneOf("inbound", "outbound")),
			}),
		),
	},
});
