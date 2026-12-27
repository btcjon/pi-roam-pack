// The Brain, Live and the thread in a page of a real browser on a real server, the board seeded through its own methods:
// `node --import @earendil-works/pi-roam/v1/testing/register --test --test-force-exit test/workspace-page.test.tsx`, under a
// memory cap. Never give elements to `assert.equal`: when they differ, node prints the whole page.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { AgentConversation, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { ThingPart, useThing } from "@earendil-works/pi-roam/v1/web";
import { useRef } from "react";
import type { Scope } from "../active.tsx";
import { WorkBoardKind, WorkBoardView, type WorkProjectValue } from "../contract.ts";
import { type Held, type StageLabel, useLens } from "../live.tsx";
import { type View, Workspace } from "../workspace.tsx";
import type { LensValue, WorkItemValue, WorkPulseValue } from "../contract.ts";

type Seed = Partial<Omit<WorkProjectValue, "thoughts">> & Pick<WorkProjectValue, "slug" | "name" | "mode">;
const project = (slug: string, name: string, mode: WorkProjectValue["mode"], more: Partial<Seed> = {}): Seed => ({
	slug, name, mode, lastResult: `${name} worked`, nextStep: `${name} goes on`, ...more,
});
const PROJECTS = [
	project("film", "Film", "focus", { links: ["shop"] }),
	project("shop", "Shop", "moving", { links: ["film"] }),
	project("client", "Client", "moving", { private: true, lastResult: "SECRET", nextStep: "SECRET", needsJon: "SECRET" }),
	project("land", "Land", "parked"),
];

async function opened(projects: readonly Seed[], { width = 1000, broken = false, phone = false, as = "editor" }: { width?: number; broken?: boolean; phone?: boolean; as?: "editor" | "owner" } = {}) {
	const page = await componentPage({ as, viewport: phone ? { width, height: 844, phone } : { width: 1200, height: 900, phone }, ...(broken ? { expectErrors: "the pulse is refused" } : {}) });
	const board = await page.make(WorkBoardKind, { name: "Work" });
	let held: Held | undefined;
	function Seeder() {
		const hold = useThing(WorkBoardKind, page.team, board, []);
		if (hold.kind === "ready") held = hold.held as unknown as Held;
		return null;
	}
	page.render(<Seeder />);
	const write = (await eventually(() => held?.can.write, "the board's hold"))!;
	for (const each of projects) await write.upsertProject(each, context);
	if (projects.length > 0) {
		await write.addThought({ slug: "film", text: "Keep it short", kind: "decision" }, context);
		await write.createItem({ title: "Faster order pages", project: "shop" }, context);
	}
	page.render(
		<div style={{ inlineSize: `${width}px`, blockSize: "800px", overflow: "auto" }}>
			<ThingPart part={WorkBoardView} thing={board} workspace={page.team} />
		</div>,
	);
	await eventually(() => document.querySelector("[data-ruddir-workspace=brain]"), "the Brain");
	await page.loaded();
	if (broken) {
		// The next read, as when the reader comes back to the tab.
		page.calls.refuse(WorkBoardKind, "getPulse", new Error("no"));
		document.dispatchEvent(new Event("visibilitychange"));
	}
	return { page };
}
async function eventually<T>(look: () => T | null | undefined | false, what: string): Promise<T> {
	for (let n = 0; n < 300; n += 1) {
		const found = look();
		if (found) return found;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	throw new Error(`never: ${what}; the page: ${document.body.textContent}`);
}
const says = (text: string) => eventually(() => document.body.textContent?.includes(text), text);
const button = (name: string) =>
	eventually(() => [...document.querySelectorAll("button")].find((each) => (each.getAttribute("aria-label") ?? each.textContent) === name), name);
const row = (slug: string) => document.querySelector<HTMLButtonElement>(`[data-project="${slug}"]`);
const star = (slug: string) => document.querySelector<HTMLButtonElement>(`[data-star="${slug}"]`);
const tab = (name: string) => document.querySelector<HTMLButtonElement>(`[data-ruddir-work-view="${name}"]`)!;
const mid = () => document.querySelector<HTMLElement>("[data-ruddir-middle], [data-ruddir-plex]");
const thread = () => document.querySelector<HTMLElement>("[data-ruddir-thread]");
const middle = () => mid()?.dataset.ruddirPlex ?? mid()?.dataset.ruddirMiddle;
const text = () => document.body.textContent ?? "";
const parts = () => [...document.querySelectorAll<HTMLElement>("[data-section]")].map((each) => each.dataset.section);

it("opens on the Brain; Live says that nothing runs, what changed lately, and what is going", async () => {
	const { page } = await opened(PROJECTS);
	assert.equal(tab("brain").getAttribute("aria-pressed"), "true");
	assert.equal(tab("now"), null);
	assert.equal(middle(), "film");
	await page.user.click(tab("live"));
	assert.deepEqual(parts(), ["running", "lately", "going"]);
	await says("Nothing is running.");
	assert.ok(document.querySelector("[data-section=lately] [data-item]")!.textContent!.includes("Faster order pages"));
	assert.deepEqual([...document.querySelectorAll<HTMLElement>("[data-project]")].map((each) => each.dataset.project), ["film", "client", "shop"]);
});

it("shows nothing of a private project but its name", async () => {
	const { page } = await opened(PROJECTS);
	await page.user.click(tab("live"));
	await page.user.click(row("client")!);
	await says("Only its name shows here");
	assert.ok(!document.body.innerHTML.includes("SECRET"));
});

it("says so when chats can't be read", async () => {
	const { page } = await opened(PROJECTS, { broken: true });
	await page.user.click(tab("live"));
	await says("Can't read what's working right now");
	assert.ok(!text().includes("Nothing is running"));
});

it("shows what a project asks in Live and in Active", async () => {
	const { page } = await opened(PROJECTS.map((each) => (each.slug === "shop" ? { ...each, needsJon: "Which name?" } : each)));
	await page.user.click(document.querySelector("[data-ruddir-scope=active]")!);
	assert.ok([...document.querySelectorAll("[data-need]")].some((each) => each.textContent!.includes("Which name?")));
	await page.user.click(tab("live"));
	assert.ok(row("shop")!.textContent!.includes("1 decision"));
	await page.user.click(row("shop")!);
	assert.equal(thread()?.dataset.ruddirThread, "shop");
	await says("Answer in the chat.");
});

it("keeps the chosen project from Live to the Brain and back, with its thread", async () => {
	const { page } = await opened(PROJECTS);
	await page.user.click(tab("live"));
	await page.user.click(row("film")!);
	for (const part of ["Film goes on", "Film worked", "Decision", "Keep it short", "Shop"]) assert.ok(thread()!.textContent!.includes(part), part);
	assert.equal(thread()!.textContent!.split("Keep it short").length, 2);
	assert.equal(document.activeElement?.textContent, "Film");
	await page.user.click(await button("Jump to Brain"));
	await eventually(() => star("shop"), "the shop beside the film");
	assert.equal(middle(), "film");
	assert.equal(star("land"), null);
	await eventually(() => text().includes("related"), "how they are connected");
	await page.user.click(star("shop")!);
	await eventually(() => thread()?.dataset.ruddirThread === "shop", "the shop's thread");
	assert.equal(middle(), "shop");
	await page.user.click(tab("live"));
	assert.equal(row("shop")!.getAttribute("aria-current"), "true");
	await page.user.keyboard("{Escape}");
	assert.equal(thread(), null);
});

const WORLD = [
	project("world", "My World", "parked", { nodeType: "realm" }),
	project("work", "Work", "parked", { nodeType: "realm", parent: "world" }),
	project("home", "Home", "parked", { nodeType: "realm", parent: "world", zone: "personal" }),
	project("film", "Film", "focus", { parent: "work", pinned: true, edges: [{ to: "shop", kind: "depends_on" }, { to: "run", kind: "inspired_by" }] }),
	project("cut", "First cut", "parked", { parent: "film" }),
	project("shop", "Shop", "moving", { parent: "work" }),
	project("run", "Marathon", "moving", { parent: "home" }),
	project("land", "Land", "parked"),
];
const nodes = () => [...document.querySelectorAll<HTMLElement>("[data-plex-node]")].map((each) => each.dataset.plexNode);

it("stands a node's four gates one under the other on a phone, with pins and a way back", async () => {
	const { page } = await opened(WORLD, { width: 390 });
	assert.equal(middle(), "film");
	assert.equal(document.querySelector(".react-flow"), null);
	assert.deepEqual([...document.querySelectorAll<HTMLElement>("[data-path]")].map((each) => each.textContent), ["My World", "Work"]);
	assert.deepEqual(nodes(), ["run", "shop", "cut"]);
	for (const words of ["depends on", "inspired by"]) assert.ok(text().includes(words), words);
	await page.user.click(document.querySelector("[data-plex-node=shop]")!);
	assert.equal(middle(), "shop");
	assert.ok(text().includes("needed by"));
	await page.user.click(await button("Back to Film"));
	assert.equal(middle(), "film");
	await page.user.click(document.querySelector("[data-path=world]")!);
	assert.deepEqual(nodes(), ["home", "work"]);
	assert.ok(document.querySelector("[data-unplaced=land]"));
	await page.user.click(await button("Pin My World"));
	await eventually(() => document.querySelector("[data-pin=world]"), "the new pin");
	await Promise.all(document.getAnimations().map((each) => each.finished));
	const root = document.querySelector("[data-ruddir-workspace]")!;
	const small = [...root.querySelectorAll("button, a")].filter((each) => {
		const { width, height } = each.getBoundingClientRect();
		return width > 0 && (width < 44 || height < 44);
	});
	assert.deepEqual(small.map((each) => each.textContent), []);
	const edge = root.getBoundingClientRect().right;
	assert.deepEqual([...root.querySelectorAll("*")].filter((each) => each.getBoundingClientRect().right > edge + 0.5 || each.scrollWidth > each.clientWidth + 1 && /auto|scroll/u.test(getComputedStyle(each).overflowX)).map((each) => each.className), []);
	await page.user.click(document.querySelector("[data-pin=film]")!);
	await page.user.click(await button("Open what is live in Film"));
	assert.equal(thread()?.dataset.ruddirThread, "film");
});

it("shows only work through the work lens, keeps the view, and is still on after a reload", async () => {
	const { page } = await opened(WORLD, { width: 1100 });
	await eventually(() => star("run"), "the marathon beside the film");
	await page.user.click(document.querySelector("[data-lens=work]")!);
	await eventually(() => document.querySelector("[data-lens=work][aria-pressed=true]") && star("shop"), "the work lens in the Brain");
	assert.equal(star("run"), null);
	assert.ok(!/Marathon|Home/u.test(document.body.innerHTML));
	assert.equal(localStorage.getItem("ruddir.work.lens"), "work");
	await page.user.click(tab("live"));
	await eventually(() => row("shop"), "Live through the work lens");
	assert.equal(row("run"), null);
	await page.user.click(document.querySelector("[data-lens=all]")!);
	await eventually(() => row("run"), "All Mine");
});

const MAYBE = [
	...WORLD.map((each) => (each.slug === "film" ? { ...each, nextStep: "Put it on Cloudflare" } : each)),
	project("site", "Company site", "parked", { parent: "work", nextStep: "Move to Cloudflare" }),
	project("race", "Race photos", "parked", { parent: "home", nextStep: "Upload to Cloudflare" }),
];
const ghosts = () => [...document.querySelectorAll<HTMLElement>("[data-ghost]")].map((each) => each.dataset.ghost).sort();
const fits = () => {
	const root = document.querySelector("[data-ruddir-workspace]")!;
	const { right } = root.getBoundingClientRect();
	return [...root.querySelectorAll("[data-ghost], [data-ghost] *")].every((each) => each.getBoundingClientRect().right <= right + 0.5);
};

for (const width of [1100, 390])
	it(`suggests connections for the middle alone, keeps one and dismisses one (${width} px)`, async () => {
		const { page } = await opened(MAYBE, { width });
		await eventually(() => ghosts().length === 2, "two ghosts");
		assert.deepEqual(ghosts(), ["race", "site"]);
		await says("Both mention Cloudflare");
		assert.ok(fits());
		if (width === 390) {
			await Promise.all(document.getAnimations().map((each) => each.finished));
			const small = [...document.querySelectorAll("[data-ghost] button")].filter((each) => {
				const box = each.getBoundingClientRect();
				return box.width < 44 || box.height < 44;
			});
			assert.equal(small.length, 0);
		}
		await page.user.click(document.querySelector(width === 390 ? "[data-lens=all]" : "[data-lens=work]")!);
		await eventually(() => ghosts().join() === "site", "the work ghost alone");
		assert.ok(!document.body.innerHTML.includes("Race photos"));
		await page.user.click(await button("Keep Company site as connected"));
		await eventually(() => (width === 390 ? nodes().includes("site") : star("site")), "the kept one as a real connection");
		assert.deepEqual(ghosts(), []);
		await page.user.click(document.querySelector(width === 390 ? "[data-lens=work]" : "[data-lens=all]")!);
		await eventually(() => ghosts().join() === "race", "the one at home");
		// What the work lens hid is still connected.
		assert.ok(width === 390 ? nodes().includes("run") : star("run"));
		await page.user.click(await button("Dismiss Race photos"));
		await eventually(() => ghosts().length === 0, "no ghost left");
		await page.user.click(width === 390 ? document.querySelector("[data-plex-node=shop]")! : star("shop")!);
		await page.user.click(await button("Back to Film"));
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.deepEqual(ghosts(), []);
	});

it("changes the focus, says what became of the old one, and undoes both", async () => {
	const { page } = await opened(PROJECTS);
	await page.user.click(tab("live"));
	await page.user.click(row("shop")!);
	(await button("Focus on Shop")).focus();
	await page.user.keyboard("{Enter}");
	await says("Shop is in focus. Film is now active.");
	assert.equal(row("shop")!.dataset.mode, "focus");
	await page.user.click(await button("Undo"));
	await eventually(() => row("film")!.dataset.mode === "focus", "the old focus");
	assert.equal(row("shop")!.dataset.mode, "moving");
});

it("finds a node from Live and from Active, and puts it in the middle", async () => {
	const { page } = await opened(PROJECTS);
	for (const from of ["[data-ruddir-work-view=live]", "[data-ruddir-scope=active]"]) {
		await page.user.click(document.querySelector(from)!);
		await page.user.click(document.querySelector("input")!);
		await page.user.keyboard("xyz");
		await says("Nothing matches");
		await page.user.keyboard("{Escape}");
		await page.user.click(document.querySelector("input")!);
		await page.user.keyboard("lan{Enter}");
		await eventually(() => middle() === "land", "the land in the middle");
		await page.user.click(await button("Back to Film"));
	}
});

it("opens a Work item on the board, and keeps the board behind the other views", async () => {
	const { page } = await opened(PROJECTS);
	await page.user.click(tab("live"));
	await page.user.click(document.querySelector("[data-item]")!);
	await eventually(() => document.querySelector('[data-work-item] [aria-expanded="true"]'), "the item open");
	await page.user.click(tab("live"));
	assert.ok(document.querySelector('[data-work-item]')?.closest("[hidden]") !== null);
});

it("has kind words before the first project", async () => {
	await opened([]);
	await says("No projects here yet");
});

for (const width of [1100, 390])
	it(`unpins with one press on the pin itself, for good, and pins again at the node (${width} px)`, async () => {
		const { page } = await opened(WORLD.map((each) => (each.slug === "shop" ? { ...each, pinned: true } : each)), { width });
		const pins = () => [...document.querySelectorAll<HTMLElement>("[data-pin]")].map((each) => each.dataset.pin);
		await eventually(() => pins().length === 2, "both pins");
		if (width === 390) await fitsAPhone();
		await page.user.click(await button("Unpin Shop"));
		await eventually(() => pins().join() === "film", "the film's pin alone");
		// It only takes the pin off: the middle stays.
		assert.equal(middle(), "film");
		// What the server keeps, not what the page believes: the other lens is read anew.
		await page.user.click(document.querySelector(width === 390 ? "[data-lens]" : "[data-lens=work]")!);
		await eventually(() => document.querySelector(width === 390 ? "[data-lens=work]" : "[data-lens=work][aria-pressed=true]") && pins().join() === "film", "still one pin");
		const toggle = () => document.querySelector<HTMLButtonElement>("[data-ruddir-pin=film]");
		// An icon alone, its words for the pointer and a screen reader.
		const says = (what: string) => toggle()?.textContent === "" && toggle()?.title === what && toggle()?.getAttribute("aria-label") === what;
		assert.ok(says("Unpin Film"));
		await page.user.click(toggle()!);
		await eventually(() => pins().length === 0 && says("Pin Film"), "no pin");
		await page.user.click(toggle()!);
		await eventually(() => pins().join() === "film" && says("Unpin Film"), "the pin again");
	});

for (const width of [1100, 390])
	it(`moves a node to another realm in its thread, by what the lens shows (${width} px)`, async () => {
		const { page } = await opened(WORLD, { width });
		await page.user.click(await eventually(() => document.querySelector("[data-ruddir-live=film]"), "the way to the thread"));
		const pick = () => document.querySelector<HTMLSelectElement>("[data-ruddir-move=film]")!;
		const places = () => [...pick().options].map((each) => each.textContent);
		await eventually(() => document.querySelector("[data-ruddir-move=film]"), "Move to…");
		const choose = (slug: string) => {
			pick().value = slug;
			pick().dispatchEvent(new Event("change", { bubbles: true }));
		};
		assert.deepEqual(places(), ["Under nothing", "My World", "My World › Home", "My World › Work"]);
		assert.equal(pick().value, "work");
		assert.ok(await button("Make Film active"));
		if (width === 390) assert.ok(pick().getBoundingClientRect().height >= 44 && pick().getBoundingClientRect().right <= 390);
		choose("home");
		await says("Film is now under Home. Work Only no longer shows it.");
		await eventually(() => pick().value === "home", "its new place");
		assert.equal(thread()?.dataset.ruddirThread, "film");
		choose("work");
		await says("Film is now under Work. Work Only shows it now.");
		await page.user.keyboard("{Escape}");
		await page.user.click(document.querySelector(width === 390 ? "[data-lens]" : "[data-lens=work]")!);
		await page.user.click(await eventually(() => document.querySelector("[data-ruddir-live=film]"), "the film through the work lens"));
		await eventually(() => document.querySelector("[data-ruddir-move=film]") && !places().some((each) => each!.includes("Home")), "work's places alone");
	});

for (const width of [1100, 390])
	it(`asks Mia from the middle node in a window: Enter sends, Escape and the backdrop close (${width} px)`, async () => {
		const { page } = await opened(WORLD, { width, as: "owner", phone: width === 390 });
		const by = { kind: "person", person: page.person } as const;
		await page.things.makeWorkspace({ workspace: page.pi, kind: SessionWorkspace.name, name: "Mia", input: {}, by });
		const opener = await eventually(() => document.querySelector<HTMLButtonElement>("[data-ruddir-ask=film]"), "the button");
		assert.equal(opener.getAttribute("aria-label"), "Ask Mia about Film");
		assert.equal(opener.title, "Ask Mia");
		const pin = document.querySelector<HTMLElement>("[data-ruddir-pin=film]")!;
		assert.deepEqual([opener.offsetWidth, opener.offsetHeight, pin.offsetWidth, pin.offsetHeight], Array(4).fill(width === 390 ? 44 : 28));
		const name = document.querySelector("[data-star=film] b, [data-ruddir-plex] h2")!.getBoundingClientRect();
		const tools = opener.parentElement!.getBoundingClientRect();
		assert.ok(tools.bottom <= name.top || tools.left >= name.right, "clear of the name");
		if (width === 390) await fitsAPhone();
		const shown = () => document.querySelector<HTMLDialogElement>("[data-ruddir-ask-window=film]");
		const field = () => shown()!.querySelector("input")!;
		const open = async () => {
			await page.user.click(opener);
			await eventually(() => shown()?.open && document.activeElement === field(), "the window, its field ready");
		};
		await open();
		assert.equal(shown()!.querySelector("h2")!.textContent, "Ask Mia about Film");
		const box = shown()!.getBoundingClientRect();
		assert.ok(box.left >= 16 && box.right <= innerWidth - 16 && Math.abs(box.left + box.right - innerWidth) < 2, `${box.left} to ${box.right} of ${innerWidth}`);
		assert.ok(document.documentElement.scrollWidth <= innerWidth);
		if (width === 390) for (const each of shown()!.querySelectorAll("button, input")) assert.ok(each.getBoundingClientRect().height >= 43.5);
		await page.user.keyboard("{Escape}");
		await eventually(() => shown() === null, "closed by Escape");
		await open();
		shown()!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
		shown()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		await eventually(() => shown() === null, "closed by the backdrop");
		await open();
		await page.user.keyboard("What is next?");
		await eventually(() => !shown()!.querySelector<HTMLButtonElement>("[type=submit]")!.disabled, "her chat to take it");
		await page.user.keyboard("{Enter}");
		await eventually(() => shown()?.textContent!.includes("Sent to Mia ✓"), "that it went");
		await eventually(() => shown() === null, "closed once sent");
		const sent = page.calls.log.filter(({ method }) => method === "submit").map(({ args }) => args[0] as { parts: string[] });
		assert.deepEqual(sent.map(({ parts }) => parts), [["[MyBrain · Film (film)] What is next?"]]);
	});

it("shows a connection's kind as an icon, its words and note at a press", async () => {
	const { page } = await opened(WORLD.map((each) => (each.slug === "film" ? { ...each, edges: [{ to: "shop", kind: "depends_on", note: "Sells the prints" }] } : each)), { width: 1100 });
	const badge = await eventually(() => document.querySelector<HTMLButtonElement>("[data-ruddir-jump=shop]"), "the badge");
	const words = () => badge.querySelector("span")!;
	assert.deepEqual([badge.offsetWidth, badge.offsetHeight, badge.querySelectorAll("svg").length], [22, 22, 1]);
	assert.equal(words().checkVisibility({ visibilityProperty: true }), false);
	await page.user.click(badge);
	await eventually(() => words().checkVisibility({ visibilityProperty: true }), "its words");
	assert.equal(words().textContent, "depends onSells the prints");
	assert.equal(badge.getAttribute("aria-expanded"), "true");
	await page.user.click(document.querySelector("[data-ruddir-work-view=brain]")!);
	await eventually(() => badge.getAttribute("aria-expanded") === "false", "closed by a press elsewhere");
});

const FILM_ASSETS: NonNullable<WorkProjectValue["assets"]> = [
	{ label: "Film site", kind: "live", target: "https://film.example/" },
	{ label: "Card", kind: "card", target: "~/.config/pi/projects/a-rather-long-name-for-a-folder/and-another-one/film.md" },
	{ label: "Marathon plan", kind: "notion", target: "https://notion.so/plan" },
];
for (const width of [1100, 390])
	it(`sends a line about a node into Mia's real chat, and folds its assets (${width} px)`, async () => {
		const { page } = await opened(WORLD.map((each) => (each.slug === "film" ? { ...each, assets: FILM_ASSETS } : each)), { width, as: "owner" });
		const by = { kind: "person", person: page.person } as const;
		await page.user.click(await eventually(() => document.querySelector("[data-ruddir-live=film]"), "the way to the thread"));
		await eventually(thread, "the thread");
		const line = () => document.querySelector<HTMLFormElement>("[data-ruddir-ask-mia=film]");
		assert.equal(line(), null, "no chat of Mia's: no line");
		await page.things.makeWorkspace({ workspace: page.pi, kind: SessionWorkspace.name, name: "Mia", input: {}, by });
		await eventually(line, "the line to Mia");
		const field = () => line()!.querySelector("input")!;
		const press = () => line()!.querySelector("button")!;
		if (width === 390) await fitsAPhone();
		await page.user.click(field());
		await page.user.keyboard("What is next?");
		await eventually(() => !press().disabled, "her chat to take it");
		// Refused once: the words stay, and the same message goes again.
		page.calls.refuse(AgentConversation, "submit", new Error("no"));
		await page.user.keyboard("{Enter}");
		await says("Not sent. Your words are still here");
		assert.equal(field().value, "What is next?");
		await page.user.click(press());
		await eventually(() => line()!.textContent!.includes("Sent to Mia ✓"), "that it went");
		assert.equal(field().value, "");
		const sent = page.calls.log.filter(({ method }) => method === "submit").map(({ args }) => args[0] as { parts: string[]; requestId: string });
		assert.deepEqual(sent.at(-1)!.parts, ["[MyBrain · Film (film)] What is next?"]);
		assert.equal(new Set(sent.map(({ requestId }) => requestId)).size, 1);
		assert.equal(thread()?.dataset.ruddirThread, "film");

		const folded = () => document.querySelector<HTMLDetailsElement>("[data-ruddir-assets]")!;
		assert.equal(folded().open, false);
		await page.user.click(folded().querySelector("summary")!);
		assert.ok(folded().textContent!.startsWith("Assets (3)"));
		assert.equal(folded().querySelector<HTMLAnchorElement>("[data-asset=live]")!.href, "https://film.example/");
		assert.equal(folded().querySelector("[data-asset=card]")!.tagName, "BUTTON");
		if (width === 390) await fitsAPhone();
		await page.user.click(document.querySelector(width === 390 ? "[data-lens]" : "[data-lens=work]")!);
		await page.user.click(await eventually(() => document.querySelector("[data-ruddir-live=film]"), "the film through the work lens"));
		await eventually(() => folded()?.textContent!.startsWith("Assets (2)"), "work's assets alone");
		assert.ok(!document.body.innerHTML.includes("Marathon"));
	});

/* ------------------------ Agents at work: the pulse is the test's own ------------------------ */

const minutes = (count: number) => new Date(Date.now() - count * 60_000).toISOString();
const whole = (slug: string, name: string, mode: WorkProjectValue["mode"], more: Partial<WorkProjectValue> = {}): WorkProjectValue => ({
	slug, name, mode, lastResult: "", nextStep: `${name} goes on with the next thing on a rather long list`, needsJon: "", private: false, updatedAt: minutes(60 * 24 * 30), ...more,
});
const BUSY_PROJECTS = [
	whole("world", "My World", "parked", { nodeType: "realm", updatedAt: minutes(1) }),
	whole("edgepilot", "EdgePilot", "focus", { parent: "world" }),
	whole("pi-roam", "Pi Roam", "moving", { parent: "world", updatedAt: minutes(50), needsJon: "Which icon?" }),
	whole("shop", "Young Official shop", "parked", { parent: "world" }),
	whole("marathon", "Marathon", "parked", { parent: "world", zone: "personal", updatedAt: minutes(5) }),
	whole("land", "Quiet land", "parked", { parent: "world" }),
];
const PULSE: WorkPulseValue = {
	at: minutes(0),
	activity: [{ id: "1", itemId: "w1", project: "pi-roam", action: "stage→live", by: "Builder", summary: "Done", at: minutes(40) }],
	running: [
		{ sessionId: "s_mia", name: "Mia", state: "working", at: minutes(0) },
		{ sessionId: "s_ep", name: "EdgePilot: film, deeper pages and the application text", project: "edgepilot", state: "working", doing: "thinking", elapsedMs: 754_000, model: "claude-opus-5-6", at: minutes(0) },
		{ sessionId: "s_run", name: "Marathon shoes", project: "marathon", state: "idle", at: minutes(15) },
	],
	agents: [
		{ id: "s_mia 2", sessionId: "s_mia", conversation: "2", session: "Mia", name: "t231 Opus: build unified ruddir-genui (A2UI v1.0 + OpenUI)", state: "working", doing: "tools", elapsedMs: 4_000_000, model: "claude-opus-5-6", at: minutes(0) },
		{ id: "s_mia 3", sessionId: "s_mia", conversation: "3", session: "Mia", name: "t232 Shop labels", project: "shop", state: "working", doing: "thinking", elapsedMs: 60_000, at: minutes(0) },
		{ id: "s_mia 4", sessionId: "s_mia", conversation: "4", session: "Mia", name: "t228 Pi Roam rail", project: "pi-roam", state: "finished", at: minutes(12) },
		{ id: "s_mia 5", sessionId: "s_mia", conversation: "5", session: "Mia", name: "t227 Send gate", state: "failed", at: minutes(25) },
	],
	locked: 1,
};
/** What `getPulse` answers Work Only, as `pulse.test.ts` proves it. */
const WORK_PULSE: WorkPulseValue = {
	...PULSE, locked: undefined, running: PULSE.running.filter(({ project }) => project === "edgepilot"),
	agents: PULSE.agents.filter(({ project }) => project !== undefined).map(({ sessionId: _s, conversation: _c, session: _n, id: _i, ...rest }) => ({ ...rest, id: `agent ${rest.name}` })),
};
const ITEM: WorkItemValue = { id: "w1", title: "Rail opens beside the chat", wish: "", worksWhen: "", stage: "live", priority: "normal", owner: "", proof: { status: "works" }, createdAt: minutes(400), updatedAt: minutes(40), project: "pi-roam" };

async function busy(width: number) {
	localStorage.removeItem("ruddir.work.lens");
	const page = await componentPage({ as: "editor", viewport: { width: 1200, height: 900, phone: false } });
	const board = await page.make(WorkBoardKind, { name: "Work" });
	function Page() {
		const hold = useThing(WorkBoardKind, page.team, board, []);
		const [lens, setLens] = useLens();
		const at = useRef<{ view: View; scope: Scope }>({ view: "brain", scope: "all" });
		if (hold.kind !== "ready") return null;
		const real = hold.held as unknown as Held;
		const read = { getPulse: async (input: { lens?: LensValue }) => (input.lens === "work" ? WORK_PULSE : PULSE), suggestJumps: async () => [] };
		const held = { ...real, can: { ...real.can, read } } as unknown as Held;
		const projects = lens === "work" ? BUSY_PROJECTS.filter(({ zone }) => zone !== "personal") : BUSY_PROJECTS;
		return <Workspace at={at} board={() => null} data={{ projects, items: [ITEM], ideas: [] }} held={held} key={lens} lens={lens} setLens={setLens} stageLabel={{ live: "Live" } as StageLabel} />;
	}
	page.render(<div style={{ inlineSize: `${width}px`, blockSize: "800px" }}><Page /></div>);
	await eventually(() => document.querySelector("[data-ruddir-workspace=brain]"), "the Brain");
	return page;
}
const active = () => [...document.querySelectorAll<HTMLElement>("[data-active-node]")].map((each) => each.dataset.activeNode);
/** Nothing out of the stage's sides, nothing that scrolls sideways, nothing a thumb would miss. */
async function fitsAPhone() {
	await Promise.all(document.getAnimations().map((each) => each.finished));
	const root = document.querySelector("[data-ruddir-workspace]")!;
	const { left, right } = root.getBoundingClientRect();
	const seen = [...root.querySelectorAll("*")].filter((each) => each.checkVisibility());
	const out = seen.filter((each) => each.getBoundingClientRect().right > right + 0.5 || each.getBoundingClientRect().left < left - 0.5 || (each.scrollWidth > each.clientWidth + 1 && /auto|scroll/u.test(getComputedStyle(each).overflowX)));
	assert.deepEqual(out.map((each) => `${each.tagName} ${each.textContent}`), []);
	const small = seen.filter((each) => each.matches("button, a")).filter((each) => each.getBoundingClientRect().width < 43.5 || each.getBoundingClientRect().height < 43.5);
	assert.deepEqual(small.map((each) => each.textContent), []);
}

for (const width of [1100, 390])
	it(`Live shows chats with their background agents, what ended, and a way to each (${width} px)`, async () => {
		const page = await busy(width);
		await page.user.click(tab("live"));
		await says("t231 Opus");
		const running = document.querySelector("[data-section=running]")!;
		assert.deepEqual([...running.querySelectorAll<HTMLElement>("[data-ruddir-session], [data-ruddir-agent]")].map((each) => each.dataset.ruddirSession ?? each.dataset.ruddirAgent), ["s_ep", "s_mia", "s_mia 2", "s_mia 3"]);
		for (const words of ["Thinking · 12 min", "2 background agents at work", "Using tools · 1 hr 6 min", "1 private one at work"]) assert.ok(running.textContent!.includes(words), words);
		const lately = document.querySelector("[data-section=lately]")!;
		assert.deepEqual([...lately.querySelectorAll("li b")].map((each) => each.textContent), ["t228 Pi Roam rail", "Marathon shoes", "t227 Send gate", "Rail opens beside the chat"]);
		assert.ok(lately.textContent!.includes("Failed · 25 minutes ago"));
		assert.match(running.querySelector<HTMLAnchorElement>("[data-ruddir-session=s_ep]")!.href, /s_ep/u);
		assert.match(running.querySelector<HTMLAnchorElement>('[data-ruddir-agent="s_mia 3"]')!.href, /s_mia.*~side\/pi\.subagents\.pane\/3/u);
		if (width === 390) await fitsAPhone();
		await page.user.click(running.querySelector("[data-live-node=shop]")!);
		await eventually(() => middle() === "shop", "the shop in the Brain");
		await page.user.click(document.querySelector("[data-lens]" + (width === 390 ? "" : "[data-lens=work]"))!);
		await page.user.click(await eventually(() => tab("live"), "Live"));
		await eventually(() => document.querySelector('[data-ruddir-agent="agent t232 Shop labels"]'), "the shop's agent alone");
		assert.ok(!/Mia|t231|Marathon|private/u.test(document.querySelector("[data-ruddir-workspace] [data-section]")!.parentElement!.innerHTML));
		assert.equal(document.querySelector('a[data-ruddir-agent]'), null);
	});

for (const width of [1100, 390])
	it(`Active shows what is worked on, the live first, and opens a node with its gates (${width} px)`, async () => {
		const page = await busy(width);
		await eventually(() => middle() === "edgepilot", "the focus in the middle");
		await page.user.click(document.querySelector("[data-ruddir-scope=active]")!);
		await eventually(() => active().length === 4, "the active nodes");
		// Two at work, then by what changed last: a finished agent 12 minutes ago, a chat's and the card's own change.
		assert.deepEqual(active(), ["edgepilot", "shop", "marathon", "pi-roam"]);
		assert.equal(mid(), null);
		if (width === 390) await fitsAPhone();
		await page.user.click(document.querySelector("[data-active-node=shop]")!);
		await eventually(() => middle() === "shop", "the shop with its gates");
		assert.equal(document.querySelector("[data-ruddir-scope=all]")!.getAttribute("aria-pressed"), "true");
		await page.user.click(document.querySelector("[data-ruddir-live=shop]")!);
		await says("t232 Shop labels");
		assert.equal(thread()?.dataset.ruddirThread, "shop");
		await page.user.keyboard("{Escape}");
		await page.user.click(document.querySelector("[data-ruddir-scope=active]")!);
		await page.user.click(document.querySelector("[data-lens]" + (width === 390 ? "" : "[data-lens=work]"))!);
		await eventually(() => active().length === 3, "Active through the work lens, still on");
		assert.ok(!document.body.innerHTML.includes("Marathon"));
		await page.user.click(document.querySelector("[data-ruddir-scope=all]")!);
		await eventually(() => middle() === "edgepilot", "all of it again");
	});

for (const width of [1100, 390])
	it(`copies a node's reference at a right-click and from its thread, and says so briefly (${width} px)`, async () => {
		await opened(WORLD, { width });
		const wrote: string[] = [];
		let shut = false;
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: async (words: string) => (shut ? Promise.reject(new Error("shut")) : void wrote.push(words)) },
		});
		const toast = () => document.querySelector<HTMLElement>("[data-ruddir-copied]")!;
		/** Whether the browser's own menu was kept away. */
		const menu = (at: Element) => !at.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
		const node = (slug: string) => document.querySelector(width === 390 && slug !== "film" ? `[data-plex-node=${slug}]` : `:not(button)[data-copy-node=${slug}] button`)!;
		for (const [slug, name] of [["film", "Film"], ["shop", "Shop"], ["cut", "First cut"]] as const) {
			assert.ok(menu(node(slug)), slug);
			await eventually(() => toast().textContent === `Copied ${slug} ✓` && toast().dataset.shown === "", "the toast");
			assert.equal(wrote.at(-1), `[MyBrain · ${name} (${slug})]`);
		}
		assert.ok(menu(document.querySelector("[data-pin]")!), "a pin");
		if (width === 1100) assert.ok(menu(document.querySelector("[data-place=parent] button")!), "a parent");
		assert.equal(middle(), "film", "a right-click goes nowhere");
		assert.equal(menu(document.querySelector("[data-ruddir-work-view=brain]")!), false, "elsewhere the menu stays");
		assert.equal(getComputedStyle(toast()).pointerEvents, "none");
		await eventually(() => toast().dataset.shown === undefined, "the toast to go");

		document.querySelector<HTMLElement>("[data-ruddir-live=film]")!.click();
		const id = await eventually(() => document.querySelector<HTMLElement>("[data-ruddir-copy-id=film]"), "Copy ID");
		if (width === 390) assert.ok(id.offsetHeight >= 44 && id.offsetWidth >= 44);
		const count = wrote.length;
		id.click();
		await eventually(() => toast().dataset.shown === "", "the toast again");
		assert.deepEqual(wrote.slice(count), ["[MyBrain · Film (film)]"]);

		// The clipboard refuses: the old way copies it.
		shut = true;
		let old = "";
		const exec = document.execCommand;
		document.execCommand = () => ((old = (document.activeElement as HTMLTextAreaElement).value), true);
		try {
			id.click();
			await eventually(() => old !== "", "the fallback");
		} finally {
			document.execCommand = exec;
		}
		assert.equal(old, "[MyBrain · Film (film)]");
		assert.equal(document.querySelector("textarea[readonly]"), null);
	});
