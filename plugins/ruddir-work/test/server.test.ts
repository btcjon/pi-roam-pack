// The board on a real server: an item from wish to proof, and who may send one to a session's agent.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	viewer,
	withTicks,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { type WorkBoardId, WorkBoardKind } from "../contract.ts";

let t: TestServer;
let folder: string;
let owner: PagePerson;
let shared: WorkspaceId;
let board: WorkBoardId;
let session: SessionId;

const asServer = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => t.host.root(fn, context);
async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const client = await t.client(who, context);
	try {
		return await client.root(fn, context);
	} finally {
		await client.close(context);
	}
}
const onBoard = (ctx: Ctx<PiRoamPrincipal>) => ctx.get(WorkBoardKind.contract, { workspace: shared, thing: board });

before(async () => {
	folder = await mkdtemp(join(tmpdir(), "ruddir-work-"));
	process.env.HOME = folder;
	process.env.XDG_CONFIG_HOME = join(folder, "config");
	const plugin = fileURLToPath(new URL("../", import.meta.url));
	t = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	const by = { kind: "person", person: owner.person } as const;
	const project = (name: string) =>
		asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const workspace = await things.pi({}, ctx);
			const input = { folder: ids.folder(folder) };
			return (await makeWorkspace(things, Project, { workspace, name, input, by }, ctx)).workspace;
		});
	shared = await project("Shared");
	const home = await project("Home");
	const provider = await testModelProvider(t, { workspace: home, by: owner, script: ["Done."] }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	session = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = { workspace: home, name: "S", input: { model }, by };
		return sessionOf((await makeWorkspace(things, SessionWorkspace, made, ctx)).workspace);
	});
	board = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const row = await things.make({ workspace: shared, kind: WorkBoardKind.name, name: "Work", input: {}, by }, ctx);
		return idOf(WorkBoardKind, { ...row, kind: WorkBoardKind.name })!;
	});
});
after(async () => {
	await t?.close(context);
	await rm(folder, { recursive: true, force: true });
});

it("carries an item from a wish to a proof", async () => {
	const item = await as(owner, async (ctx) => {
		const work = await onBoard(ctx);
		const { id } = await work.createItem!({ title: "Print labels", worksWhen: "a label prints" }, ctx);
		await work.updateStage!({ id, stage: "building" }, ctx);
		await work.submitVerdict!({ id, decision: "pass", by: "Ada", summary: "Reads well" }, ctx);
		return work.recordProof!({ id, status: "works", by: "Bea", note: "Printed one" }, ctx);
	});
	assert.equal(item.proof.status, "works");
	assert.equal(item.stage, "live");
});

it("sends an item only to a session its caller may send to", async () => {
	const bea = await person(t, { name: "Bea", in: [shared] }, context);
	const id = await as(bea, async (ctx) => (await (await onBoard(ctx)).createItem!({ title: "Tidy up" }, ctx)).id);
	const dispatch = async (ctx: Ctx<PiRoamPrincipal>) =>
		(await onBoard(ctx)).dispatchItem!({ id, sessionId: session }, ctx);
	await assert.rejects(as(bea, dispatch));
	const before = await as(bea, async (ctx) => (await onBoard(ctx)).getActivity!({ itemId: id }, ctx));
	assert.deepEqual(
		before.map(({ action }) => action),
		["created"],
	);
	const sent = await as(owner, dispatch);
	assert.equal(sent.sessionId, session);
	assert.equal(sent.stage, "building");
});

it("enforces single focus, strips private details, and supports atomic undo", async () => {
	const results = await as(owner, async (ctx) => {
		const work = await onBoard(ctx);
		const a = await work.upsertProject!(
			{ slug: "edgepilot", name: "EdgePilot", mode: "focus", lastResult: "Preview up", nextStep: "Film" },
			ctx,
		);
		const b = await work.upsertProject!(
			{ slug: "pi-roam", name: "Pi Roam", mode: "moving", lastResult: "Stable", nextStep: "Now page" },
			ctx,
		);
		const priv = await work.upsertProject!(
			{
				slug: "private-client",
				name: "PrivateClient",
				mode: "parked",
				lastResult: "SECRET",
				nextStep: "SECRET",
				needsJon: "SECRET",
				private: true,
			},
			ctx,
		);
		const moved = await work.setProjectMode!({ slug: "pi-roam", mode: "focus" }, ctx);
		const afterMove = work.projects.value;
		const undone = await work.undoProjectMode!(moved.undo, ctx);
		const afterUndo = work.projects.value;
		const linked = await work.createItem!({ title: "Film intro", project: "edgepilot" }, ctx);
		const unlinked = await work.createItem!({ title: "Legacy item" }, ctx);
		return { a, b, priv, moved, afterMove, undone, afterUndo, linked, unlinked };
	});

	assert.equal(results.a.mode, "focus");
	assert.equal(results.b.mode, "moving");
	assert.equal(results.priv.private, true);
	assert.equal(results.priv.lastResult, "");
	assert.equal(results.priv.nextStep, "");
	assert.equal(results.priv.needsJon, "");

	assert.equal(results.moved.project.slug, "pi-roam");
	assert.equal(results.moved.project.mode, "focus");
	assert.equal(results.moved.demotedFocus?.slug, "edgepilot");
	assert.equal(results.moved.demotedFocus?.mode, "moving");
	assert.equal(results.afterMove.filter((p) => p.mode === "focus").length, 1);

	assert.equal(results.undone.restoredFocus?.slug, "edgepilot");
	assert.equal(results.afterUndo.find((p) => p.slug === "edgepilot")?.mode, "focus");
	assert.equal(results.afterUndo.find((p) => p.slug === "pi-roam")?.mode, "moving");
	assert.equal(results.afterUndo.filter((p) => p.mode === "focus").length, 1);

	assert.equal(results.linked.project, "edgepilot");
	assert.equal(results.unlinked.project, undefined);
});

it("lets viewers read projects but blocks them from changing projects", async () => {
	const vis = await person(t, { name: "Vis", in: [shared], role: viewer }, context);
	const seen = await as(vis, async (ctx) => {
		const work = await onBoard(ctx);
		return work.projects.value;
	});
	assert.ok(seen.length >= 3);

	await assert.rejects(
		as(vis, async (ctx) => {
			const work = await onBoard(ctx);
			assert.equal(work.upsertProject, undefined, "viewer must not receive upsertProject");
			throw new Error("denied");
		}),
	);
	await assert.rejects(
		as(vis, async (ctx) => {
			const work = await onBoard(ctx);
			assert.equal(work.setProjectMode, undefined, "viewer must not receive setProjectMode");
			assert.equal(work.undoProjectMode, undefined, "viewer must not receive undoProjectMode");
			assert.equal(work.addThought, undefined, "viewer must not receive addThought");
			throw new Error("denied");
		}),
	);
});

it("supports project links, addThought, and read-only getPulse", async () => {
	const res = await as(owner, async (ctx) => {
		const work = await onBoard(ctx);
		const updated = await work.upsertProject!(
			{
				slug: "edgepilot",
				name: "EdgePilot",
				mode: "focus",
				lastResult: "Cut ready",
				nextStep: "Watch",
				links: ["pi-roam", "edgepilot"],
			},
			ctx,
		);
		const withThought = await work.addThought!(
			{
				slug: "edgepilot",
				text: "Lead with the live demo",
				kind: "intention",
				links: ["job-scout"],
			},
			ctx,
		);
		const pulse = await work.getPulse!({ limit: 20 }, ctx);
		return { updated, withThought, pulse };
	});

	assert.deepEqual(res.updated.links, ["pi-roam"]);
	assert.deepEqual(res.withThought.links, ["pi-roam", "job-scout"]);
	assert.equal(res.withThought.thoughts?.length, 1);
	assert.equal(res.withThought.thoughts?.[0].kind, "intention");
	assert.equal(res.withThought.thoughts?.[0].text, "Lead with the live demo");

	assert.ok(res.pulse.activity.length >= 1);
	assert.ok(
		res.pulse.activity.some((e) => e.project === "edgepilot" && e.action === "thought:intention"),
		"pulse activity should include the new thought event",
	);
	assert.ok(Array.isArray(res.pulse.running));
	const foundSession = res.pulse.running.find((s) => s.sessionId === session);
	assert.ok(foundSession, "pulse running should discover the live test session");
	assert.equal(foundSession.name, "S");
	assert.ok(foundSession.state === "working" || foundSession.state === "idle");

	await assert.rejects(
		as(owner, async (ctx) => {
			const work = await onBoard(ctx);
			return work.addThought!({ slug: "private-client", text: "must fail" }, ctx);
		}),
		/private/i,
	);

	// Viewers can read getPulse.
	const vis = await person(t, { name: "Vis2", in: [shared], role: viewer }, context);
	const visPulse = await as(vis, async (ctx) => (await onBoard(ctx)).getPulse!({ limit: 5 }, ctx));
	assert.ok(visPulse.activity.length >= 1);
	assert.ok(Array.isArray(visPulse.running));
});

it("answers the work lens on the server: no personal node, no edge to one, in the tools' methods and the live view", async () => {
	const res = await as(owner, async (ctx) => {
		const work = await onBoard(ctx);
		await work.upsertProject!({ slug: "home", name: "Home life", nodeType: "realm", zone: "personal" }, ctx);
		await work.upsertProject!({ slug: "marathon", name: "Marathon", parent: "home", nextStep: "SECRET" }, ctx);
		await work.upsertProject!(
			{ slug: "edgepilot", name: "EdgePilot", pinned: true, edges: [{ to: "marathon", kind: "inspired_by" }, { to: "pi-roam", kind: "depends_on" }] },
			ctx,
		);
		await work.createItem!({ title: "Buy shoes", project: "marathon" }, ctx);
		const view = await until(work.workView!, (now) => now?.projects.some(({ edges }) => edges !== undefined), ctx);
		return {
			view,
			live: work.projects.value,
			all: await work.listProjects!({}, ctx),
			work: await work.listProjects!({ lens: "work" }, ctx),
			pulse: await work.getPulse!({ limit: 200, lens: "work" }, ctx),
			whole: await work.getPulse!({ limit: 200 }, ctx),
			activity: await work.getActivity!({ lens: "work" }, ctx),
		};
	});
	const of = (list: readonly { readonly slug: string }[]) => list.map(({ slug }) => slug);
	assert.ok(of(res.all).includes("marathon") && of(res.all).includes("private-client") && res.live.length === res.all.length);
	assert.equal(res.all.find(({ slug }) => slug === "marathon")?.zone, "personal");
	assert.deepEqual(of(res.work), ["edgepilot", "pi-roam"]);
	assert.deepEqual(res.work, res.view?.projects);
	assert.deepEqual(res.work[0]?.edges, [{ to: "pi-roam", kind: "depends_on" }]);
	assert.ok(JSON.stringify(res.whole).includes("Buy shoes"));
	for (const part of [res.view, res.work, res.pulse, res.activity]) assert.ok(!/marathon|home life|shoes|private-client|SECRET/iu.test(JSON.stringify(part)));
});

it("tells of a chat's real background agents, and shows Work Only none of a chat that isn't work", async () => {
	const by = { kind: "person", person: owner.person } as const;
	const start = (name: string, agents: readonly string[]) =>
		asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const workspace = await things.pi({}, ctx);
			const code = agents.map((each) => `await tools.pi__subagents__tools__spawn({ name: ${JSON.stringify(each)}, task: "Look" });`).join("\n");
			const script = [callAnswer("codemode", { code }), ...Array.from({ length: 8 }, () => "Done.")];
			const provider = await testModelProvider(t, { workspace, by: owner, script, name: `Faux ${name}` }, context);
			const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
			return sessionOf((await makeWorkspace(things, SessionWorkspace, { workspace, name, input: { model }, by }, ctx)).workspace);
		});
	const go = (chat: SessionId) =>
		as(owner, async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: chat, kind: AgentKind.name, from: "" });
			const [row] = (await until(things.list, (list) => list.rows.length > 0, ctx)).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace: chat, thing: idOf(AgentKind, row!)! });
			const main = (await until(agent.main, (key) => key !== null, ctx))!;
			await withTicks(await ctx.get(AgentConversation, { session: chat, conversation: main }), "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
		});
	const pulse = (lens: "all" | "work") => as(owner, async (ctx) => (await onBoard(ctx)).getPulse!({ lens }, ctx));
	const mia = await start("Mia", ["t1 EdgePilot film", "t2 Buy gifts", "t3 Marathon plan"]);
	await go(mia);
	let all = await pulse("all");
	for (let n = 0; n < 150 && all.agents.filter(({ state }) => state === "finished").length < 3; n += 1) {
		await new Promise((done) => setTimeout(done, 100));
		all = await pulse("all");
	}
	assert.deepEqual(all.agents.map(({ name, project, state, session: of, sessionId }) => [name, project, state, of, sessionId]).sort(), [
		["t1 EdgePilot film", "edgepilot", "finished", "Mia", mia],
		["t2 Buy gifts", undefined, "finished", "Mia", mia],
		["t3 Marathon plan", "marathon", "finished", "Mia", mia],
	]);
	assert.ok(all.agents.every(({ at }) => Math.abs(Date.parse(at!) - Date.now()) < 60_000));
	assert.equal(all.partial, undefined);
	assert.ok(all.running.some(({ sessionId, at }) => sessionId === mia && at !== undefined));
	const work = await pulse("work");
	assert.deepEqual(work.agents.map(({ name }) => name), ["t1 EdgePilot film"]);
	const said = JSON.stringify([work.running, work.agents]);
	assert.ok(!/Mia|gifts|marathon/iu.test(said) && !said.includes(mia), said);
	assert.ok(!/gifts|marathon/iu.test(JSON.stringify(work)));
});
