// Surfaces and an answer's blocks in a page of a real browser. Run with `CHROMIUM_BIN` naming a Chromium.
import assert from "node:assert/strict";
import { it } from "node:test";
import { createHost, memoryLinkPair } from "@earendil-works/chord";
import { CodeBlock, Markdown } from "@earendil-works/elanor-markdown/react";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type PiRoamPrincipal,
	Session,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { CATALOG } from "../core/catalog.ts";
import type { Surface } from "../core/model.ts";
import { readUi } from "../core/read.ts";
import { DRAWN } from "../web/drawn.ts";
import { FencesHold } from "../web/fences-hold.tsx";
import { SurfaceView } from "../web/surface.tsx";
import { keepSnapshot } from "./snapshot.node.ts";

const surfaceOf = (written: unknown): Surface => {
	const { surface, errors } = readUi(written);
	assert.deepEqual(errors, []);
	return surface!;
};

const TABLE = `root = Table(["Package", "Verdict", "What it is"], $rows, ["text", "badge", "text"], true)
$rows = [
 ["\`xingkaixin.intelligent-ui\`", "web-first", "Generative panels for the desktop app; reads \`plugin.json\` and draws its own cards."],
 ["\`superdao.genui\`", "needs-mobile", "Sixty components and a gallery, but its tables squeeze every column on a phone."],
 ["\`ruddir.genui\`", "best", "One catalog for three formats, kept on the server and drawn with Pi's own colors."],
 ["\`old-widget-kit\`", "blocked", "Needs an API that was removed in 1.11."]
]`;

/** Every component of the catalog, with the longest words an agent might write. */
const LONG = "a-rather-long-identifier.with_parts/and-more";
const ALL = `$name = "Ann"
$env = "staging"
$on = true
$n = 40
$day = "2026-12-26"
$picked = []
root = Column([h, call, stats, tabs, fold, table, kv, list, steps, time, prog, ring, bars, line, donut, mer, diff, code, pick, multi, form, link, div, copy, img, media])
h = Text("Everything at **390px**", "h1")
call = Callout("The build is green, and \`${LONG}\` is where to look.", "success", "Ready")
stats = Grid([Stat("Revenue this month", "$1,284,000", "+12.5%", [1, 4, 2, 8]), Stat("Churn", "2.1%", "-0.4%"), Stat("Seats", 412)], 3)
tabs = Tabs([Tab("Overview", [Card([Text("One")], "A card", "info")]), Tab("Something longer", [Text("Two")]), Tab("Third tab here", [Text("Three")])])
fold = Accordion([Fold("Why this order", [Text("Because \`${LONG}\`.")], true), Fold("More", [Text("x")])])
table = Table(["Name", "State", "Load", "Change", "Trend", "Note"], [["${LONG}", "ok", 80, 4, [1, 3, 2], "A note long enough to need a line of its own on a card"], ["b", "down", 20, -3, [3, 1, 2], "short"]], ["text", "badge", "bar", "delta", "spark", "text"], false, false, false, [[Text("Inside a row")], null])
kv = KeyValue([["Owner", "Ann"], ["Path", "${LONG}"]])
list = List(["One", {title: "Two", desc: "With more to say"}])
steps = Steps(["Plan", {title: "Build", desc: "Now"}, "Ship"], 1)
time = Timeline([{time: "09:00", title: "Start", desc: "All in"}])
prog = Progress(62, "Migrated", 80)
ring = Progress(30, "Quota", null, "ring")
bars = Chart("bars", null, [{label: "This year", data: [{label: "Q1", value: 10}, {label: "Q2", value: 24}]}, {label: "Last year", data: [{label: "Q1", value: 8}, {label: "Q2", value: 12}]}])
line = Chart("line", [{label: "Mon", value: 3}, {label: "Tue", value: 9}, {label: "Wed", value: 5}], null, false, false, "Requests")
donut = Chart("donut", [{label: "Direct", value: 60}, {label: "Search", value: 40}])
mer = Mermaid("graph LR; A[Agent]-->B[Server]-->C[Page]")
diff = Diff("src/${LONG}.ts", "const a = 1;\\nconst b = 2;", "const a = 1;\\nconst b = 3; // a comment that is far wider than any phone could show on one line")
code = Code("npm install --save-dev @earendil-works/pi-roam @earendil-works/elanor-react @types/react", "sh")
pick = Choices([{label: "Ship today", hint: "Two checks left", recommended: true}, {label: "Wait", disabled: true, reason: "The window closed"}], "When do we ship?", "ship")
multi = Choices(["Docs", "Tests", "Design"], "Which too?", "extras", "multi", 2)
form = Card([TextField($name, "Name"), TextField($name, "Notes", "Anything", "longText"), Select($env, ["staging", "production"], "Where"), CheckBox($on, "Tell the team"), CheckBox($on, "Dry run", "switch"), Slider($n, 0, 100, "Share"), DateTimeInput($day, "Day"), ChoicePicker($picked, ["a", "b"], "Regions", "multipleSelection"), Row([Button("Deploy", "deploy", "primary"), Button("Cancel", "cancel")])], "Deploy")
link = Link("Read the docs", "https://example.com/${LONG}")
div = Divider("or")
copy = Copy("text", "Copy the command")
img = Image("https://example.com/a.png", "A picture elsewhere")
media = Row([Video("https://example.com/v.mp4", "A film"), AudioPlayer("https://example.com/a.mp3", "A song"), Icon("star", "Starred"), Spacer(), pop, Badge("ok", "success")])
pop = Modal(Button("Open", "open"), Text("Opened"))`;

function At({ width, children }: { readonly width: number; readonly children: React.ReactNode }) {
	return (
		<div data-at={width} style={{ inlineSize: width, padding: 16, boxSizing: "border-box" }}>
			{children}
		</div>
	);
}

const box = (selector: string, root: ParentNode = document) =>
	root.querySelector<HTMLElement>(selector)!.getBoundingClientRect();

async function snapshot(name: string): Promise<void> {
	const sheets = [...document.querySelectorAll<HTMLElement>("link[rel=stylesheet], style")].map(async (sheet) =>
		sheet instanceof HTMLLinkElement ? (await fetch(sheet.href)).text() : (sheet.textContent ?? ""),
	);
	const css = (await Promise.all(sheets)).join("\n");
	const root = document.documentElement;
	const attributes = [...root.attributes].map(({ name: key, value }) => `${key}="${value}"`).join(" ");
	const body = document.querySelector("[data-at]")!.parentElement!.innerHTML;
	await keepSnapshot(
		name,
		`<!doctype html><html ${attributes}><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css.replaceAll("</", "<\\/")}</style><body class="${document.body.className}" style="background:var(--semantic-color-background-canvas);overflow:auto">${body}</body></html>`,
	);
}

/** What sticks out of `root` to the right; a part that scrolls by itself may be wider inside. */
function sticksOut(root: HTMLElement): string[] {
	const edge = root.getBoundingClientRect().right + 0.5;
	const scrolls = (element: Element): boolean => {
		for (let at = element.parentElement; at !== null && at !== root; at = at.parentElement)
			if (getComputedStyle(at).overflowX !== "visible") return true;
		return false;
	};
	return [...root.querySelectorAll("*")]
		.filter((element) => element.getBoundingClientRect().right > edge && !scrolls(element))
		.map((element) => `${element.tagName} ${element.className} ${element.textContent?.slice(0, 30)}`);
}

it("turns a table into cards below 560px, whatever the window: title and one-line badge first, then the words", async () => {
	const page = await componentPage({ as: "participant", colorScheme: "dark" });
	const surface = surfaceOf(TABLE);
	const at = (width: number) =>
		page.render(
			<At width={width}>
				<SurfaceView place={undefined} send={undefined} surface={surface} />
			</At>,
		);
	for (const width of [358, 500, 590]) {
		at(width);
		const row = await waitFor(() => {
			const found = document.querySelector<HTMLElement>(`[data-at="${width}"] tbody tr`);
			assert.ok(found !== null);
			return found;
		});
		assert.equal(getComputedStyle(row).display, "flex", `${width}px`);
		const [title, badge, about] = ["title", "badge", "about"].map((role) => box(`[data-role=${role}]`, row));
		assert.ok(
			badge!.left >= title!.right && Math.abs(badge!.top - title!.top) < 8,
			`badge right of the title at ${width}: ${JSON.stringify([title, badge])}`,
		);
		assert.ok(Math.abs(row.getBoundingClientRect().right - badge!.right) < 20, "at the card's right edge");
		assert.ok(
			about!.top >= title!.bottom && about!.width > row.getBoundingClientRect().width - 40,
			"words below, full width",
		);
		assert.deepEqual(sticksOut(document.querySelector<HTMLElement>("[data-at]")!), []);
		await snapshot(`table-${width}`);
	}
	at(760);
	await waitFor(() => assert.equal(getComputedStyle(document.querySelector("tbody tr")!).display, "table-row"));
	await snapshot("table-760");
	for (const badge of document.querySelectorAll<HTMLElement>("td[data-role=badge] span:not([aria-hidden])")) {
		assert.equal(badge.getClientRects().length, 1, "a badge on one line");
		assert.ok(badge.getBoundingClientRect().height < 30);
	}
	for (const code of document.querySelectorAll<HTMLElement>("td[data-role=title] code"))
		assert.ok(
			code.getBoundingClientRect().height < 28,
			`${code.textContent} on one line: ${code.getBoundingClientRect().height} ${code.getClientRects().length} ${getComputedStyle(code).whiteSpace}`,
		);
	await page.user.click(page.screen.getByRole("button", { name: "Package" }));
	assert.match(document.querySelector("tbody tr")!.textContent!, /old-widget-kit/);
	await page.user.type(page.screen.getByRole("searchbox"), "phone");
	assert.equal(document.querySelectorAll("tbody tr").length, 1);
});

it("draws every component at 390px without sideways overflow, each target 44px high", async () => {
	const page = await componentPage({
		as: "participant",
		colorScheme: "dark",
		viewport: { width: 390, height: 844, phone: true },
	});
	const surface = surfaceOf(ALL);
	const missing = Object.keys(CATALOG).filter(
		(name) => name !== "Fallback" && !surface.components.some(({ component }) => component === name),
	);
	assert.deepEqual(missing, [], "every component is here");
	assert.deepEqual(
		Object.keys(CATALOG).filter((name) => DRAWN[name] === undefined),
		[],
		"and each is drawn",
	);
	page.render(
		<At width={390}>
			<SurfaceView place={undefined} send={async () => true} surface={surface} />
		</At>,
	);
	await waitFor(() => assert.match(document.body.textContent!, /When do we ship/));
	// The diagram's own state: a chart is an svg too.
	await waitFor(
		() => {
			const states = [...document.querySelectorAll("figure [data-state]")].map((part) =>
				part.getAttribute("data-state"),
			);
			assert.deepEqual(states, ["drawn"]);
		},
		{ timeout: 15_000 },
	);
	const root = document.querySelector<HTMLElement>("[data-at]")!;
	assert.deepEqual(sticksOut(root), []);
	assert.ok(document.documentElement.scrollWidth <= 390, `${document.documentElement.scrollWidth}`);
	const targets = [
		...root.querySelectorAll<HTMLElement>(
			"button, summary, select, textarea, input:not([type=radio], [type=checkbox]), label:has(> input)",
		),
	].filter(
		(element) =>
			element.checkVisibility({ visibilityProperty: true }) &&
			element.closest("thead, [data-code-snippet]") === null,
	);
	assert.ok(targets.length > 20);
	const small = targets.filter((element) => element.getBoundingClientRect().height < 43.5);
	assert.deepEqual(
		small.map((element) => element.outerHTML.slice(0, 120)),
		[],
	);
	await snapshot("all-390");
});

it("sends a choice, and a form with its fields; asks for what is missing; keeps what was filled in", async () => {
	const page = await componentPage({ as: "participant" });
	const sent: string[] = [];
	const send = async (text: string) => {
		sent.push(text);
		return true;
	};
	const written = {
		items: [
			{ type: "choices", title: "Where?", group: "place", items: ["Here", "There"] },
			{ type: "input", id: "note", label: "Note" },
			{ type: "input", id: "why", label: "Why", when: { field: "place", op: "eq", value: "There" } },
			{ type: "submit", label: "Go", action: "go", groups: ["place"] },
		],
	};
	const draw = (key: string) =>
		page.render(
			<At key={key} width={600}>
				<SurfaceView place="p" send={send} surface={surfaceOf(written)} />
			</At>,
		);
	localStorage.clear();
	draw("a");
	await page.user.click(await page.screen.findByRole("button", { name: "Go" }));
	await page.screen.findByText(/Still needed: place/);
	assert.ok(page.screen.queryByLabelText("Why") === null);
	await page.user.click(page.screen.getByLabelText("There"));
	await page.user.type(await page.screen.findByLabelText("Why"), "Because");
	await page.user.click(page.screen.getByRole("button", { name: "Go" }));
	await waitFor(() => assert.deepEqual(sent, ['[genui-action] go\nplace: There\nnote: ""\nwhy: Because']));
	await new Promise((resolve) => setTimeout(resolve, 600));
	draw("b");
	assert.equal((await page.screen.findByLabelText<HTMLInputElement>("Why")).value, "Because");
});

const SESSION = "s_genui_test" as SessionId;

/** An answer as the transcript frames it. */
function Answer({ text }: { readonly text: string }) {
	return (
		<div data-coding-session={SESSION}>
			<div data-subagents-pane="7">
				<div data-row-key="a:1">
					<article data-transcript-answer="final">
						<Markdown components={{ codeBlock: (props) => <CodeBlock {...props} /> }} text={text} />
					</article>
				</div>
			</div>
		</div>
	);
}

/** Serves the conversation the page sends to, from a small host of its own in the page; what arrived. */
async function conversation(page: ComponentPage): Promise<string[]> {
	const got: string[] = [];
	const refused = async () => {
		throw new Error("not in this test");
	};
	const served = {
		view: () => constant(null),
		returned: () => constant([]),
		entries: refused,
		image: refused,
		withdraw: refused,
		take: refused,
		submit: async ({ parts }: { parts: string[] }) => {
			got.push(...parts);
			return null;
		},
	};
	const facet = defineFacet((host) => {
		host.serve(AgentConversation, () => served as never, {
			admit: () => constant(allow({ granted: ["read", "send"] })),
		} as never);
	});
	const options = {
		principalKey: (who: PiRoamPrincipal) => JSON.stringify(who),
		onError: (error: unknown) => console.error(error),
	};
	const server = createHost<PiRoamPrincipal>({
		...options,
		address: Session({ session: SESSION }),
		principal: { kind: "server" },
	});
	const { failed } = await server.load([{ name: "test-conversation", facet }], context);
	if (failed.length > 0) throw failed[0]!.error;
	const asking = createHost<PiRoamPrincipal>(options);
	await asking.load([], context);
	const [up, down] = memoryLinkPair();
	server.accept(down, { principal: { kind: "person", person: page.person, name: page.name } }, context);
	asking.connect(up, { principal: { kind: "server" } }, context);
	for (const way of ["hold", "get"] as const) {
		const real = page.host[way] as unknown as (...args: { readonly name: string }[]) => unknown;
		const here = (asking[way] as unknown as typeof real).bind(asking);
		Object.assign(page.host, {
			[way]: (...args: { readonly name: string }[]) =>
				(args[0]!.name === AgentConversation.name ? here : real.bind(page.host))(...args),
		});
	}
	return got;
}

// The plugin's own page facet is loaded: `FencesHold` runs, and a second one leaves its blocks alone.
it("draws a2ui, openui and dsh-ui blocks where they stand, leaves other code, and posts a press to the chat", async () => {
	const page = await componentPage({ as: "participant" });
	const got = await conversation(page);
	const a2ui = JSON.stringify({
		version: "1.0",
		createSurface: { surfaceId: "m", components: [{ id: "root", component: "Text", text: "From A2UI" }] },
	});
	const text = [
		`\`\`\`openui\nroot = Column([Text("From OpenUI"), Button("Approve", "approve")])\n\`\`\``,
		`\`\`\`a2ui\n${a2ui}\n\`\`\``,
		'```dsh-ui\n{"items":[{"type":"callout","content":"From dsh-ui"}]}\n```',
		"```ts\nconst plain = 1;\n```",
		'```dsh-ui\n{"items":[{"type":"callout","content":"Theirs"}]}\n```',
	].join("\n\n");
	page.render(
		<>
			<Answer text={text} />
			<FencesHold />
		</>,
	);
	for (const words of ["From OpenUI", "From A2UI", "From dsh-ui"]) await page.screen.findByText(words);
	const blocks = [...document.querySelectorAll<HTMLElement>("article [data-code-snippet]")];
	assert.deepEqual(
		blocks.map((block) => getComputedStyle(block).display === "none"),
		[true, true, true, false, true],
	);
	// Superdao's plugin, still on, takes a dsh-ui block: it is left to it, drawn once.
	const theirs = document.createElement("div");
	theirs.setAttribute("data-genui-fence", "");
	blocks[4]!.before(theirs);
	await waitFor(() => assert.equal(document.querySelectorAll("[data-ruddir-genui]").length, 3));
	const approve = page.screen.getByRole("button", { name: "Approve" });
	await waitFor(() => assert.equal(approve.hasAttribute("disabled"), false));
	await page.user.click(approve);
	await waitFor(() => assert.deepEqual(got, ["[genui-action] approve\nlabel: Approve"]));
});
