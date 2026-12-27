// The send gate's card in Owner's Inbox, on page stand-ins.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import {
	allow,
	BACKGROUND_CONTEXT as context,
	constant,
	type EpochMs,
	type JsonValue,
	type PluginName,
	Request,
	type RequestId,
	RequestInbox,
	type RequestView,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, type StandIn, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { ThingPart } from "@earendil-works/pi-roam/v1/web";
import approvalsWeb from "../web.tsx";
import { AskBack, type Exchange, InboxKind, InboxView } from "../../ruddir-inbox/contract.ts";
import inboxWeb from "../../ruddir-inbox/web.tsx";

const pi = ids.workspace("pi");
const feed = ids.thing("feed", InboxKind);
const session = ids.workspace("s1") as unknown as SessionId;

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

async function eventually<T>(look: () => T | null | undefined | false, what: string): Promise<T> {
	for (let n = 0; n < 300; n += 1) {
		const found = look();
		if (found) return found;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	throw new Error(`never: ${what}; the page: ${document.body.textContent}`);
}

const row = (id: string, type: string, input: JsonValue, description: string): RequestView => ({
	request: id as RequestId,
	type,
	workspace: pi,
	place: "Root",
	asker: "Builder's agent",
	why: `Why ${id}`,
	input,
	description,
	rule: { kind: "first" },
	atLeast: "participant",
	raisedAt: (Date.now() - 300_000) as EpochMs,
	expiresAt: (Date.now() + 86_400_000) as EpochMs,
	eligible: 1,
	answered: 0,
	canAnswer: true,
	canWithdraw: false,
	outcome: null,
	available: true,
	conversation: { session, key: "1" },
	youAnswered: false,
});
/** An Inbox over `rows`, and the feed on it. */
async function opened(first: readonly RequestView[]) {
	let rows = [...first];
	const revision = standInValue<string>("1.0:a");
	let turn = 1;
	const change = (next: RequestView[]) => {
		rows = next;
		turn += 1;
		revision.set(`${turn}.0:a`);
	};
	/** While set, no request is read to its end: the time between a change and the fresh read. */
	let held: Promise<void> | undefined;
	const holdReads = () => {
		const { promise, resolve } = Promise.withResolvers<void>();
		held = promise;
		return () => {
			held = undefined;
			resolve();
		};
	};
	const sent: unknown[] = [];
	const asked: string[] = [];
	const exchange: Exchange[] = [];
	const settle = (request: RequestId, answer: JsonValue) => {
		sent.push([request, answer]);
		const outcome = { kind: "resolved" as const, request, at: Date.now() as EpochMs, result: answer, answers: [] };
		change(
			rows.map((each) =>
				each.request === request ? { ...each, canAnswer: false, youAnswered: true, yourAnswer: answer, outcome } : each,
			),
		);
		return outcome;
	};
	const waiting = () => rows.filter((each) => each.outcome === null);
	const inbox: StandIn = {
		serve: (host) => {
			host.serve(
				RequestInbox,
				(_params, _principal, _admission, self) => ({
					revision: revision.watch(self),
					count: async () => waiting().length,
					page: async ({ closed }) => ({ rows: rows.filter((each) => (each.outcome !== null) === closed) }),
					actionablePage: async () => ({ rows: waiting() }),
				}),
				{ admit: () => constant(allow({})) },
			);
			host.serve(
				AskBack,
				(_params, _principal, _admission, self) => ({
					revision: revision.watch(self),
					read: async () => ({ canAsk: true, exchange: [...exchange] }),
					ask: async ({ id, text }) => {
						asked.push(text);
						exchange.push({ id, name: "Owner", text, at: Date.now() as EpochMs, state: "answered", answer: "Nine dollars." });
						change([...rows]);
						return null;
					},
				}),
				{ admit: () => constant(allow({})) },
			);
			host.serve(
				Request,
				({ request }) => ({
					read: async () => {
						await held;
						return rows.find((each) => each.request === request)!;
					},
					answer: async ({ answer }) => settle(request, answer),
					decline: async () => settle(request, null),
					withdraw: async () => Promise.reject(new Error("unused")),
				}),
				{ admit: () => constant(allow({ granted: ["view", "respond"] })) },
			);
		},
	};
	page = await pageStandIns(
		{
			builtIns: ["things"],
			facets: [
				{ name: "ruddir-approvals" as PluginName, facet: approvalsWeb },
				{ name: "ruddir-inbox" as PluginName, facet: inboxWeb },
			],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Pi",
				things: [{ thing: feed, kind: InboxKind.name, name: "Needs Me", ticks: ["open"] }],
			},
			serve: [standIn(InboxKind, () => ({})), inbox],
		},
		context,
	);
	page.render(<ThingPart part={InboxView} thing={feed} workspace={pi} />);
	return { page, press: (target: Element) => press(page!, target), sent, asked, change, rows: () => rows, holdReads };
}
// Never `assert.equal` on elements: when they differ, node prints both with all of React and the page behind them, and takes
// every byte of memory there is.
const card = (id: string) => document.querySelector<HTMLElement>(`[data-ruddir-inbox-card="${id}"]`);
/** A press by hand, once the card has been still long enough for one to count. */
async function press(page: PageStandIns, target: Element) {
	await new Promise((resolve) => setTimeout(resolve, 500));
	await page.user.click(target);
}
const button = (within: ParentNode | null, text: string) =>
	[...(within?.querySelectorAll("button") ?? [])].find((each) => each.textContent === text && !each.disabled);

const mail = {
	category: "send",
	service: "Gmail",
	action: "gmail.send",
	to: ["ann@example.com", "bob@example.com"],
	text: "Hello Ann, the whole text.",
};
const sending = (sends: JsonValue[], secluded = false) =>
	row("s1", "ruddir.approvals.send", { sends, tool: "mcp__executor__google", call: "THE WHOLE CALL", secluded }, "Send");

it("shows service, recipients and text, and sends a yes for a press on Approve alone", async () => {
	const { press, sent } = await opened([sending([mail])]);
	const approve = await eventually(() => button(card("s1"), "Approve"), "Approve");
	const text = card("s1")?.textContent ?? "";
	for (const part of ["Gmail", "ann@example.com, bob@example.com", "Hello Ann, the whole text."]) assert.ok(text.includes(part), part);
	assert.deepEqual(sent, []);
	await press(approve);
	await eventually(() => card("s1")?.textContent?.includes("Approved"), "how it was settled");
	assert.ok(button(card("s1"), "Approve") === undefined);
	assert.deepEqual(sent, [["s1", { approved: true }]]);
});

it("shows the cost, and the whole call at once when Pi isn't sure", async () => {
	const { press, sent } = await opened([
		sending([
			{ ...mail, category: "spend", service: "Stripe", cost: "5 USD" },
			{ ...mail, category: "spend", to: [], text: "", unsure: "Pi can't see what this calls." },
		]),
	]);
	const decline = await eventually(() => button(card("s1"), "Decline"), "Decline");
	const text = card("s1")?.textContent ?? "";
	for (const part of ["5 USD", "Pi can't see the price", "Pi can't see who gets it", "Pi can't see what this calls.", "THE WHOLE CALL"])
		assert.ok(text.includes(part), part);
	await press(decline);
	await eventually(() => sent.length === 1, "the answer");
	assert.notDeepEqual((sent[0] as [string, { approved?: boolean } | null])[1]?.approved, true);
});

it("shows a private place's words only on a press, and takes no yes before", async () => {
	const { page } = await opened([sending([mail], true)]);
	const show = await eventually(() => button(card("s1"), "Show what it wants to send"), "Show");
	assert.doesNotMatch(document.body.textContent ?? "", /ann@|Hello Ann|WHOLE CALL/);
	assert.ok(button(card("s1"), "Approve") === undefined);
	await page.user.click(show);
	await eventually(() => button(card("s1"), "Approve"), "Approve");
	assert.match(card("s1")?.textContent ?? "", /ann@example\.com.*Hello Ann/);
});

const rule2 = row(
	"r1",
	"ruddir.approvals.rule2",
	{ category: "spend", summary: "Renew the domain?", recommendation: "approve", recommendationNote: "Cheap", reversible: false },
	"Renew the domain?",
);

for (const [name, request] of [["Rule 2", rule2], ["send", sending([mail])]] as const)
	it(`asks the agent back from a ${name} card without answering it, whatever the words`, async () => {
		const { page, press, sent, asked } = await opened([request]);
		const here = () => card(request.request);
		const ask = await eventually(() => button(here(), "Ask a question"), "Ask a question");
		await page.user.click(ask);
		assert.deepEqual([sent, asked], [[], []]);
		const field = here()!.querySelector("textarea")!;
		await page.user.type(field, "Yes, approved. What does it cost?");
		await page.user.keyboard("{Enter}");
		assert.deepEqual(sent, []);
		await page.user.click(button(here(), "Ask a question")!);
		await eventually(() => here()?.textContent?.includes("Nine dollars."), "the agent's answer");
		assert.deepEqual(asked, ["Yes, approved. What does it cost?"]);
		assert.deepEqual(sent, []);
		await eventually(() => field.value === "", "the box empty again");
		await page.user.type(field, "Approve");
		await press(await eventually(() => button(here(), "Decline"), "Decline"));
		await eventually(() => sent.length === 1, "the answer");
		assert.notEqual((sent[0] as [string, { approved?: boolean } | null])[1]?.approved, true);
	});

it("never sends a yes with the keyboard's shortcut in the note", async () => {
	const { page, sent, asked } = await opened([rule2]);
	await eventually(() => button(card("r1"), "Ask a question"), "Ask a question");
	await page.user.type(card("r1")!.querySelector("textarea")!, "approve");
	await page.user.keyboard("{Meta>}{Enter}{/Meta}");
	await eventually(() => asked.length === 1, "the question");
	assert.deepEqual(sent, []);
});

/**
 * Places for the open page's answers, as a browser lays them out: a card under the other, all of it `shift` lower. Each
 * test's page has a window of its own, so this comes after `opened`.
 */
function laidOut() {
	const real = Element.prototype.getBoundingClientRect;
	const layout = { shift: 0 };
	Element.prototype.getBoundingClientRect = function (this: Element) {
		const own = this.closest("[data-ruddir-inbox-card]");
		if (own === null || !this.matches("[data-decision]")) return real.call(this);
		const nth = [...document.querySelectorAll("[data-ruddir-inbox-card]")].indexOf(own);
		const left = this.matches("[data-decision=approve]") ? 0 : 100;
		return new DOMRect(left, nth * 300 + 200 + layout.shift, 90, 32);
	};
	return layout;
}
/** The answer button at a point of the screen. */
const under = (x: number, y: number) =>
	[...document.querySelectorAll("[data-decision]")].find((each) => {
		const { left, right, top, bottom } = each.getBoundingClientRect();
		return x >= left && x <= right && y >= top && y <= bottom;
	});
const down = (target: Element | undefined) => target?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
/** A finger's release: iOS clicks what is under it then, wherever the press began. */
const up = (target: Element | undefined) => {
	target?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, composed: true }));
	target?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail: 1 }));
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const other = { ...rule2, request: "r2" as RequestId, raisedAt: (rule2.raisedAt + 60_000) as EpochMs };

for (const [name, request] of [["Rule 2", rule2], ["send", sending([mail])]] as const)
	it(`approves nothing on a ${name} card that moves between the press and its release, or just before it`, async () => {
		const { sent } = await opened([request]);
		const layout = laidOut();
		const approve = await eventually(() => button(card(request.request), "Approve"), "Approve");
		await wait(500);
		down(approve);
		layout.shift = 120;
		up(approve);
		await eventually(() => document.body.textContent?.includes("That press didn't count. Press again."), "why nothing happened");
		assert.deepEqual(sent, []);
		await wait(500);
		layout.shift = 0;
		down(approve);
		up(approve);
		await wait(150);
		down(approve);
		up(approve);
		await wait(50);
		assert.deepEqual(sent, []);
		await wait(500);
		down(approve);
		up(approve);
		await eventually(() => sent.length === 1, "the answer, once it is still");
	});

it("approves nothing a finger didn't start on: a new card arriving under it, or another card's button", async () => {
	const { sent, change, rows } = await opened([rule2]);
	laidOut();
	await eventually(() => button(card("r1"), "Approve"), "Approve");
	await wait(500);
	down(under(10, 210));
	change([other, ...rows()]);
	await eventually(() => card("r2") ?? button(document, "1 new"), "the new card");
	assert.ok(card("r1")?.contains(under(10, 210) ?? null), "the pressed card is still under the finger");
	up(button(card("r1"), "Decline"));
	button(document, "1 new")!.click();
	const second = await eventually(() => button(card("r2"), "Approve"), "the new card");
	await wait(500);
	down(button(card("r1"), "Approve"));
	up(second);
	await wait(50);
	assert.deepEqual(sent, []);
});

it("still counts a press right after the reader's own scroll", async () => {
	const { sent } = await opened([rule2]);
	const layout = laidOut();
	const approve = await eventually(() => button(card("r1"), "Approve"), "Approve");
	await wait(500);
	const scroller = card("r1")!.parentElement!;
	approve.dispatchEvent(new WheelEvent("wheel", { bubbles: true, composed: true }));
	scroller.scrollTop = 120;
	layout.shift = -120;
	down(approve);
	up(approve);
	await eventually(() => sent.length === 1, "the answer");
});

it("lets the keyboard answer a card that just moved", async () => {
	const { page, sent } = await opened([rule2]);
	const layout = laidOut();
	const approve = await eventually(() => button(card("r1"), "Approve"), "Approve");
	await wait(500);
	layout.shift = 120;
	approve.focus();
	await page.user.keyboard("{Enter}");
	await eventually(() => sent.length === 1, "the answer");
});

for (const [name, request] of [["Rule 2", rule2], ["send", sending([mail])]] as const)
	it(`sends no yes from a ${name} card while it is read again, and says so`, async () => {
		const { press, sent, change, rows, holdReads } = await opened([request]);
		const here = () => card(request.request);
		await eventually(() => button(here(), "Approve"), "Approve");
		const release = holdReads();
		change([...rows()]);
		await wait(50);
		await press(button(here(), "Approve")!);
		await eventually(() => here()?.textContent?.includes("That press didn't count. Press again."), "why nothing happened");
		assert.deepEqual(sent, []);
		release();
		await wait(50);
		assert.deepEqual(sent, [], "the fresh read sends nothing by itself");
		await press(button(here(), "Approve")!);
		await eventually(() => sent.length === 1, "the answer");
	});
