// What Live, the Brain and a thread work out from the board's data. Plain node: `node --test test/model.test.ts`.
import assert from "node:assert/strict";
import { it } from "node:test";
import { activeNodes, addresses, age, ago, atWork, crew, gates, happened, inOrder, lasted, lately, miaOf, middle, need, openItems, openPulse, pathTo, plain, toMia, unplaced, webAddress, who, workers } from "../model.ts";
import type { ProjectModeValue, PulseActivityEntryValue, PulseAgentValue, PulseSessionValue, WorkItemValue, WorkProjectValue } from "../contract.ts";

const project = (slug: string, mode: ProjectModeValue, more: Partial<WorkProjectValue> = {}): WorkProjectValue => ({
	slug, name: slug, mode, lastResult: "", nextStep: "", needsJon: "", private: false, updatedAt: "2026-12-01T00:00:00.000Z", ...more,
});
const item = (id: string, of: string | undefined, stage: WorkItemValue["stage"], updatedAt = "2026-12-01"): WorkItemValue => ({
	id, title: `Title ${id}`, wish: "", worksWhen: "", stage, priority: "normal", owner: "", proof: { status: "not_tried" },
	createdAt: updatedAt, updatedAt, ...(of === undefined ? {} : { project: of }),
});
const entry = (id: string, more: Partial<PulseActivityEntryValue> = {}): PulseActivityEntryValue => ({ id, action: "comment", by: "Builder", summary: id, at: "2026-12-01", ...more });
const session = (sessionId: string, name: string, state: PulseSessionValue["state"], of?: string): PulseSessionValue => ({ sessionId, name, state, ...(of === undefined ? {} : { project: of }) });

const agent = (sessionId: string, conversation: string, name: string, state: PulseAgentValue["state"], more: Partial<PulseAgentValue> = {}): PulseAgentValue => ({ id: `${sessionId} ${conversation}`, sessionId, conversation, name, state, ...more });

it("reads a card's words without Markdown, and an unknown as nothing", () => {
	assert.equal(plain("Finish **the film** in `edgepilot-film`, see [plan](PLAN.md)"), "Finish the film in edgepilot-film, see plan");
	for (const none of ["unknown", "Unknown.", " none ", "-", ""]) assert.equal(plain(none), "");
	assert.equal(plain("Unknown caller screen works"), "Unknown caller screen works");
});

it("says a project's age in days, weeks, months and years, and nothing for no date", () => {
	const now = new Date(2026, 11, 25, 9).getTime();
	const before = (days: number) => new Date(2026, 11, 25 - days, 23).toISOString();
	const said = (days: number) => age(before(days), now, "en");
	assert.deepEqual([0, 1, 5, 21, 96, 700].map(said), ["today", "yesterday", "5 days ago", "3 weeks ago", "3 months ago", "2 years ago"]);
	assert.equal(age("unknown", now, "en"), "");
});

it("orders by mode, then name, and tells no need of a private project", () => {
	assert.deepEqual(inOrder([project("z", "parked"), project("m", "moving"), project("f", "focus")]).map(({ slug }) => slug), ["f", "m", "z"]);
	assert.deepEqual([{}, { private: true }].map((more) => need(project("m", "moving", { needsJon: "Which one?", ...more }))), ["Which one?", ""]);
});

it("lists a project's open items, the blocked first, and none of a private one", () => {
	const items = [item("a", "p", "building"), item("b", "p", "blocked"), item("c", "p", "live"), item("d", "p", "dropped"), item("e", "q", "wish"), item("g", "p", "wish", "2026-12-09")];
	assert.deepEqual(openItems(project("p", "focus"), items).map(({ id }) => id), ["b", "g", "a"]);
	assert.deepEqual(openItems(project("p", "focus", { private: true }), items), []);
});

it("says nothing of a private project: no activity, no item, no session named after it", () => {
	const all = [project("a", "focus"), project("the-client", "moving", { private: true, name: "The Client" })];
	const open = openPulse(
		{
			activity: [entry("1", { project: "a" }), entry("2", { project: "the-client" }), entry("3", { itemId: "x" }), entry("4", { summary: "Call the client" }), entry("5")],
			running: [session("s1", "A build", "working", "a"), session("s2", "The Client: invoice", "working")],
			agents: [agent("s1", "2", "Fix the header", "working", { project: "a" }), agent("s2", "2", "Send it", "working", { session: "The Client: invoice" })],
		},
		all,
		[item("x", "the-client", "building")],
	);
	assert.deepEqual(open.activity.map(({ id }) => id), ["1", "5"]);
	assert.deepEqual(open.running.map(({ sessionId }) => sessionId), ["s1"]);
});

it("counts only a project's own sessions, by what they do", () => {
	const { working, idle } = crew([session("1", "x", "idle", "a"), session("2", "y", "working", "a"), session("3", "z", "working")], "a");
	assert.deepEqual([working.length, idle.length], [1, 1]);
	assert.equal(crew([], "a").working.length, 0);
});

it("tells what happened by the item it happened to", () => {
	const items = [item("w", "a", "review")];
	assert.deepEqual(happened(entry("1", { itemId: "w", action: "stage→review" }), items), { about: "Title w", stage: "review", item: "w" });
	assert.deepEqual(happened(entry("1", { itemId: "w", action: "created" }), items), { about: "Title w", created: true, item: "w" });
	assert.deepEqual(happened(entry("It holds", { itemId: "w" }), items), { about: "It holds", item: "w" });
	assert.deepEqual(happened(entry("A → parked", { action: "mode→parked" }), items), { about: "A → parked", mode: "parked" });
	assert.deepEqual(happened(entry("Calm", { action: "thought:taste" }), items), { about: "Calm", thought: "taste" });
	assert.deepEqual(["owner", "Builder", "system", "Unassigned"].map(who), ["Owner", "Builder", "", ""]);
	assert.deepEqual(happened(entry("Gone", { itemId: "old" }), items), { about: "Gone" });
});

it("finds the web addresses on a card and in its thoughts, each once, and none of a private project", () => {
	const card = {
		needsJon: "Watch it (http://100.64.0.1:8795/).",
		nextStep: "Read [the plan](https://www.notion.so/plan-1) and https://github.com/a/b.",
		thoughts: [{ id: "1", text: "See https://www.notion.so/plan-1, javascript:alert(1)", kind: "thought" as const, at: "" }],
	};
	assert.deepEqual(addresses(project("p", "focus", card)), [
		{ href: "http://100.64.0.1:8795/", label: "100.64.0.1:8795" },
		{ href: "https://www.notion.so/plan-1", label: "the plan" },
		{ href: "https://github.com/a/b", label: "GitHub" },
	]);
	assert.deepEqual(addresses(project("p", "focus", { ...card, private: true })), []);
});

it("stands a node's parents above it, its parts below, and the rest beside it with how they are connected", () => {
	const all = [
		project("world", "parked", { nodeType: "realm" }),
		project("work", "parked", { nodeType: "realm", parent: "world" }),
		project("film", "focus", { parent: "work", links: ["shop", "work", "gone"], edges: [{ to: "shop", kind: "depends_on" }, { to: "ada", kind: "participates_in", note: "Editor" }] }),
		project("shop", "moving", { parent: "work", links: ["film"] }),
		project("ada", "parked", { nodeType: "person" }),
		project("trip", "parked", { edges: [{ to: "film", kind: "inspired_by" }, { to: "cut", kind: "contains" }] }),
		project("cut", "parked", { parent: "film" }),
		project("client", "parked", { private: true, parent: "work", links: ["film"] }),
		project("loose", "parked"),
	];
	const said = (slug: string) => {
		const { parents, children, jumps } = gates(slug, all);
		return [parents.map((each) => each.slug), children.map((each) => each.slug), jumps.map((jump) => `${jump.project.slug}: ${jump.labels}${jump.note ?? ""}`)];
	};
	assert.deepEqual(said("film"), [["work"], ["cut"], ["shop: dependsOn", "ada: roleEditor", "trip: inspires"]]);
	assert.deepEqual(said("shop"), [["work"], [], ["film: neededBy"]]);
	assert.deepEqual(said("cut"), [["film", "trip"], [], []]);
	assert.deepEqual(said("work"), [["world"], ["film", "shop", "client"], []]);
	assert.deepEqual(said("client"), [["work"], [], []]);
	assert.deepEqual(pathTo("cut", all).map(({ slug }) => slug), ["world", "work", "film"]);
	assert.deepEqual(unplaced(all).map(({ slug }) => slug), ["ada", "loose"]);
	assert.equal(middle(all)?.slug, "film");
	assert.equal(middle(all.filter(({ slug }) => slug !== "film"))?.slug, "world");
});

it("finds its way through nodes that contain each other", () => {
	const round = [project("a", "parked", { edges: [{ to: "b", kind: "contains" }] }), project("b", "parked", { edges: [{ to: "a", kind: "contains" }] })];
	assert.deepEqual(pathTo("a", round).map(({ slug }) => slug), ["b"]);
});

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const back = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

it("says how long ago and how long, in minutes and hours", () => {
	assert.deepEqual([0, 5, 130, 60 * 24 * 21].map((each) => ago(back(each), NOW, "en")), ["now", "5 minutes ago", "2 hours ago", "3 weeks ago"]);
	assert.deepEqual([20_000, 12 * 60_000, 125 * 60_000, 120 * 60_000].map((each) => lasted(each, "en")), ["", "12 min", "2 hr 5 min", "2 hr"]);
});

const PULSE = {
	activity: [entry("1", { itemId: "w", at: back(30) })],
	running: [
		{ ...session("mia", "Mia", "working"), at: back(0) },
		{ ...session("film", "Film cut", "working", "film"), doing: "tools" as const, at: back(0) },
		{ ...session("old", "Old chat", "idle"), at: back(60 * 24 * 9) },
		{ ...session("shop", "Shop chat", "idle", "shop"), at: back(20) },
	],
	agents: [
		agent("mia", "3", "t10 Film titles", "working", { project: "film" }),
		agent("mia", "2", "t9 Rail", "working"),
		agent("mia", "4", "t8 Shop labels", "failed", { project: "shop", at: back(10) }),
	],
};

it("puts background agents under their chat, and what ended lately after it, the newest first", () => {
	assert.deepEqual(atWork(PULSE).map((each) => [each.session?.name, each.agents.map(({ name }) => name)]), [["Film cut", []], ["Mia", ["t9 Rail", "t10 Film titles"]]]);
	const alone = { ...PULSE, running: [], agents: [{ id: "x 1", name: "Labels", state: "working" as const }] };
	assert.deepEqual(atWork(alone).map((each) => [each.session, each.agents.length]), [[undefined, 1]]);
	const items = [{ ...item("w", "shop", "live"), updatedAt: back(30) }, { ...item("untold", undefined, "live"), updatedAt: back(1) }];
	assert.deepEqual(lately(PULSE, items, NOW).map(({ kind }) => kind), ["agent", "session", "item"]);
	// Mia only waits for hers: she isn't one more.
	assert.deepEqual(["film", "shop"].map((slug) => workers(PULSE, slug)), [2, 0]);
});

it("Active: what works first, then the newest; the focus and what moves always, quiet parked ones never", () => {
	const old = back(60 * 24 * 30);
	const all = [
		project("world", "parked", { nodeType: "realm", updatedAt: back(1) }),
		project("focus", "focus", { updatedAt: old }),
		project("moving", "moving", { updatedAt: back(60) }),
		project("film", "parked", { updatedAt: old }),
		project("quiet", "parked", { updatedAt: old }),
		project("shop", "parked", { updatedAt: old }),
		project("noted", "parked", { updatedAt: old, thoughts: [{ id: "1", text: "x", kind: "thought", at: back(90) }] }),
		project("asks", "parked", { updatedAt: old }),
		project("client", "parked", { private: true, updatedAt: back(1) }),
	];
	const stars = all.map((each) => ({ project: each, working: workers(PULSE, each.slug), asks: Number(each.slug === "asks"), items: 0 }));
	const active = activeNodes(stars, PULSE, [], NOW);
	assert.deepEqual(active.map(({ star }) => star.project.slug), ["film", "shop", "moving", "noted", "focus", "asks"]);
	assert.equal(active[1]?.at, back(10));
});

it("finds Mia's chat, says which node a line is about, and links only to the web", () => {
	const chat = (workspace: string, name: string, kind = "pi.sessions.session") => ({ workspace, name, kind }) as unknown as Parameters<typeof miaOf>[0][number];
	assert.equal(miaOf([chat("1", "Mia"), chat("2", "Mia "), chat("3", "Mia (old)"), chat("4", "Mia", "pi.coding.project"), chat("5", "Miami")]), "2");
	assert.equal(miaOf([chat("3", "Mia (primary-host)"), chat("5", "Miami")]), "3");
	assert.equal(miaOf([chat("5", "Miami")]), undefined);
	assert.equal(toMia({ name: "Cloudflare Job & Film", slug: "edgepilot" }, "  What is next? "), "[MyBrain · Cloudflare Job & Film (edgepilot)] What is next?");
	assert.deepEqual(["https://a.b/c", "javascript:alert(1)", "~/x.md", "https://"].map(webAddress), ["https://a.b/c", undefined, undefined, undefined]);
});
