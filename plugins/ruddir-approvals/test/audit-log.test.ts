// The audit log on a real server with a real session worker and the test model: what the owner decides in the Inbox is
// recorded once, with no secret.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { type GateId, GateKind } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const TOKEN = `ghp_${"a1B2".repeat(9)}`;

let t: TestServer;
let folder: string;
let owner: PagePerson;
let home: WorkspaceId;

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "approvals-audit-"));
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	home = await place("Home", false);
});
afterEach(async () => {
	await t?.close(context);
	await rm(folder, { recursive: true, force: true });
});

const asServer = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => t.host.root(fn, context);

async function asOwner<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const client = await t.client(owner, context);
	try {
		return await client.root(fn, context);
	} finally {
		await client.close(context);
	}
}

const by = () => ({ kind: "person", person: owner.person }) as const;

async function place(name: string, closed: boolean): Promise<WorkspaceId> {
	const made = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const input = { folder: ids.folder(folder) };
		return (await makeWorkspace(things, Project, { workspace: pi, name, input, by: by() }, ctx)).workspace;
	});
	if (closed)
		await asOwner(async (ctx) => {
			const { Workspace } = await import("@earendil-works/pi-roam/v1");
			const held = await ctx.get(Workspace, { workspace: made });
			await withTicks(held, "share")!.setPrivate({ private: true }, ctx);
		});
	return made;
}

/** A session in `workspace` whose model asks for approval of `summary`, then answers "Done.". */
async function asking(summary: string, workspace = home): Promise<SessionId> {
	const input = { category: "send", summary, recommendation: "approve", recommendationNote: "Fine.", reversible: true };
	const code = `return await tools.ruddir__approvals__gate__ask(${JSON.stringify(input)});`;
	const provider = await testModelProvider(
		t,
		{ workspace, by: owner, script: [callAnswer("codemode", { code }), "Done."] },
		context,
	);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const session = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = await makeWorkspace(things, SessionWorkspace, { workspace, name: "S", input: { model }, by: by() }, ctx);
		return sessionOf(made.workspace);
	});
	await asOwner(async (ctx) => {
		const feed = await mainOf(session, ctx);
		await withTicks(feed, "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});
	return session;
}

async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** Waits until `session`'s agent is done. */
const done = (session: SessionId) =>
	asOwner(async (ctx) => {
		const read = withTicks(await mainOf(session, ctx), "read")!;
		const isDone = (view: unknown) =>
			(view as ConversationView | null)?.entries.some(
				(entry) => entry.kind === "pi.assistant" && JSON.stringify(entry.model).includes("Done."),
			) ?? false;
		await until(read.view, isDone, within("the answer", ctx));
	});

/** Waits for the next approval in the owner's Inbox. */
const asked = () =>
	asOwner(async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		const watching = await inbox.revision.watch(ctx);
		try {
			for (;;) {
				const revision = inbox.revision.value;
				const [row] = (await inbox.actionablePage({ limit: 10 }, ctx)).rows;
				if (row !== undefined) return row.request;
				await until(inbox.revision, (now) => now !== revision, within("the request", ctx));
			}
		} finally {
			await watching.stop();
		}
	});

const log = () =>
	asServer(async (ctx) => {
		const { thing } = await ctx.get(OneThing, { kind: GateKind.name });
		const gate = (await until(thing, (id) => id !== "", within("the gate", ctx))) as GateId;
		const held = await ctx.get(GateKind.contract, { workspace: PI_WORKSPACE, thing: gate });
		return withTicks(held, "read")!.queryAudit({}, ctx);
	});

it("records an approval and a decline, once each, without their secrets", async () => {
	const first = await asking(`Send the report with ${TOKEN}`);
	const request = await asked();
	assert.deepEqual(await log(), [], "nothing before the decision");
	await asOwner(async (ctx) =>
		(await ctx.get(Request, { request })).answer!({ answer: { approved: true, note: "password=hunter2" } }, ctx),
	);
	await done(first);
	const [entry, ...others] = await log();
	assert.deepEqual(others, []);
	assert.equal(entry?.decision, "approved");
	assert.equal(entry.category, "send");
	assert.equal(entry.sessionId, first);
	assert.equal(entry.summary, "Send the report with [hidden]");
	assert.equal(entry.note, "password=[hidden]");

	const second = await asking("Post on X");
	const declined = await asked();
	await asOwner(async (ctx) => (await ctx.get(Request, { request: declined })).decline!({ why: "Not today" }, ctx));
	await done(second);
	t = await t.restart(context);
	assert.deepEqual(
		(await log()).map(({ decision, summary, note }) => [decision, summary, note]),
		[
			["declined", "Post on X", "Not today"],
			["approved", "Send the report with [hidden]", "password=[hidden]"],
		],
	);
});

it("records a decision made while the server was down for the waiting call", async () => {
	const session = await asking("Post on X");
	const request = await asked();
	t = await t.restart(context);
	await asOwner(async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: { approved: true } }, ctx));
	await done(session);
	assert.deepEqual((await log()).map(({ decision }) => decision), ["approved"]);
});

it("keeps a private place's words out of the shared log", async () => {
	const session = await asking("Pay Dr. Smith", await place("Finance", true));
	const request = await asked();
	await asOwner(async (ctx) =>
		(await ctx.get(Request, { request })).answer!({ answer: { approved: true, note: "for the knee" } }, ctx),
	);
	await done(session);
	const entries = await log();
	assert.deepEqual(entries.map(({ decision }) => decision), ["approved"]);
	assert.doesNotMatch(JSON.stringify(entries), /Smith|knee/);
});
