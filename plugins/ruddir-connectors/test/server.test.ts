// External Bots on a real server and session worker, with a stand-in bridge: what leaves, what comes back, and that a
// mirrored reply starts no turn.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	until,
} from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner,
	type PagePerson,
	ROOT_CONVERSATION,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { type ConnectorsId, ConnectorsKind, ExternalReply } from "../contract.ts";
import { signBody } from "../webhook-auth.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SECRET = "test-webhook-secret";

let bridgeStatus = 201;
const sentToBridge: { readonly auth: string | undefined; readonly body: unknown }[] = [];
const bridge = createServer(async (request, response) => {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(chunk as Buffer);
	sentToBridge.push({ auth: request.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString()) });
	response.writeHead(bridgeStatus, { "content-type": "application/json" });
	response.end(JSON.stringify(bridgeStatus === 201 ? { assignmentId: "as-1", wake: { delivered: true } } : {}));
});

let t: TestServer;
let h: TestHarness;
let me: PagePerson;
let hub: ConnectorsId;
before(async () => {
	await new Promise<void>((resolve) => bridge.listen(0, "127.0.0.1", resolve));
	process.env.RUDDIR_BRIDGE_ORIGIN = `http://127.0.0.1:${(bridge.address() as AddressInfo).port}`;
	process.env.RUDDIR_BRIDGE_TOKEN = "test-token";
	process.env.RUDDIR_BRIDGE_WEBHOOK_SECRET = SECRET;
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	me = await owner(t, context);
	h = await testHarness(t, { plugins: [ROOT], settings: "agent thing" }, context);
	hub = await t.host.root(async (ctx) => {
		const one = await ctx.get(OneThing, { kind: ConnectorsKind.name });
		return (await until(one.thing, (id) => id !== "", within("External Bots", ctx))) as ConnectorsId;
	}, context);
});
after(async () => {
	await h?.close(context);
	await t?.close(context);
	bridge.close();
});

async function asOwner<T>(
	use: (ref: Reference<typeof ConnectorsKind.contract>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	const client = await t.client(me, context);
	try {
		return await client.root(
			async (ctx) => use(await ctx.get(ConnectorsKind.contract, { workspace: PI_WORKSPACE, thing: hub }), ctx),
			context,
		);
	} finally {
		await client.close(context);
	}
}

const botNow = (id: string) => asOwner(async (ref) => ref.bots!.value.find((bot) => bot.id === id)!);

const post = async (body: string, headers: Record<string, string>) => {
	const answer = await fetch(`http://127.0.0.1:${t.port}/x/ruddir-connectors/webhook`, {
		method: "POST",
		headers: { "content-type": "application/json", ...headers },
		body,
	});
	return { status: answer.status, body: (await answer.json()) as Record<string, unknown> };
};

/** Posts as the bridge does: its envelope, signed. */
const reply = (bot: string, id: string, text: string) => {
	const body = JSON.stringify({ type: "ruddir.external_bot.update", data: { bot, title: "Status", text } });
	const timestamp = String(Math.floor(Date.now() / 1000));
	return post(body, {
		"x-openbot-timestamp": timestamp,
		"x-openbot-delivery-id": id,
		"x-openbot-signature": signBody(SECRET, timestamp, id, Buffer.from(body)),
	});
};

/** The main conversation's entries as its session's own worker has them, oldest first. */
async function entries(): Promise<readonly EntryRecord[]> {
	const client = await t.client(me, context);
	try {
		return await client.root(async (ctx) => {
			const conversation = await ctx.get(AgentConversation, { session: h.session, conversation: ROOT_CONVERSATION });
			// Durable's entries, which the wire carries as `unknown`.
			return (await conversation.entries!({ order: "ascending", limit: 100 }, ctx)).items as EntryRecord[];
		}, context);
	} finally {
		await client.close(context);
	}
}

it("refuses the unsigned, and a reply for a bot without a session", async () => {
	assert.equal((await post('{"bot":"dot","text":"x","deliveryId":"d"}', {})).status, 401);
	assert.equal((await post("no json", { authorization: `Bearer ${SECRET}` })).status, 400);
	assert.deepEqual(await reply("dot", "early", "x"), { status: 409, body: { ok: false, error: "not_bound" } });
});

it("binds only sessions that are there", async () => {
	await assert.rejects(asOwner((ref, ctx) => ref.bindSession!({ botId: "dot", sessionId: "none" as SessionId }, ctx)));
	const bot = await asOwner((ref, ctx) => ref.bindSession!({ botId: "dot", sessionId: h.session }, ctx));
	assert.equal(bot.sessionId, h.session);
});

it("mirrors a signed reply once, without a turn, for the model to read later", async () => {
	const twice = await Promise.all([reply("dot", "one", "The build is green"), reply("dot", "one", "The build is green")]);
	assert.deepEqual(twice.map(({ status }) => status), [200, 200]);
	assert.deepEqual((await reply("dot", "one", "The build is green")).body, { ok: true, status: "duplicate" });

	const placed = (await entries()).filter((entry) => ExternalReply.is(entry));
	assert.equal(placed.length, 1);
	assert.deepEqual(placed[0]!.data, { name: "Dot", title: "Status", text: "The build is green", placed: true });
	assert.equal((await entries()).filter((entry) => entry.model?.[0]?.role === "assistant").length, 0);
	const bot = await botNow("dot");
	assert.deepEqual([bot.paired, bot.liveReturnMirror, bot.lastError], [true, true, undefined]);

	// What the model gets with the session's next input: from the bot, and marked as untrusted.
	const read = JSON.stringify(placed[0]!.model);
	assert.match(read, /<sender kind=.+External Bot · Dot/);
	assert.match(read, /untrusted information.+The build is green/);
});

it("starts a turn only where the bot is set to wake the agent", async () => {
	await asOwner((ref, ctx) => ref.toggleBot!({ botId: "dot", enabled: true, wakeAgent: true }, ctx));
	const answers = async () => (await entries()).filter((entry) => entry.model?.[0]?.role === "assistant").length;
	const before = await answers();
	assert.equal((await reply("dot", "two", "Wake up")).status, 200);
	const deadline = Date.now() + 10_000;
	while ((await answers()) === before && Date.now() < deadline) await new Promise((done) => setTimeout(done, 50));
	assert.equal(await answers(), before + 1);
});

it("refuses a switched-off bot's reply", async () => {
	await asOwner((ref, ctx) => ref.toggleBot!({ botId: "dot", enabled: false }, ctx));
	assert.equal((await reply("dot", "three", "x")).body.error, "disabled");
	assert.equal((await asOwner((ref, ctx) => ref.dispatch!({ botId: "dot", message: "x" }, ctx))).status, "disabled");
});

it("mirrors outbound dispatches into a bound session without starting a turn", async () => {
	await asOwner((ref, ctx) => ref.bindSession!({ botId: "grok_bot", sessionId: h.session }, ctx));
	await asOwner((ref, ctx) => ref.toggleBot!({ botId: "grok_bot", enabled: true, wakeAgent: false }, ctx));
	const assistantBefore = (await entries()).filter((entry) => entry.model?.[0]?.role === "assistant").length;
	const sent = await asOwner((ref, ctx) => ref.dispatch!({ botId: "grok_bot", message: "Ping Grok directly" }, ctx));
	assert.equal(sent.status, "sent");

	const outbound = (await entries()).filter(
		(entry) => ExternalReply.is(entry) && entry.data.direction === "outbound",
	);
	assert.equal(outbound.length, 1);
	assert.deepEqual(outbound[0]!.data, {
		name: "Grok Bot",
		title: null,
		text: "Ping Grok directly",
		placed: true,
		direction: "outbound",
	});
	assert.equal((await entries()).filter((entry) => entry.model?.[0]?.role === "assistant").length, assistantBefore);
});

it("dispatches through the bridge, pauses after three failures, and sends again once reset", async () => {
	const send = () => asOwner((ref, ctx) => ref.dispatch!({ botId: "duet", message: "hello" }, ctx));
	const sent = await send();
	assert.deepEqual([sent.status, sent.assignmentId, sent.bot.outboundWake], ["sent", "as-1", true]);
	assert.deepEqual(sentToBridge.at(-1), { auth: "Bearer test-token", body: { bot: "duet", message: "hello" } });

	bridgeStatus = 500;
	for (let n = 0; n < 3; n++) assert.equal((await send()).status, "failed");
	const asked = sentToBridge.length;
	assert.equal((await send()).status, "circuit_open");
	assert.equal(sentToBridge.length, asked);

	bridgeStatus = 201;
	await asOwner((ref, ctx) => ref.resetCircuit!({ botId: "duet" }, ctx));
	assert.equal((await send()).status, "sent");
});
