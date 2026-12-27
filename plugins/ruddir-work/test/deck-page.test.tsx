// The deck in a page of a real browser, over the real forms of `ruddir-inbox` and `ruddir-approvals`, which stand beside
// this folder among the plugins. The Inbox is the test's own; the board is a real server's. Run as `workspace-page.test.tsx`.
import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, BACKGROUND_CONTEXT as context, constant, defineFacet, type EpochMs, type JsonValue, type PiRoamPrincipal, type PluginName, Request, type RequestId, RequestInbox, type RequestView, Server, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { createHost, memoryLinkPair } from "@earendil-works/chord";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { ThingPart, useThing } from "@earendil-works/pi-roam/v1/web";
import approvalsWeb from "../../ruddir-approvals/web.tsx";
import inboxWeb from "../../ruddir-inbox/web.tsx";
import { WorkBoardKind, WorkBoardView } from "../contract.ts";
import type { Held } from "../live.tsx";

const row = (id: string, type: string, input: JsonValue, description: string): RequestView => ({
	request: id as RequestId, type, workspace: "w_other" as WorkspaceId, place: "Root", asker: "Builder's agent", why: `Why ${id}`, input, description,
	rule: { kind: "first" }, atLeast: "participant", raisedAt: (Date.now() - 300_000) as EpochMs, expiresAt: (Date.now() + 86_400_000) as EpochMs,
	eligible: 1, answered: 0, canAnswer: true, canWithdraw: false, outcome: null, available: true, youAnswered: false,
});
const ask = row("a1", "ruddir.inbox.ask", { question: "Which door for the Film studio?", choices: ["Front", "Back"] }, "Which door for the Film studio?");
const rule2 = row("r1", "ruddir.approvals.rule2", { category: "spend", summary: "Renew the domain", amountOrTarget: "$12", recommendation: "approve", recommendationNote: "Cheap", reversible: true }, "Renew the domain");
const other = row("x1", "some.other.request", {}, "Something else");

async function opened(first: readonly RequestView[], { width = 1000, locked = false, listMs = () => 0 }: { width?: number; locked?: boolean; listMs?: () => number } = {}) {
	let rows = [...first];
	let turn = 1;
	const told = new Set<() => void>();
	const revisionNow = () => `${turn}.0:a`;
	const change = (next: RequestView[]) => {
		rows = next;
		turn += 1;
		for (const tell of told) tell();
	};
	const sent: unknown[] = [];
	const settle = (request: RequestId, answer: JsonValue) => {
		sent.push([request, answer]);
		const outcome = { kind: "resolved" as const, request, at: Date.now() as EpochMs, result: answer, answers: [] };
		change(rows.map((each) => (each.request === request ? { ...each, canAnswer: false, youAnswered: true, yourAnswer: answer, outcome } : each)));
		return outcome;
	};
	const waiting = () => rows.filter((each) => each.outcome === null);
	const inbox = defineFacet<PiRoamPrincipal>((host) => {
		const admit = { admit: () => constant(allow({})) };
		host.serve(RequestInbox, (_params, _principal, _admission, self) => ({
			revision: self.follow<string>(async (observer, at) => {
				const tell = () => observer.advance({ kind: "value", value: revisionNow(), ops: [["r", revisionNow()]], retired: false }, at);
				told.add(tell);
				return { value: revisionNow(), detach: () => void told.delete(tell) };
			}),
			count: async () => waiting().length,
			page: async () => ({ rows: [] }),
			actionablePage: async () => {
				const now = { rows: waiting() };
				if (listMs() > 0) await new Promise((resolve) => setTimeout(resolve, listMs()));
				return now;
			},
		}), admit);
		host.serve(Request, ({ request }) => ({
			read: async () => rows.find((each) => each.request === request)!,
			answer: async ({ answer }) => settle(request, answer),
			decline: async () => settle(request, null),
			withdraw: async () => Promise.reject(new Error("unused")),
		}), { admit: () => constant(allow({ granted: ["view", "respond"] })) });
	});
	const page = await componentPage({
		as: "editor",
		viewport: { width: 1200, height: 900, phone: false },
		facets: [
			{ name: "ruddir-approvals" as PluginName, facet: approvalsWeb },
			{ name: "ruddir-inbox" as PluginName, facet: inboxWeb },
		],
	});
	// The Inbox is a small server of its own, in the page; everything else is asked of the real one.
	const options = { principalKey: (who: PiRoamPrincipal) => JSON.stringify(who), onError: (error: unknown) => console.error(error) };
	const server = createHost<PiRoamPrincipal>({ ...options, address: Server(), principal: { kind: "server" } });
	const { failed } = await server.load([{ name: "test-inbox", facet: inbox }], context);
	if (failed.length > 0) throw failed[0]!.error;
	const asking = createHost<PiRoamPrincipal>(options);
	await asking.load([], context);
	const [up, down] = memoryLinkPair();
	server.accept(down, { principal: { kind: "person", person: page.person, name: page.name } }, context);
	asking.connect(up, { principal: { kind: "server" } }, context);
	const mine = new Set<string>([RequestInbox.name, Request.name]);
	for (const way of ["hold", "get"] as const) {
		const real = page.host[way] as (...args: { readonly name: string }[]) => unknown;
		const here = (asking[way] as typeof real).bind(asking);
		Object.assign(page.host, { [way]: (...args: { readonly name: string }[]) => (mine.has(args[0]!.name) ? here : real)(...args) });
	}
	const board = await page.make(WorkBoardKind, { name: "Work" });
	let held: Held | undefined;
	function Seeder() {
		const hold = useThing(WorkBoardKind, page.team, board, []);
		if (hold.kind === "ready") held = hold.held as unknown as Held;
		return null;
	}
	page.render(<Seeder />);
	const write = (await eventually(() => held?.can.write, "the board's hold"))!;
	for (const [slug, name, mode] of [["shop", "Shop", "focus"], ["film", "Film studio", "parked"]] as const) await write.upsertProject({ slug, name, mode }, context);
	if (locked) await write.upsertProject({ slug: "client", name: "Client", mode: "parked", private: true }, context);
	page.render(
		<div style={{ inlineSize: `${width}px`, blockSize: "800px", overflow: "auto" }}>
			<ThingPart part={WorkBoardView} thing={board} workspace={page.team} />
		</div>,
	);
	await eventually(() => document.querySelector("[data-ruddir-workspace=brain]"), "the Brain");
	return { page, sent, change, settle, rows: () => rows };
}
async function eventually<T>(look: () => T | null | undefined | false, what: string): Promise<T> {
	for (let n = 0; n < 300; n += 1) {
		const found = look();
		if (found) return found;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	throw new Error(`never: ${what}; the page: ${document.body.textContent}`);
}
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const top = () => $("[data-deck-card]:not([hidden])");
/** What a person sees, not what the attribute says: one card, whatever is mounted. */
const seen = () => [...document.querySelectorAll<HTMLElement>("[data-deck-card]")].filter((each) => each.getClientRects().length > 0).map((each) => each.dataset.deckCard).join();
const isTop = (id: string) => eventually(() => top()?.dataset.deckCard === id && seen() === id, `${id} on top, alone`);
const button = (text: string) => eventually(() => [...(top()?.querySelectorAll("button") ?? [])].find((each) => each.textContent === text && !each.disabled), text);
/** A press counts once the button has been still for a while. */
const still = () => new Promise((resolve) => setTimeout(resolve, 700));
const body = () => document.body.focus();

/** A finger's way over the top card. */
function swipe(from: Element, dx: number, dy = 0) {
	const at = from.getBoundingClientRect();
	const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
	const send = (type: string, on: EventTarget, mx: number, my: number) =>
		on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, pointerId: 7, pointerType: "touch", button: 0, clientX: x + mx, clientY: y + my }));
	send("pointerdown", from, 0, 0);
	for (const part of [0.3, 0.7, 1]) send("pointermove", from, dx * part, dy * part);
	send("pointerup", from, dx, dy);
}

it("answers a question and an approval in place, goes on to the next, and is gone with the last", async () => {
	const { page, sent } = await opened([ask, rule2]);
	await isTop("a1");
	assert.equal($("[data-deck-count]")?.textContent, "1 of 2");
	assert.equal($("[data-ruddir-needs], [data-section=needs], [data-ruddir-needs-me]"), null);
	await page.user.click(await eventually(() => $("[data-ruddir-choice=Back]"), "the choice"));
	await page.user.type(top()!.querySelector("textarea")!, "Tonight");
	await still();
	await page.user.click(await button("Send answer"));
	await isTop("r1");
	assert.equal($("[data-deck-count]"), null);
	assert.ok(top()!.textContent!.includes("Renew the domain"));
	await still();
	await page.user.click(await button("Approve"));
	await eventually(() => $("[data-ruddir-deck]") === null, "no deck");
	assert.deepEqual(sent, [["a1", { choice: "Back", text: "Tonight" }], ["r1", { approved: true }]]);
});

it("drops a card answered in the chat at once, however long Pi takes to list the rest", async () => {
	let ms = 0;
	const { settle } = await opened([ask, rule2], { listMs: () => ms });
	await isTop("a1");
	await eventually(() => $("[data-ruddir-choice=Back]"), "the form");
	ms = 2000;
	const from = performance.now();
	settle("a1" as RequestId, { choice: "Back" });
	await isTop("r1");
	assert.ok(performance.now() - from < 500, `${performance.now() - from} ms`);
	assert.equal($("[data-ruddir-deck]")!.dataset.ruddirDeck, "1");
	await eventually(() => $("[data-deck-card=r1] textarea"), "the next form");
	settle("r1" as RequestId, { approved: true });
	await eventually(() => $("[data-ruddir-deck]") === null, "no deck");
	assert.ok(performance.now() - from < 1900, "before any list came");
	// The slow lists still come, and bring nothing back.
	await new Promise((resolve) => setTimeout(resolve, 2500));
	assert.equal($("[data-ruddir-deck]"), null);
});

it("keeps up while Pi's requests change faster than they are read", async () => {
	const { change, rows } = await opened([ask, rule2], { locked: true, listMs: () => 150 });
	await eventually(() => $("[data-ruddir-deck='2']"), "two cards, shut");
	change(rows().slice(1));
	const busy = setInterval(() => change([...rows()]), 50);
	try {
		await eventually(() => $("[data-ruddir-deck='1']"), "one card");
	} finally {
		clearInterval(busy);
		await new Promise((resolve) => setTimeout(resolve, 300));
	}
});

it("goes round with buttons, keys and swipes, leaves keys in a field alone, and keeps a draft", async () => {
	const { page, sent } = await opened([ask, rule2, other]);
	await isTop("a1");
	await eventually(() => $("[data-ruddir-choice=Back]"), "the choices");
	body();
	await page.user.keyboard("2");
	assert.equal($<HTMLInputElement>("[data-ruddir-choice=Back]")!.checked, true);
	const field = top()!.querySelector("textarea")!;
	await page.user.type(field, "12");
	await page.user.keyboard("{ArrowLeft}{ArrowRight}");
	assert.equal(top()?.dataset.deckCard, "a1");
	assert.equal(field.value, "12");
	field.blur();
	await page.user.keyboard("{ArrowRight}");
	await isTop("r1");
	await page.user.keyboard("1");
	await page.user.click($("[data-deck-next]")!);
	await isTop("x1");
	await page.user.click($("[data-deck-next]")!);
	await isTop("a1");
	assert.equal(top()!.querySelector("textarea")!.value, "12");
	swipe(top()!.querySelector("[data-deck-body]")!, -150, 10);
	await isTop("r1");
	swipe(await button("Approve"), 150);
	await isTop("a1");
	swipe(top()!.querySelector("[data-deck-body]")!, 20, 120);
	assert.equal(top()?.dataset.deckCard, "a1");
	assert.deepEqual(sent, []);
});

/** A mouse's press on whatever is really there, not on the button by name: one that something covers isn't pressed. */
function pressAt(selector: string) {
	const { x, y, width, height } = $(selector)!.getBoundingClientRect();
	const at = { bubbles: true, cancelable: true, composed: true, button: 0, clientX: x + width / 2, clientY: y + height / 2 };
	const hit = document.elementFromPoint(at.clientX, at.clientY)!;
	for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
		const event = type.startsWith("pointer") ? new PointerEvent(type, { ...at, isPrimary: true, pointerId: 1, pointerType: "mouse" }) : new MouseEvent(type, { ...at, detail: 1 });
		hit.dispatchEvent(event);
	}
}

for (const width of [1000, 390]) {
	it(`steps with a mouse on the arrows, there and back, at ${width}px`, async () => {
		await opened([ask, rule2, other], { width });
		const says = (count: string, id: string) => eventually(() => $("[data-deck-count]")?.textContent === count && seen() === id, `${count}, ${id}`);
		await says("1 of 3", "a1");
		for (const [arrow, count, id] of [["next", "2 of 3", "r1"], ["next", "3 of 3", "x1"], ["next", "1 of 3", "a1"], ["prev", "3 of 3", "x1"], ["prev", "2 of 3", "r1"], ["prev", "1 of 3", "a1"]] as const) {
			pressAt(`[data-deck-${arrow}]`);
			await says(count, id);
		}
	});
}

const LONG = "The domain runs out on Friday and the shop links to it, so a lapse breaks the checkout for everyone who comes from the old address, and buying it back later can cost a great deal more than keeping it.";
const long = { ...rule2, why: LONG, input: { ...(rule2.input as object), details: "Registrar: fictional. Renews for one year. ".repeat(6) } } as RequestView;

it("is small: details folded, one line to write in, the answers in one row, and every cut word a press away", async () => {
	const { page, sent } = await opened([long, ask, other]);
	await isTop("r1");
	const answers = await eventually(() => {
		const all = [...top()!.querySelectorAll<HTMLElement>("[data-decision], [data-ruddir-ask-back]")];
		return all.length >= 2 && all;
	}, "the answers");
	await Promise.all(document.getAnimations().map((each) => each.finished));
	const deck = $("[data-ruddir-deck]")!;
	assert.ok(deck.getBoundingClientRect().height <= 210, `${deck.getBoundingClientRect().height}px`);
	assert.equal(top()!.querySelector("[data-deck-body] [aria-expanded]")!.getAttribute("aria-expanded"), "false");
	assert.ok(top()!.querySelector("textarea")!.getBoundingClientRect().height <= 36);
	assert.equal(new Set(answers.map((each) => Math.round(each.getBoundingClientRect().bottom))).size, 1);
	const why = [...top()!.querySelectorAll("p")].find((each) => each.textContent === LONG)!;
	assert.ok(why.scrollHeight > why.clientHeight + 2);
	await page.user.click(await eventually(() => $("[data-deck-card]:not([hidden]) [data-deck-whole]"), "Show all"));
	await eventually(() => why.scrollHeight <= why.clientHeight + 2, "every word");
	assert.deepEqual(sent, []);
});

it("tucks away to a strip and back, and a new request takes no card's place", async () => {
	const { page, change, rows } = await opened([ask]);
	await isTop("a1");
	const tuck = $("[data-deck-tuck]")!;
	assert.equal(tuck.textContent, "1 needs you");
	await page.user.click(tuck);
	assert.equal(top()?.checkVisibility(), false);
	assert.ok($("[data-ruddir-deck]")!.getBoundingClientRect().height <= 48);
	assert.equal(tuck.getBoundingClientRect().height, 36);
	change([rule2, ...rows()]);
	await eventually(() => tuck.textContent === "2 need you", "the new count");
	await page.user.click(tuck);
	assert.equal(top()?.checkVisibility(), true);
	assert.equal(top()?.dataset.deckCard, "a1");
	assert.equal($("[data-deck-count]")?.textContent, "2 of 2");
});

it("leads to the node a card is about, and lights it", async () => {
	const { page } = await opened([rule2, ask]);
	await isTop("r1");
	await eventually(() => $("[data-star=shop]"), "the Brain");
	assert.equal($("[data-lit]"), null);
	body();
	await page.user.keyboard("{ArrowRight}");
	await eventually(() => $("[data-ruddir-middle=film]") && $("[data-lit] [data-star=film]"), "the film lit in the middle");
	await page.user.click($("[data-ruddir-work-view=live]")!);
	assert.equal(top()?.dataset.deckCard, "a1");
	await page.user.click($("[data-deck-node=film]")!);
	await eventually(() => $("[data-ruddir-middle=film]"), "the Brain again");
});

it("shuts what may be private until pressed, and shows Work Only none of it", async () => {
	const { page } = await opened([ask], { locked: true });
	await eventually(() => $("[data-deck-shut]"), "a shut card");
	assert.ok(!document.body.innerHTML.includes("Which door"));
	await page.user.click(await button("Show it here"));
	await eventually(() => top()?.textContent?.includes("Which door"), "its words");
	await page.user.click($("[data-lens=work]")!);
	await eventually(() => $("[data-lens=work][aria-pressed=true]") && $("[data-ruddir-workspace]"), "Work Only");
	await new Promise((resolve) => setTimeout(resolve, 300));
	assert.ok(!document.body.innerHTML.includes("Which door"));
	await page.user.click($("[data-lens=all]")!);
	await eventually(() => $("[data-deck-shut]"), "shut again");
});

it("fits a phone: no sideways overflow, and a thumb hits everything", async () => {
	const { page } = await opened([ask, rule2, other], { width: 390 });
	await isTop("a1");
	const root = $("[data-ruddir-workspace]")!;
	for (const id of ["a1", "r1"]) {
		await isTop(id);
		await eventually(() => top()!.querySelector("textarea"), "its form");
		await Promise.all(document.getAnimations().map((each) => each.finished));
		const { right } = root.getBoundingClientRect();
		const all = [...$("[data-ruddir-deck]")!.querySelectorAll("*")].filter((each) => each.checkVisibility());
		assert.deepEqual(all.filter((each) => each.getBoundingClientRect().right > right + 0.5).map((each) => each.className), []);
		assert.equal(root.scrollWidth, root.clientWidth);
		const small = all.filter((each) => each.matches("button, a, label") && !each.matches("[data-deck-tuck]")).filter((each) => each.getBoundingClientRect().height < 43.5);
		assert.deepEqual(small.map((each) => each.textContent), []);
		assert.ok($("[data-ruddir-deck]")!.getBoundingClientRect().height <= root.clientHeight * 0.67);
		await page.user.click($("[data-deck-next]")!);
	}
});
