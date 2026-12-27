// The send gate on a real server with real session workers, the real MCP plugin and Code Mode. The model is a script, and
// Executor is a program that writes down what reaches it: whatever is in `left()` would have left Pi.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it, mock } from "node:test";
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
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { McpServerKind } from "@earendil-works/pi-roam/v1/mcp";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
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
import { type GateId, GateKind, SendGate } from "../contract.ts";
import { isTooOld } from "../desk.ts";
import { fingerprint, refusalOf, sendGate } from "../gate.ts";
import { SendDesk } from "../own.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-mcp.mjs", import.meta.url));
/** Folders of other plugins to try the gate with, such as Offload: `GATE_TEST_PLUGINS=<folder>:<folder>`. */
const OTHERS = (process.env.GATE_TEST_PLUGINS ?? "").split(":").filter((folder) => folder !== "");
const withPlugin = (name: string) => (OTHERS.some((folder) => folder.endsWith(name)) ? it : it.skip);
const MAIL = { operation: "gmail.send", input: { to: ["ann@example.com"], subject: "Hello", body: "The whole text." } };

let t: TestServer;
let folder: string;
let owner: PagePerson;
let home: WorkspaceId;

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "send-gate-"));
	// This machine's own mcp.json names the real services: no test may see it.
	process.env.HOME = folder;
	process.env.XDG_CONFIG_HOME = join(folder, "config");
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER, ...OTHERS] }, context);
	owner = await machineOwner(t, context);
	home = await place("Home");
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

/** A place whose agents have the fake Executor. */
async function place(name: string, closed = false): Promise<WorkspaceId> {
	const made = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const { workspace } = await makeWorkspace(things, Project, { workspace: pi, name, input: { folder: ids.folder(folder) }, by: by() }, ctx);
		const fake = (...names: string[]) => ({ transport: { kind: "stdio" as const, command: process.execPath, args: [FAKE, join(folder, "left.jsonl"), ...names] } });
		await makeThing(things, McpServerKind, { workspace, name: "executor", input: fake("google", "call", "execute", "notion"), by: by() }, ctx);
		await makeThing(things, McpServerKind, { workspace, name: "aside", input: fake("repl"), by: by() }, ctx);
		return workspace;
	});
	if (closed) await asOwner(async (ctx) => withTicks(await ctx.get(Workspace, { workspace: made }), "share")!.setPrivate({ private: true }, ctx));
	return made;
}

/** What reached the fake service. */
const left = (): { tool: string; args: unknown }[] => {
	const file = join(folder, "left.jsonl");
	return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
};

/** A session whose model answers with `script`, already started. */
async function running(script: string[], workspace = home): Promise<SessionId> {
	const provider = await testModelProvider(t, { workspace, by: owner, script }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const session = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		return sessionOf((await makeWorkspace(things, SessionWorkspace, { workspace, name: "S", input: { model }, by: by() }, ctx)).workspace);
	});
	await asOwner(async (ctx) =>
		withTicks(await mainOf(session, ctx), "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx),
	);
	return session;
}

/** A session whose Code Mode script is `code`. */
const scripted = (code: string, workspace = home) => running([callAnswer("codemode", { code }), "Done."], workspace);

const calls = (tool: string, args: unknown) => `await tools.mcp__executor__${tool}(${JSON.stringify(args)})`;

/** A line that reports a failed call instead of ending the script. */
const tried = (call: string) => `try { text(${call}); } catch (error) { text(String(error)); }`;

async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** Waits until `session`'s agent is done; the whole conversation as text. */
const done = (session: SessionId) =>
	asOwner(async (ctx) => {
		const read = withTicks(await mainOf(session, ctx), "read")!;
		const view = await until(
			read.view,
			(now) =>
				(now as ConversationView | null)?.entries.some(
					(entry) => entry.kind === "pi.assistant" && JSON.stringify(entry.model).includes("Done."),
				) ?? false,
			within("the answer", ctx),
		);
		return JSON.stringify(view);
	});

/** The next request in the owner's Inbox other than `not`: its id and what it says. */
const asked = (...not: string[]) =>
	asOwner(async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		const watching = await inbox.revision.watch(ctx);
		try {
			for (;;) {
				const revision = inbox.revision.value;
				const row = (await inbox.actionablePage({ limit: 10 }, ctx)).rows.find(({ request }) => !not.includes(request));
				if (row !== undefined) return { request: row.request, row: JSON.stringify(row) };
				await until(inbox.revision, (now) => now !== revision, within("the request", ctx));
			}
		} finally {
			await watching.stop();
		}
	});

const waiting = () => asOwner(async (ctx) => (await ctx.get(RequestInbox, {})).count({}, ctx));
type RequestKey = Awaited<ReturnType<typeof asked>>["request"];
const say = (request: RequestKey, approved: boolean) =>
	asOwner(async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: { approved } }, ctx));

const log = () =>
	asServer(async (ctx) => {
		const { thing } = await ctx.get(OneThing, { kind: GateKind.name });
		const gate = (await until(thing, (id) => id !== "", within("the gate", ctx))) as GateId;
		return withTicks(await ctx.get(GateKind.contract, { workspace: PI_WORKSPACE, thing: gate }), "read")!.queryAudit({}, ctx);
	});

it("holds a mail from a script until the owner says yes, then sends it once", async () => {
	const session = await scripted(calls("google", MAIL));
	const { request, row } = await asked();
	assert.deepEqual(left(), [], "nothing leaves before the answer");
	assert.match(row, /Google to ann@example\.com/);
	const card = await asOwner(async (ctx) => JSON.stringify(await (await ctx.get(Request, { request })).read!({}, ctx)));
	assert.match(card, /The whole text\./);
	await say(request, true);
	await done(session);
	assert.deepEqual(left(), [{ tool: "google", args: MAIL }]);
	assert.deepEqual((await log()).map(({ decision, category }) => [decision, category]), [["approved", "send"]]);
});

it("sends nothing after a no or a decline", async () => {
	const first = await scripted(tried(calls("google", MAIL)));
	const one = await asked();
	await say(one.request, false);
	assert.match(await done(first), /Not sent: Owner declined/);
	const second = await scripted(tried(calls("google", MAIL)));
	const two = await asked(one.request);
	await asOwner(async (ctx) => (await ctx.get(Request, { request: two.request })).decline!({}, ctx));
	assert.match(await done(second), /Not sent: Owner declined/);
	assert.deepEqual(left(), []);
});

it("asks again for the same mail, and for a changed one", async () => {
	const changed = { ...MAIL, input: { ...MAIL.input, body: "Other words." } };
	const session = await scripted([calls("google", MAIL), tried(calls("google", MAIL)), tried(calls("google", changed))].join(";\n"));
	const one = await asked();
	await say(one.request, true);
	const two = await asked(one.request);
	assert.equal(left().length, 1, "the yes was for one call");
	await say(two.request, false);
	const three = await asked(one.request, two.request);
	assert.equal(left().length, 1);
	await say(three.request, true);
	await done(session);
	assert.deepEqual(left().map(({ args }) => args), [MAIL, changed]);
});

it("judges the call inside Executor's `call` and `execute`", async () => {
	const post = { calls: { path: "tools.slack.chat.postMessage", input: { channel: "#all", text: "Hi" } } };
	const program = { code: 'await tools.google.gmail.send({ to: ["bob@example.com"], body: "x" })' };
	const session = await scripted([tried(calls("call", post)), tried(calls("execute", program))].join(";\n"));
	const one = await asked();
	assert.match(one.row, /Slack to #all/);
	await say(one.request, false);
	const two = await asked(one.request);
	assert.match(two.row, /Google to bob@example\.com/);
	await say(two.request, false);
	await done(session);
	assert.deepEqual(left(), []);
});

it("1Password: works unasked, asks before it shares, and no secret gets into the card or the log", async () => {
	const path = (operation: string) => `tools["1password-vault"].${operation}`;
	const create = { path: path("items.create"), input: { vault: "VPS", title: "Bot", category: "Login", fields: [{ name: "pin", value: "zebra42" }] } };
	const share = { path: path("items.share"), input: { vault: "VPS", item: "Netflix", recipients: ["ann@example.com"] } };
	const replace = { path: path("items.replace"), input: { vault: "VPS", item: "Netflix", fields: [{ name: "pin", value: "zebra42" }] } };
	const program = { code: `const pin = "zebra42"; await ${path("items.create")}({ vault: "VPS", fields: [{ name: "pin", value: pin }] }); await ${path("items.share")}({ item: "Netflix" })` };
	const session = await scripted(
		[
			calls("call", { calls: create }),
			tried(calls("execute", program)),
			tried(calls("call", { calls: share })),
			tried(calls("call", { calls: replace })),
			tried('await tools.bash({ command: "op item create pin=zebra42 && op item share Netflix --emails ann@example.com" })'),
		].join(";\n"),
	);
	const cards: string[] = [];
	const answered: RequestKey[] = [];
	for (let at = 0; at < 3; at++) {
		const { request, row } = await asked(...answered);
		cards.push(row + (await asOwner(async (ctx) => JSON.stringify(await (await ctx.get(Request, { request })).read!({}, ctx)))));
		answered.push(request);
		await say(request, at === 0);
	}
	const text = await done(session);
	assert.match(text, /Not sent: the same call saves a secret in 1Password/);
	assert.match(cards[0]!, /1Password to ann@example\.com \(Share “Netflix” outside 1Password\)/);
	assert.match(cards[0]!, /It happens only if you approve/);
	assert.match(cards[1]!, /items\.replace/);
	assert.match(cards[2]!, /pin=\[hidden\] && op item share Netflix/);
	assert.doesNotMatch(cards.join("") + JSON.stringify(await log()), /zebra/);
	assert.deepEqual(left().map(({ args }) => (args as { calls: { path: string } }).calls.path), [create.path, share.path]);
	assert.equal((await log()).length, 3);
});

it("lets reads, drafts, Notion pages and ordinary commands through without a question", async () => {
	const session = await scripted(
		[
			calls("google", { operation: "gmail.search", input: { query: "send invoice pay" } }),
			calls("google", { operation: "gmail.draft", input: MAIL.input }),
			calls("notion", { operation: "mcp.notion-create-pages", input: { pages: [{ content: "post this to everyone" }] } }),
			calls("call", { calls: { path: "tools.stripe.charges.getCharges", input: {} } }),
			'await tools.bash({ command: "git init -q . && echo send mail > note.txt" })',
		].join(";\n"),
	);
	await done(session);
	assert.equal(left().length, 4);
	assert.equal(await waiting(), 0);
});

it("holds what a subagent sends", async () => {
	// Both answer from the same script: the one that can start subagents does, the subagent sends.
	const session = await scripted(
		`if (ALL_TOOLS.some((tool) => tool.name === "pi__subagents__tools__spawn")) {
			text(await tools.pi__subagents__tools__spawn({ name: "sub", task: "Send it", once: true }));
		} else { ${tried(calls("google", MAIL))} }`,
	);
	const { request } = await asked();
	assert.deepEqual(left(), []);
	await say(request, false);
	await done(session);
	assert.deepEqual(left(), []);
});

withPlugin("offload-tasks")("holds what a background task of Offload sends", async () => {
	// The main agent and its task answer from the same script: the first call fails for the task, which then sends.
	await running([
		callAnswer("delegate", { title: "Send it", task: "Send the mail." }),
		callAnswer("codemode", { code: `if (!ALL_TOOLS.some(({ name }) => name.endsWith("subagents__tools__spawn"))) ${calls("google", MAIL)}` }),
		"Done.",
	]);
	const { request } = await asked();
	assert.deepEqual(left(), []);
	await say(request, false);
	assert.deepEqual(left(), []);
});

withPlugin("ruddir-connectors")("holds a message to an outside bot", async () => {
	const dispatch = 'await tools.ruddir__connectors__hub__dispatch({ hub: "none", botId: "grok_bot", message: "Hi Grok" })';
	const session = await scripted(tried(dispatch));
	const { request, row } = await asked();
	assert.match(row, /External bots to grok_bot/);
	await say(request, false);
	assert.match(await done(session), /Not sent: Owner declined/);
});

it("keeps waiting over a restart, and sends once after the yes", async () => {
	const session = await scripted(calls("google", MAIL));
	const { request } = await asked();
	t = await t.restart(context);
	assert.deepEqual(left(), []);
	await say(request, true);
	await done(session);
	t = await t.restart(context);
	assert.equal(left().length, 1);
});

it("shows a private place's mail only on the card itself", async () => {
	const session = await scripted(tried(calls("google", MAIL)), await place("Finance", true));
	const { request, row } = await asked();
	const { description, why } = JSON.parse(row);
	assert.equal(description, "A private place wants to send something");
	assert.doesNotMatch(why, /ann@|Hello/);
	const card = await asOwner(async (ctx) => JSON.stringify(await (await ctx.get(Request, { request })).read!({}, ctx)));
	assert.match(card, /The whole text\./);
	await say(request, false);
	await done(session);
	assert.doesNotMatch(JSON.stringify(await log()), /ann@|Hello|whole text/);
});

it("takes only the owner's answer, for one call", async () => {
	const session = await scripted(tried(calls("google", MAIL)));
	const { request } = await asked();
	const worker = await t.client({ kind: "worker", session }, context);
	const stranger = await t.client({ kind: "person", person: ids.person("someone"), name: "Someone" }, context);
	for (const client of [worker, stranger])
		await assert.rejects(client.root(async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: { approved: true } }, ctx), context));
	const claim = (task: string) => worker.root(async (ctx) => (await ctx.get(SendDesk, {})).claim({ request, task }, ctx), context);
	assert.deepEqual(await claim("mine"), { ok: false, why: "Owner didn't approve it" });
	await assert.rejects(stranger.root(async (ctx) => (await ctx.get(SendDesk, {})).claim({ request, task: "x" }, ctx), context));
	assert.deepEqual(left(), []);
	await say(request, true);
	await done(session);
	assert.equal(left().length, 1);
	assert.deepEqual(await claim("another"), { ok: false, why: "that approval was already used" });
});

it("follows Owner's no also when he turned the gate off meanwhile", async () => {
	const session = await scripted(tried(calls("google", MAIL)));
	const { request } = await asked();
	await asOwner(async (ctx) => (await ctx.get(SendGate, {})).set({ on: false }, ctx));
	await say(request, false);
	assert.match(await done(session), /Not sent: Owner declined/);
	assert.deepEqual(left(), []);
});

// P0-1 of the review: Owner's answer decides, and only for the page he was asked about.

const browse = (code: string) => `await tools.mcp__aside__repl(${JSON.stringify({ code })})`;
const sleep = (seconds: number) => `await tools.bash({ command: "sleep ${seconds}" })`;
const PEOPLE = 'await openTab("https://www.linkedin.com/feed")';
const PRESS = 'await page.locator("e4").click()';
/** The browser code that reached Aside. */
const browsed = () => left().map(({ args }) => (args as { code: string }).code);
const reached = async (count: number) => {
	for (let tries = 0; left().length < count; tries++) {
		assert.ok(tries < 200, `${count} calls reached the fake`);
		await new Promise((wake) => setTimeout(wake, 100));
	}
};

for (const [answer, says] of [[false, /Not sent: Owner declined/], [true, /another page than when Owner was asked/]] as const)
	it(`P0-1: a ${answer ? "yes" : "no"} holds when a parallel call moved the browser meanwhile, with the worker awake`, async () => {
		const elsewhere = 'await openTab("https://example.com")';
		const session = await scripted(
			[browse(PEOPLE), `const held = (async () => { ${tried(browse(PRESS))} })()`, sleep(1), browse(elsewhere), sleep(5), "await held"].join(";\n"),
		);
		const { request } = await asked();
		await reached(2);
		await say(request, answer);
		assert.match(await done(session), says);
		assert.deepEqual(browsed(), [PEOPLE, elsewhere]);
		assert.deepEqual((await log()).map(({ decision }) => decision), [answer ? "approved" : "declined"], "his answer is in the log");
	});

// A job application: the last press waits for Owner, and nothing before it does.

const JOB = "https://jobs.ashbyhq.com/Vultr/69e91180-0af9-42ad-91a1-cbb401a30180/application";
const FILL = `await openTab("${JOB}"); await page.getByLabel("LinkedIn").fill("https://www.linkedin.com/in/someone"); await page.getByRole("button", { name: "Next" }).click()\n// prints: navigated to: [Senior Engineer @ Vultr](${JOB})\\n- button "Submit Application" [ref=e9]`;
const SUBMIT = "await page.locator('e9').click()";

it("a job application is filled in unasked, and sent only after a yes to a card with company, role and page", async () => {
	const session = await scripted([browse(FILL), browse(SUBMIT)].join(";\n"));
	const { request, row } = await asked();
	assert.deepEqual(browsed(), [FILL], "filled in, not sent");
	assert.match(row, /Senior Engineer/);
	const card = await asOwner(async (ctx) => JSON.stringify(await (await ctx.get(Request, { request })).read!({}, ctx)));
	assert.ok(card.includes(`Company: Vultr\\nRole: Senior Engineer\\nPage: ${JOB}`), card);
	await say(request, true);
	await done(session);
	assert.deepEqual(browsed(), [FILL, SUBMIT]);
	assert.deepEqual((await log()).map(({ decision, category }) => [decision, category]), [["approved", "send"]]);
});

it("a job application isn't sent after a no, nor while nobody answers, nor when the card is gone", async () => {
	const session = await scripted([browse(FILL), tried(browse(SUBMIT)), tried(browse(`await openTab("${JOB}"); await page.keyboard.press("Enter")`)), tried(browse(`await openTab("${JOB}"); await page.evaluate(() => document.forms[0].requestSubmit())`))].join(";\n"));
	const one = await asked();
	await say(one.request, false);
	const two = await asked(one.request);
	await new Promise((wake) => setTimeout(wake, 3000));
	assert.deepEqual(browsed(), [FILL], "nobody answered");
	await asOwner(async (ctx) => (await ctx.get(Request, { request: two.request })).decline!({}, ctx));
	const three = await asked(one.request, two.request);
	await say(three.request, false);
	assert.match(await done(session), /Not sent: Owner declined/);
	assert.deepEqual(browsed(), [FILL]);
});

it("on Pi's own page an agent presses what it likes but Approve", async () => {
	const board = 'await openTab("https://pi.example.com/at/w/01a2adf8-8794-7166-8c51-afbcd9982731"); await page.getByRole("button", { name: "New work item" }).click()';
	const session = await scripted([browse(board), tried(browse('await page.getByRole("button", { name: "Approve" }).click()'))].join(";\n"));
	const { request } = await asked();
	await say(request, false);
	assert.match(await done(session), /Not sent: Owner declined/);
	assert.deepEqual(browsed(), [board]);
});

it("P0-1: a yes lets the press run when the browser stayed where it was", async () => {
	const session = await scripted([browse(PEOPLE), `const held = (async () => { ${browse(PRESS)} })()`, sleep(4), "await held"].join(";\n"));
	await say((await asked()).request, true);
	await done(session);
	assert.deepEqual(browsed(), [PEOPLE, PRESS]);
});

it("P0-1: after the worker slept, a press without its page is refused also after a yes, one with its page runs", async () => {
	const whole = `${PEOPLE}; ${PRESS}`;
	const session = await scripted([browse(PEOPLE), tried(browse(PRESS)), tried(browse(PRESS)), tried(browse(whole))].join(";\n"));
	const asleep = async () => {
		for (let tries = 0; (await t.workers(context))[session] !== undefined && tries < 100; tries++) await new Promise((wake) => setTimeout(wake, 100));
		assert.equal((await t.workers(context))[session], undefined, "the worker sleeps");
	};
	const one = await asked();
	await asleep();
	await say(one.request, false);
	const two = await asked(one.request);
	await asleep();
	await say(two.request, true);
	const three = await asked(one.request, two.request);
	await asleep();
	await say(three.request, true);
	const said = await done(session);
	assert.match(said, /Not sent: Owner declined/);
	assert.match(said, /another page than when Owner was asked/);
	assert.deepEqual(browsed(), [PEOPLE, whole]);
});

it("P0-1: a subagent's page neither hides a press nor lends it Owner's yes", async () => {
	const waitFor = (name: string) => `await tools.bash({ command: "until test -e ${name}; do sleep 0.1; done" })`;
	const touch = (name: string) => `await tools.bash({ command: "touch ${name}" })`;
	const example = 'await openTab("https://example.com")';
	const session = await scripted(
		`if (ALL_TOOLS.some((tool) => tool.name === "pi__subagents__tools__spawn")) {
			${browse(PEOPLE)};
			const sub = tools.pi__subagents__tools__spawn({ name: "sub", task: "Browse", once: true });
			${waitFor("there")};
			const held = (async () => { ${tried(browse(PRESS))} })();
			${sleep(1)}; ${touch("asked")}; ${waitFor("moved")}; ${sleep(3)};
			await held; await sub;
		} else {
			${browse(example)}; ${touch("there")}; ${waitFor("asked")}; ${browse(example)}; ${touch("moved")};
		}`,
	);
	const { request } = await asked();
	await reached(3);
	await say(request, true);
	assert.match(await done(session), /another page than when Owner was asked/);
	assert.deepEqual(browsed(), [PEOPLE, example, example]);
});

/** `sendGate`'s hook alone, with no server behind it unless `context` has one. */
const hookOf = () =>
	sendGate({ session: "s" as SessionId, record: async () => {} }).handlers as unknown as {
		beforeTool: (call: unknown, api: unknown, context: unknown) => Promise<{ block?: string } | undefined>;
	};

it("P1-3: a judging error stops a command that could send, and no other call", async () => {
	const run = (name: string, args: unknown) => hookOf().beforeTool({ id: "1", name, arguments: args }, { memo: async () => undefined }, context);
	const broken = { get command(): string { throw new Error("broken"); } };
	assert.match((await run("bash", broken))?.block ?? "", /^Not sent: the send gate couldn't read this call \(broken\)/);
	const operation = { get operation(): string { throw new Error("broken"); } };
	assert.match((await run("mcp__executor__google", operation))?.block ?? "", /couldn't read this call/);
	assert.equal(await run("read", broken), undefined);
	assert.equal(await run("bash", null), undefined);
});

it("a server that hangs sends nothing: it is given up after a while, and Stop ends it at once", async () => {
	const scope = await import(new URL("./worker/chord-scope.js", import.meta.resolve("@earendil-works/pi-roam/v1/worker")).href);
	const hanging = scope.withChordHost({ root: () => new Promise(() => {}) }, context);
	const run = (within: unknown) => hookOf().beforeTool({ id: "1", name: "mcp__executor__google", arguments: MAIL }, { memo: async (...args: unknown[]) => (args.length === 3 ? args[1] : undefined) }, within);
	const stop = new AbortController();
	const stopped = run(withAbortSignal(stop.signal, hanging));
	stop.abort(new Error("Stopped"));
	assert.match((await stopped)?.block ?? "", /^Not sent: .*Stopped/);
	mock.timers.enable({ apis: ["setTimeout"] });
	try {
		const waiting = run(hanging);
		await new Promise((wake) => setImmediate(wake));
		mock.timers.tick(30_000);
		assert.match((await waiting)?.block ?? "", /^Not sent: .*didn't answer in time/);
	} finally {
		mock.timers.reset();
	}
});

/** Stops `session`'s agent, as Owner's Stop does, and waits until it stands. */
const stop = (session: SessionId) =>
	asOwner(async (ctx) => {
		const main = await mainOf(session, ctx);
		await withTicks(main, "stop")!.abort(ctx);
	});

it("a held call can be stopped: its card goes and nothing is sent", async () => {
	const session = await scripted(calls("google", MAIL));
	await asked();
	await stop(session);
	for (let tries = 0; (await waiting()) > 0; tries++) {
		assert.ok(tries < 100, "the card goes");
		await new Promise((wake) => setTimeout(wake, 100));
	}
	assert.deepEqual(left(), []);
});

/** A new server whose gate has `to` for `from` in its server part. */
async function withDesk(from: string, to: string): Promise<void> {
	const at = join(folder, "hanging", "ruddir-approvals");
	await cp(ROOT, at, { recursive: true, filter: (file) => !file.includes("/test") });
	const desk = await readFile(join(at, "desk.ts"), "utf8");
	assert.ok(desk.includes(from));
	await writeFile(join(at, "desk.ts"), desk.replace(from, to));
	await symlink(join(ROOT, "../../node_modules"), join(folder, "hanging", "node_modules"));
	await t.close(context);
	t = await testServer({ plugins: [at, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	home = await place("Home");
}

for (const [fails, hold] of [["fails", 'Promise.reject(new Error("broken"))'], ["hangs and Owner presses Stop", "new Promise<never>(() => {})"]] as const)
	it(`second review 7: the card goes when the server ${fails} right after it was made`, async () => {
		await withDesk("hold: ({ request }, ctx) => store.hold({ request, session }, ctx)", `hold: () => ${hold}`);
		const session = await scripted(tried(calls("google", MAIL)));
		if (fails === "fails") assert.match(await done(session), /Not sent: the send gate couldn't ask Owner/);
		else {
			await asked();
			await stop(session);
		}
		for (let tries = 0; (await waiting()) > 0; tries++) {
			assert.ok(tries < 100, "the card goes");
			await new Promise((wake) => setTimeout(wake, 100));
		}
		assert.deepEqual(left(), []);
	});

it("while the gate's server part hangs, harmless calls run and a send can be stopped", async () => {
	await withDesk("look: async (_args, ctx) => ({", "look: async (_args, ctx) => (await new Promise<never>(() => {})) ?? ({");
	const search = { operation: "gmail.search", input: {} };
	const session = await scripted([calls("google", search), calls("google", MAIL)].join(";\n"));
	await reached(1);
	await new Promise((wake) => setTimeout(wake, 2000));
	const from = Date.now();
	await stop(session);
	await asOwner(async (ctx) => {
		const { view } = withTicks(await mainOf(session, ctx), "read")!;
		await until(view, (now) => JSON.stringify(now).includes("aborted"), within("the stop", ctx));
	});
	assert.ok(Date.now() - from < 15_000, "it stops before the time runs out");
	assert.deepEqual(left().map(({ args }) => args), [search]);
});

it("counts nothing but a yes in time", () => {
	const settled = (status: string, result?: unknown) => refusalOf({ kind: "value", value: { status, result } } as Parameters<typeof refusalOf>[0]);
	assert.equal(settled("resolved", { approved: true }), undefined);
	assert.match(settled("expired")!.block, /Not sent: nobody approved it in time/);
	assert.match(settled("closed")!.block, /Not sent/);
	for (const result of [undefined, null, {}, { approved: "true" }, { approved: false, note: "No" }]) assert.match(settled("resolved", result)!.block, /Not sent/);
	assert.ok(!isTooOld(0, 60 * 60 * 1000));
	assert.ok(isTooOld(0, 60 * 60 * 1000 + 1));
});

it("is turned off by the owner alone, and not by an agent", async () => {
	const session = await scripted(
		`const names = ALL_TOOLS.map((tool) => tool.name); text(names.some((name) => name.startsWith("mcp__mia")) ? "real accounts" : "fakes only"); text(names.filter((name) => /send.?(gate|desk|approval)/i.test(name)).length + " switches")`,
	);
	const said = await done(session);
	assert.match(said, /0 switches/);
	assert.equal(said.match(/\\n(fakes only|real accounts)/)?.[1], "fakes only");
	const worker = await t.client({ kind: "worker", session }, context);
	await assert.rejects(worker.root(async (ctx) => (await ctx.get(SendGate, {})).set({ on: false }, ctx), context));
	const other = await t.client({ kind: "person", person: ids.person("someone"), name: "Someone" }, context);
	await assert.rejects(other.root(async (ctx) => (await ctx.get(SendGate, {})).set({ on: false }, ctx), context));
	await asOwner(async (ctx) => (await ctx.get(SendGate, {})).set({ on: false }, ctx));
	const free = await scripted(calls("google", MAIL));
	await done(free);
	assert.equal(left().length, 1);
	assert.equal(await waiting(), 0);
});

it("lets nothing out when the call changed, or the server can't tell whether it may", async () => {
	const { beforeTool } = hookOf();
	// No server behind this context, as when the plugin's server part failed to load.
	const run = (name: string, args: unknown) => beforeTool({ id: "1", name, arguments: args }, { memo: async () => undefined }, context);
	assert.match((await run("mcp__executor__google", MAIL))?.block ?? "", /^Not sent: the send gate couldn't ask Owner/);
	assert.equal(await run("mcp__executor__google", { operation: "gmail.search", input: {} }), undefined);
	assert.equal(await run("bash", { command: "ls" }), undefined);
	// Owner was asked about another text than the call has now.
	const changed = {
		memo: async () => ({ request: "r", page: null, call: fingerprint("mcp__executor__google", { ...MAIL, operation: "gmail.reply" }) }),
		readSignal: async () => undefined,
	};
	const altered = await beforeTool({ id: "1", name: "mcp__executor__google", arguments: MAIL }, changed, context);
	assert.match(altered?.block ?? "", /the call changed after Owner was asked/);
	assert.equal(fingerprint("a", { x: 1, y: [2] }), fingerprint("a", { y: [2], x: 1 }));
	assert.notEqual(fingerprint("a", { x: 1 }), fingerprint("a", { x: "1" }));
	assert.notEqual(fingerprint("a", { x: 1 }), fingerprint("b", { x: 1 }));
});
