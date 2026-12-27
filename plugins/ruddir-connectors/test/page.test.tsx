// The External Bots page on page stand-ins: what a person sees, and what their controls send.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BindableSessions, ConnectorsKind, type ExternalBotValue } from "../contract.ts";
import { afterFailure, initialBots, WEBHOOK_URL } from "../helpers.ts";
import { ConnectorsScreen } from "../web.tsx";

const PI = ids.workspace("pi");
const HUB = ids.thing("hub", ConnectorsKind);
const SESSION = ids.workspace("s1");
const READ = ["bots", "setup"] as const;

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

function Screen() {
	const thing = useThing(ConnectorsKind, PI, HUB, READ);
	return thing.kind === "ready" ? <ConnectorsScreen held={thing.held} route={undefined as never} thing={HUB} workspace={PI} /> : null;
}

/** The page over `bots`, for a person with `ticks`. */
async function open(bots: ExternalBotValue[], ticks: ("read" | "write")[], tokenConfigured = true) {
	const kind = standIn(
		ConnectorsKind,
		({ self, answer }) =>
			({
				bots: () => standInValue(bots).watch(self),
				setup: () => standInValue({ tokenConfigured, webhookConfigured: true }).watch(self),
				...Object.fromEntries(
					["dispatch", "bindSession", "toggleBot", "resetCircuit"].map((name) => [name, (args: unknown, ctx: never) => answer(name, args, ctx)]),
				),
			}) as never,
	);
	page = await pageStandIns(
		{
			as: { person: ids.person("anna"), name: "Anna", owner: true },
			tree: {
				workspace: PI,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: HUB, kind: ConnectorsKind.name, name: "External Bots", ticks }],
				children: [{ workspace: SESSION, kind: SessionWorkspace.name, name: "Deploy fix", things: [], children: [] }],
			},
			selections: [{ selection: BindableSessions, workspace: PI, rows: [SESSION] }],
			builtIns: ["things"],
			serve: [kind],
			answers: ({ method, args }) =>
				method === "dispatch"
					? { status: "failed", detail: "Dot did not get it (bridge_unreachable).", bot: bots[0] }
					: bots.find(({ id }) => id === (args as { botId: string }).botId),
		},
		context,
	);
	page.render(<Screen />);
	await until(() => assert.equal(document.querySelectorAll("li > div h3").length, 5));
	return page;
}

async function until(check: () => void): Promise<void> {
	const end = Date.now() + 3_000;
	for (;;) {
		try {
			return check();
		} catch (error) {
			if (Date.now() > end) throw error;
			await new Promise((done) => setTimeout(done, 5));
		}
	}
}

const bots = () => initialBots("https://bridge.example.com");
const button = (words: string) =>
	[...document.querySelectorAll("button")].filter((element) => element.textContent === words);
const calls = (of: PageStandIns, method: string) =>
	of.log.calls.filter((call) => call.method === method).map(({ args }) => args);

it("shows five bots, each with its transport and three dots, and the webhook address", async () => {
	await open(bots(), ["read", "write"]);
	const text = document.body.textContent!;
	for (const said of ["Grok Bot", "Meta Muse", "Dot", "Duet", "External Hermes", "muse_vault_poll", WEBHOOK_URL]) {
		assert.ok(text.includes(said), said);
	}
	assert.equal(text.match(/Outbound wake/g)!.length, 5);
	assert.equal(button("Reset circuit").length, 0);
});

it("binds the picked session, and keeps the words of a send that failed", async () => {
	const page = await open(bots(), ["read", "write"]);
	const picker = document.querySelector("select")!;
	await until(() => assert.match(picker.textContent!, /Deploy fix/));
	await page.user.selectOptions(picker, SESSION);
	await until(() => assert.deepEqual(calls(page, "bindSession"), [{ botId: "grok_bot", sessionId: SESSION }]));

	const field = document.querySelector<HTMLInputElement>('input[placeholder="Message Grok Bot"]')!;
	await until(() => assert.equal(picker.disabled, false));
	await page.user.type(field, "hello");
	await page.user.click(button("Send")[0]!);
	await until(() => assert.match(document.body.textContent!, /did not get it/));
	assert.deepEqual(calls(page, "dispatch"), [{ botId: "grok_bot", message: "hello" }]);
	assert.equal(field.value, "hello");
});

it("offers a reset while the circuit is open, and no sending", async () => {
	const [grok, ...rest] = bots();
	let tripped = grok!;
	for (let n = 0; n < 3; n++) tripped = afterFailure(tripped, "bridge_unreachable", Date.now());
	const page = await open([tripped, ...rest], ["read", "write"]);
	assert.match(document.body.textContent!, /Paused after repeated failures/);
	assert.equal(button("Send test")[0]!.disabled, true);
	await page.user.click(button("Reset circuit")[0]!);
	await until(() => assert.deepEqual(calls(page, "resetCircuit"), [{ botId: "grok_bot" }]));
});

it("lets a reader change nothing, and says when sending is not set up", async () => {
	await open(bots(), ["read"], false);
	assert.match(document.body.textContent!, /no bridge token/);
	assert.equal(document.querySelectorAll("form").length, 0);
	for (const control of document.querySelectorAll<HTMLInputElement>("select, input")) assert.ok(control.disabled);
});

it("walks through the setup: binds a session in one click, shows the bot's address, and pings", async () => {
	const page = await open(bots(), ["read", "write"]);
	assert.equal(document.body.textContent!.match(/Setup: 1\/4/g)!.length, 5);
	await page.user.click(document.querySelector('button[aria-label^="Set up Grok Bot"]')!);
	assert.match(document.body.textContent!, /https:\/\/bridge\.ruddir\.com\/mcp\/grok(?!_)/);
	await until(() => assert.equal(button("Deploy fix").length, 1));
	await page.user.click(button("Deploy fix")[0]!);
	await until(() => assert.deepEqual(calls(page, "bindSession"), [{ botId: "grok_bot", sessionId: SESSION }]));
	await page.user.click(button("Send test ping")[0]!);
	await until(() => assert.equal(calls(page, "dispatch").length, 1));
	await until(() => assert.match(document.body.textContent!, /did not get it/));
});

it("says what is missing, and pings nothing, without a bridge token", async () => {
	const page = await open(bots(), ["read", "write"], false);
	await page.user.click(document.querySelector('button[aria-label^="Set up Meta Muse"]')!);
	assert.match(document.body.textContent!, /Missing RUDDIR_BRIDGE_TOKEN on server/);
	assert.match(document.body.textContent!, /Muse has no MCP address/);
	assert.equal(button("Send test ping")[0]!.disabled, true);
});
