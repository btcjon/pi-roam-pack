import {
	allow,
	arr,
	constant,
	defineFacet,
	deny,
	described,
	epochNow,
	forbidden,
	obj,
	opt,
	SessionId,
	str,
	until,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	SessionHarness,
	SessionSettings,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	BotId,
	BridgeSetup,
	ConnectorsId,
	ConnectorsKind,
	DispatchResult,
	ExternalBot,
	ExternalReply,
	ReplyMirror,
} from "./contract.ts";
import {
	authorLabel,
	circuitState,
	escaped,
	MESSAGE_MAX,
	outboundForModel,
	replyForModel,
	sentAuthorLabel,
} from "./helpers.ts";
import { connectorsPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	thingTools(self, ConnectorsKind, {
		description:
			"External Bots (Grok Bot, Meta Muse, Dot, Duet, External Hermes) through bridge.example.com: see their health, send them a task, and choose the session their replies appear in.",
		tools: () => [listTool(), dispatchTool(), bindSessionTool(), resetCircuitTool()],
	});

	host.serve(
		ReplyMirror,
		(_params, _principal, _admitted, own) => {
			const harness = own.registry(SessionHarness);
			const settings = own.registry(SessionSettings);
			return {
				place: async ({ name, title, text, requestId, direction }, ctx) => {
					const open = (await until(harness, (value) => value !== undefined, ctx))!;
					const known = await until(settings, (value) => value !== undefined, ctx);
					// Even a write without a turn can resume the session's own work, which needs its parts.
					await open.ready(ctx);
					if (open.closing || !known?.known || known.ended) {
						throw forbidden("ruddir-connectors: this session's work ended");
					}
					const conversation = await open.durable.conversation(conversationId(known.main), ctx);
					if (conversation === undefined) throw new Error("ruddir-connectors: the session has no main conversation");
					const outbound = direction === "outbound";
					// The sender block every input starts with (the system prompt says how to read it).
					const sender = `<sender kind="plugin" plugin="${connectorsPlugin.name}" name="${escaped(
						outbound ? sentAuthorLabel(name) : authorLabel(name),
					)}"/>`;
					const content = `${sender}\n${
						outbound ? outboundForModel(name, text) : replyForModel(name, title === undefined ? { text } : { title, text })
					}`;
					await conversation.commit(async (tx) => {
						if ((await tx.submissionByRequest(conversation.id, requestId)) !== undefined) return;
						await conversation.admit(tx, {
							type: "write",
							requestId,
							entry: {
								kind: ExternalReply.kind,
								data: outbound
									? { name, title: title ?? null, text, placed: true, direction: "outbound" }
									: { name, title: title ?? null, text, placed: true },
								model: [{ role: "user", content, timestamp: epochNow() }],
							},
						});
					}, ctx);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("ruddir-connectors: the server only")),
		},
	);
});

const Hub = described(ConnectorsId, "The External Bots thing's id.");

function listTool() {
	return defineTool({
		name: "list",
		description:
			"Lists the five external bots with their three health dots (`paired`, `outboundWake`, `liveReturnMirror`), bound session, last error and circuit (`open`: sends are refused until `circuitOpenUntil`), and whether the server has a bridge token and webhook secret.",
		parameters: obj({ hub: Hub }),
		structuredOutputSchema: obj({
			bots: arr(obj({ bot: ExternalBot, circuit: str() })),
			setup: BridgeSetup,
		}),
		replay: "safe",
		execute: async ({ hub }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const { bots, setup } = await getThingWith(ConnectorsKind, hub, "read", ctx);
					const now = Date.now();
					return {
						bots: bots.value.map((bot) => ({ bot, circuit: circuitState(bot, now) })),
						setup: setup.value,
					};
				}, context),
			),
	});
}

function dispatchTool() {
	return defineTool({
		name: "dispatch",
		description:
			"Sends a message to an external bot through bridge.example.com. It LEAVES this Pi for another company's bot: get Owner's approval first (`ruddir__approvals__gate__ask`, naming the bot), and never include secrets or family, faith, health, finance or client matters. The answer's `status` says whether it was `sent`; a reply comes later, into the bot's bound session. After 3 failures in a row sends to that bot are refused for 15 minutes.",
		parameters: obj({
			hub: Hub,
			botId: BotId,
			message: str({ min: 1, max: MESSAGE_MAX }),
			sessionId: opt(described(SessionId, "Binds the bot to this session first, so its replies appear there.")),
		}),
		structuredOutputSchema: DispatchResult,
		execute: async ({ hub, botId, message, sessionId }, _api, context) =>
			answered(
				await chord(
					async (ctx) =>
						(await getThingWith(ConnectorsKind, hub, "write", ctx)).dispatch(
							{ botId, message, ...(sessionId === undefined ? {} : { sessionId }) },
							ctx,
						),
					context,
				),
			),
	});
}

function bindSessionTool() {
	return defineTool({
		name: "bind-session",
		description: "Sets the session an external bot's replies appear in. Without `sessionId` the bot is unbound.",
		parameters: obj({ hub: Hub, botId: BotId, sessionId: opt(SessionId) }),
		structuredOutputSchema: obj({ bot: ExternalBot }),
		execute: async ({ hub, botId, sessionId }, _api, context) =>
			answered({
				bot: await chord(
					async (ctx) =>
						(await getThingWith(ConnectorsKind, hub, "write", ctx)).bindSession(
							{ botId, ...(sessionId === undefined ? {} : { sessionId }) },
							ctx,
						),
					context,
				),
			}),
	});
}

function resetCircuitTool() {
	return defineTool({
		name: "reset-circuit",
		description: "Clears an external bot's failures, so sends to it are tried again at once.",
		parameters: obj({ hub: Hub, botId: BotId }),
		structuredOutputSchema: obj({ bot: ExternalBot }),
		execute: async ({ hub, botId }, _api, context) =>
			answered({
				bot: await chord(
					async (ctx) => (await getThingWith(ConnectorsKind, hub, "write", ctx)).resetCircuit({ botId }, ctx),
					context,
				),
			}),
	});
}
