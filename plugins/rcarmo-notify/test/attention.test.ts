// The phone's word on waiting requests: the rules alone, then what the owner's Inbox gives on a real server. Nothing
// here reads the key or reaches Pushover.
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { lookOnce, planAttention, pushoverKey, readWaiting, type Told, type Waiting } from "../attention.ts";

const GATE = fileURLToPath(new URL("../../ruddir-approvals/", import.meta.url));
const T = 10_000_000;
const MINUTE = 60_000;
const asks = (request: string, raisedAt = T - 2 * MINUTE, secluded = false): Waiting => ({ request, raisedAt, secluded });

it("tells a request once, after a minute, and not what waited at the first look", () => {
	const first = planAttention(undefined, [asks("old")], T, false);
	assert.deepEqual(first, { message: "", next: { requests: ["old"], at: 0 } });
	const early = planAttention(first.next, [asks("old"), asks("new", T - 10_000)], T, false);
	assert.deepEqual(early, { message: "", next: { requests: ["old"], at: 0 } });
	const told = planAttention(early.next, [asks("old"), asks("new")], T, false);
	assert.equal(told.message, "An approval or question is waiting for you in Pi Roam.");
	assert.equal(planAttention(told.next, [asks("old"), asks("new")], T + 60 * MINUTE, false).message, "");
	assert.deepEqual(planAttention(told.next, [], T, false).next.requests, [], "an answered one is forgotten");
});

it("says less for a private place, joins what comes within five minutes, and waits for the morning", () => {
	const told: Told = { requests: [], at: T - MINUTE };
	assert.equal(planAttention(told, [asks("a"), asks("b")], T, false).message, "");
	const later = planAttention(told, [asks("a"), asks("b", undefined, true)], T + 5 * MINUTE, false);
	assert.equal(later.message, "Something needs you.");
	assert.deepEqual(later.next.requests, ["a", "b"]);
	assert.equal(planAttention({ requests: [], at: 0 }, [asks("a")], T, true).message, "");
});

it("tries again what Pushover refuses, keeps no contents, and does nothing without a key", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "attention-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const file = join(dir, "notify/attention.json");
	const sent: string[] = [];
	let up = false;
	let reads = 0;
	let waiting: Waiting[] = [];
	const look = (key: { token: string; user: string } | undefined) =>
		lookOnce(file, async () => waiting, {
			now: T,
			quiet: false,
			key: { there: async () => key !== undefined, read: async () => (reads++, key) },
			send: async (_key, message) => up && sent.push(message) > 0,
		});
	const key = { token: "t", user: "u" };
	await look(undefined);
	await assert.rejects(stat(file));
	await look(key);
	assert.equal(reads, 0, "nothing to say, nothing decrypted");
	waiting = [asks("a")];
	await look(key);
	assert.deepEqual(sent, []);
	up = true;
	await look(key);
	await look(key);
	assert.equal(sent.length, 1);
	assert.deepEqual(JSON.parse(await readFile(file, "utf8")), { requests: ["a"], at: T });
	assert.equal((await stat(file)).mode & 0o777, 0o600);
});

it("takes the key from the secret store, else from a private file, else says there is none", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "attention-key-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const places = { config: join(dir, "config.toml"), fnox: join(dir, "fnox"), file: join(dir, "pushover.env") };
	const key = pushoverKey(places);
	assert.equal(await key.there(), false);
	const [A, B, C, D] = ["a", "b", "c", "d"].map((letter) => letter.repeat(30));
	await writeFile(places.file, `PUSHOVER_APP_TOKEN=${C}\nPUSHOVER_USER_KEY=${D}\n`, { mode: 0o600 });
	assert.equal(await key.there(), true);
	assert.deepEqual(await key.read(), { token: C, user: D });
	await writeFile(places.config, "PUSHOVER_APP_TOKEN = 1\nPUSHOVER_USER_KEY = 1\n");
	assert.deepEqual(await key.read(), { token: C, user: D }, "no fnox: the file");
	await writeFile(places.fnox, `#!/bin/sh\nfor name; do :; done\ncase "$name" in PUSHOVER_APP_TOKEN) echo ${A};; PUSHOVER_USER_KEY) echo ${B};; *) exit 1;; esac\n`, { mode: 0o755 });
	assert.deepEqual(await key.read(), { token: A, user: B }, "the store first");
	await rm(places.fnox);
	await chmod(places.file, 0o644);
	assert.equal(await key.read(), undefined);
});

it("sees the owner's waiting approvals, and which come from a private place", async (t) => {
	const folder = await mkdtemp(join(tmpdir(), "attention-server-"));
	const server = await testServer({ plugins: [GATE, TEST_MODEL_PROVIDER] }, context);
	t.after(async () => {
		await server.close(context);
		await rm(folder, { recursive: true, force: true });
	});
	const owner = await machineOwner(server, context);
	const by = { kind: "person", person: owner.person } as const;
	const asServer = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => server.host.root(fn, context);
	const asOwner = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
		server.host.root(fn, context, { principal: { kind: "person", person: owner.person, name: "" } });

	const ask = async (name: string, closed: { place: boolean; chat: boolean }) => {
		const place = await asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const input = { folder: ids.folder(folder) };
			return (await makeWorkspace(things, Project, { workspace: await things.pi({}, ctx), name, input, by }, ctx)).workspace;
		});
		const input = { category: "send", summary: `Pay ${name}`, recommendation: "approve", recommendationNote: "Fine.", reversible: true };
		const code = `return await tools.ruddir__approvals__gate__ask(${JSON.stringify(input)});`;
		const provider = await testModelProvider(
			server,
			{ workspace: place, by: owner, script: [callAnswer("codemode", { code }), "Done."] },
			context,
		);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const session = await asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			return sessionOf((await makeWorkspace(things, SessionWorkspace, { workspace: place, name: "S", input: { model }, by }, ctx)).workspace);
		});
		await asOwner(async (ctx) => {
			for (const at of [...(closed.place ? [place] : []), ...(closed.chat ? [session] : [])])
				await withTicks(await ctx.get(Workspace, { workspace: at }), "share")!.setPrivate({ private: true }, ctx);
			const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
			const main = (await until(agent.main, (key) => key !== null, within("the conversation", ctx)))!;
			const feed = await ctx.get(AgentConversation, { session, conversation: main });
			await withTicks(feed, "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
		});
	};
	const waiting = async (count: number) => {
		for (let i = 0; i < 100; i++) {
			const rows = await asOwner(readWaiting);
			if (rows.length === count) return rows;
			await new Promise((done) => setTimeout(done, 100));
		}
		throw new Error(`never ${count} waiting`);
	};
	await ask("Home", { place: false, chat: true });
	const [open] = await waiting(1);
	assert.equal(open?.secluded, false, "a private chat in an open place, as Mia's is");
	assert.ok(Math.abs(Date.now() - open!.raisedAt) < 60_000);
	await ask("Finance", { place: true, chat: false });
	const both = await waiting(2);
	assert.deepEqual(both.filter(({ secluded }) => secluded).map(({ request }) => request !== open!.request), [true]);
	assert.doesNotMatch(JSON.stringify(both), /Pay|Finance|Home/);
});
