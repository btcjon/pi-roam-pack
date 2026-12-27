// A node's place in the Brain and the work lens, on plain node: `node --test test/nodes.test.ts`.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { AssetValue, BolderIdeaValue, WorkItemValue, WorkProjectValue } from "../contract.ts";
import { lensOf, resolveNodes, workView } from "../nodes.ts";
import { applySetParent, applySetPinned, applyUpsertProject, buildPulseActivity, matchSessionProject, migrateWorkProjects, type UpsertProjectInput } from "../projects.ts";

const NOW = "2026-12-26T00:00:00.000Z";
const board = (...inputs: readonly UpsertProjectInput[]) =>
	inputs.reduce<WorkProjectValue[]>((all, input) => applyUpsertProject(all, input, NOW).next, []);
const zones = (all: readonly WorkProjectValue[]) => Object.fromEntries(resolveNodes(all).map(({ slug, zone }) => [slug, zone]));
const item = (id: string, title: string, project?: string): WorkItemValue => ({
	id, title, wish: "", worksWhen: "", stage: "building", priority: "normal", owner: "", proof: { status: "not_tried" },
	createdAt: NOW, updatedAt: NOW, ...(project === undefined ? {} : { project }),
});

/** Work and life in one Brain; every word that must not leave through the work lens holds SECRET or a hidden name. */
const LIFE = board(
	{ slug: "my-world", name: "My World", nodeType: "realm" },
	{ slug: "realm-work", name: "Work", nodeType: "realm", parent: "my-world" },
	{ slug: "realm-personal", name: "Personal", nodeType: "realm", parent: "my-world", zone: "personal" },
	{ slug: "area-family", name: "Family", nodeType: "area", parent: "realm-personal" },
	{ slug: "grandma", name: "Grandma Ruth", nodeType: "person", parent: "area-family", nextStep: "SECRET" },
	{ slug: "psalm", name: "Morning psalm", nodeType: "faith" },
	{ slug: "papers", name: "Safe papers", zone: "vault" },
	{ slug: "private-client", name: "PrivateClient", parent: "realm-work", nextStep: "SECRET", private: false },
	{ slug: "shop", name: "Shop", parent: "realm-work", nextStep: "Ask Grandma Ruth", lastResult: "Labels print" },
	{
		slug: "film", name: "Film", mode: "focus", parent: "realm-work", pinned: true, nextStep: "A personal tone",
		links: ["grandma", "shop"],
		edges: [
			{ to: "shop", kind: "depends_on" },
			{ to: "psalm", kind: "inspired_by", note: "SECRET" },
			{ to: "private-client", kind: "related_to" },
			{ to: "nowhere", kind: "related_to" },
		],
	},
);

it("reads old rows as work projects and loses none of their links", () => {
	const old = [{ slug: "a", name: "A", mode: "focus", lastResult: "", nextStep: "", needsJon: "", private: false, links: ["b"], updatedAt: NOW }];
	const [row] = resolveNodes(migrateWorkProjects(old));
	assert.deepEqual([row?.nodeType, row?.zone, row?.links], ["project", "work", ["b"]]);
	assert.equal(migrateWorkProjects([{ ...old[0], zone: "secret-club" }])[0]?.zone, "vault");
	assert.deepEqual(migrateWorkProjects(LIFE), LIFE);
});

it("takes an unsaid zone from above, the strictest of several, and never locks work out", () => {
	const all = zones(LIFE);
	assert.deepEqual([all["area-family"], all.grandma, all.psalm, all.shop, all.private-client], ["personal", "personal", "faith", "work", "client:private"]);
	// Under a work parent by `parent`, under a personal one by `contains`.
	const two = board(
		{ slug: "job", name: "Job" }, { slug: "trip", name: "Trip", parent: "job" },
		{ slug: "home", name: "Home", zone: "personal", edges: [{ to: "trip", kind: "contains" }] },
	);
	assert.equal(zones(two).trip, "personal");
});

it("keeps the client's card locked whatever a caller says", () => {
	const again = applyUpsertProject(LIFE, { slug: "private-client", name: "PrivateClient", private: false, zone: "public", lastResult: "SECRET", edges: [{ to: "film", kind: "related_to" }] }, NOW);
	const card = resolveNodes(again.next).find(({ slug }) => slug === "private-client")!;
	assert.equal(card.private, true);
	assert.equal(card.zone, "client:private");
	assert.ok(!JSON.stringify(again.next).includes("SECRET\",\"nextStep") && card.lastResult === "" && card.edges === undefined);
	const under = applyUpsertProject(LIFE, { slug: "invoice", name: "Invoice", parent: "private-client", nextStep: "SECRET" }, NOW);
	assert.deepEqual(resolveNodes(under.next).filter(({ slug }) => slug === "invoice").map((each) => [each.private, each.nextStep]), [[true, ""]]);
});

it("lets through the work lens only work, and no edge, name or word of the rest", () => {
	const nodes = resolveNodes(LIFE);
	const items = [item("1", "Cut the end", "film"), item("2", "Print a card", "grandma"), item("3", "Call PrivateClient"), item("4", "Tidy up"), item("5", "Lost", "nowhere")];
	const ideas = [{ id: "i", bot: "x", idea: "Film for Grandma Ruth", state: "open", createdAt: NOW }] as BolderIdeaValue[];
	const seen = workView(nodes, items, ideas);
	assert.deepEqual(seen.projects.map(({ slug }) => slug), ["my-world", "realm-work", "shop", "film"]);
	assert.deepEqual(seen.items.map(({ id }) => id), ["1", "4"]);
	const film = seen.projects.find(({ slug }) => slug === "film")!;
	assert.deepEqual(film.links, ["shop"]);
	assert.deepEqual(film.edges, [{ to: "shop", kind: "depends_on" }]);
	assert.equal(film.nextStep, "A personal tone");
	const said = JSON.stringify(seen);
	for (const word of ["SECRET", "grandma", "Grandma", "psalm", "papers", "ndromeda", "nowhere", "faith", "vault", "realm-personal"]) assert.ok(!said.includes(word), word);
	// All Mine keeps everything, PrivateClient's words aside.
	assert.equal(lensOf("all", nodes).projects.length, LIFE.length);
});

it("lets through of the pulse only what belongs to work", () => {
	const nodes = resolveNodes(LIFE);
	const items = [item("1", "Cut", "film"), item("2", "Card", "grandma")];
	const act = (id: string, itemId: string, detail = "x") => ({ id, itemId, action: "comment", by: "x", detail, at: NOW });
	const entries = buildPulseActivity([act("a", "1"), act("b", "2"), act("c", "project:psalm"), act("d", "project:film"), act("e", "1", "for Grandma Ruth"), act("f", "gone")], items);
	const lens = lensOf("work", nodes);
	assert.deepEqual(lens.activity(entries, items).map(({ id }) => id), ["a", "d"]);
	assert.deepEqual([lens.session("film", "Cut"), lens.session("grandma", "x"), lens.session(undefined, "Loose chat"), lens.session("film", "Film", "PrivateClient")], [true, false, false, false]);
	assert.equal(lensOf("all", nodes).activity(entries, items).length, 6);
	assert.equal(matchSessionProject("Work on something", undefined, nodes), undefined);
});

it("refuses a parent that isn't there or is below, and an eighth pin", () => {
	assert.throws(() => applyUpsertProject(LIFE, { slug: "x", name: "X", parent: "nope" }, NOW), /Parent not found/);
	assert.throws(() => applyUpsertProject(LIFE, { slug: "my-world", name: "My World", parent: "shop" }, NOW), /can't be under/);
	assert.equal(applyUpsertProject(LIFE, { slug: "shop", name: "Shop", parent: "" }, NOW).project.parent, undefined);
	const seven = board(...["a", "b", "c", "d", "e", "f", "g"].map((slug) => ({ slug, name: slug, pinned: true })), { slug: "h", name: "h" });
	assert.throws(() => applySetPinned(seven, "h", true), /At most 7/);
	assert.throws(() => applyUpsertProject(seven, { slug: "h", name: "h", pinned: true }, NOW), /At most 7/);
	assert.equal(applySetPinned(applySetPinned(seven, "a", false), "h", true).filter(({ pinned }) => pinned).length, 7);
	assert.equal(applyUpsertProject(seven, { slug: "a", name: "a", lastResult: "Done" }, NOW).project.pinned, true);
});

it("moves a node: the zone follows the place, and what was private by itself never opens by a move", () => {
	const all = board(
		{ slug: "work", name: "Work", nodeType: "realm" },
		{ slug: "shops", name: "Shops", nodeType: "area", parent: "work" },
		{ slug: "home", name: "Home", nodeType: "realm", zone: "personal" },
		{ slug: "church", name: "Church", nodeType: "area", zone: "faith" },
		{ slug: "film", name: "Film", parent: "work", nextStep: "Cut it" },
		{ slug: "cut", name: "First cut", parent: "film", zone: "work" },
		{ slug: "diary", name: "Diary", parent: "work", zone: "personal" },
		{ slug: "safe", name: "Safe", parent: "home", zone: "vault" },
		{ slug: "private-client", name: "PrivateClient", nodeType: "area", parent: "work" },
	);
	const zone = (rows: readonly WorkProjectValue[], slug: string) => zones(rows)[slug];
	const faith = applySetParent(all, "film", "church");
	assert.deepEqual(faith.find(({ slug }) => slug === "film"), { ...all.find(({ slug }) => slug === "film"), parent: "church", zone: "faith" });
	assert.equal(zone(faith, "cut"), "faith");
	assert.ok(!/Film|cut/u.test(JSON.stringify(workView(resolveNodes(faith), [], []))));
	const home = applySetParent(faith, "film", "home");
	assert.equal(zone(home, "film"), "personal");
	assert.equal(zone(applySetParent(home, "film", "shops"), "film"), "work");
	// Out from under everything, it stays what it was.
	assert.equal(zone(applySetParent(home, "film", ""), "film"), "personal");
	assert.equal(zone(applySetParent(applySetParent(home, "film", ""), "film", "work"), "film"), "personal");
	assert.equal(zone(applySetParent(all, "diary", "shops"), "diary"), "personal");
	assert.equal(zone(applySetParent(all, "safe", "work"), "safe"), "vault");
	assert.equal(zone(applySetParent(all, "private-client", "home"), "private-client"), "client:private");
	assert.throws(() => applySetParent(all, "film", "private-client"), /client/);
	assert.throws(() => applySetParent(all, "film", "cut"), /under|no realm/);
	assert.throws(() => applySetParent(all, "work", "shops"), /can't be under/);
	assert.throws(() => applySetParent(all, "film", "gone"), /not found/);
});

it("keeps a node's assets through every change, and lets none of a locked or hidden one through", () => {
	const at = (label: string, target: string, kind = "file") => ({ label, kind, target }) as AssetValue;
	const all = board(
		...["psalm", "private-client"].map((slug) => ({ slug, name: slug === "psalm" ? "Morning psalm" : "PrivateClient", ...(slug === "psalm" ? { nodeType: "faith" as const } : {}), assets: [at("SECRET", "/srv/SECRET")] })),
		{ slug: "person-ruth", name: "Grandma Ruth", nodeType: "person", zone: "personal", assets: [at("SECRET", "https://x.y/SECRET")] },
		{
			slug: "film", name: "Film",
			assets: [
				at(" Site ", "https://film.example/", "live"), at("Again", "https://film.example/"), at("", "/nameless"), at("Card", "~/.config/pi/projects/film.md", "card"),
				at("Notes", "https://notion.so/Grandma-Ruth-1f2e", "notion"), at("Plan", "https://notion.so/Grandma%20Ruth"), at("Client", "~/clients/private-client-files"), at("For Grandma Ruth", "/srv/x"),
			],
		},
	);
	const film = (rows: readonly WorkProjectValue[]) => rows.find(({ slug }) => slug === "film")!;
	assert.deepEqual(film(all).assets?.map(({ label }) => label), ["Site", "Card", "Notes", "Plan", "Client", "For Grandma Ruth"]);
	const nodes = resolveNodes(all);
	assert.equal(nodes.find(({ slug }) => slug === "private-client")?.assets, undefined);
	assert.ok(nodes.find(({ slug }) => slug === "psalm")?.assets);
	const seen = workView(nodes, [], []);
	assert.deepEqual(film(seen.projects).assets, [at("Site", "https://film.example/", "live"), at("Card", "~/.config/pi/projects/film.md", "card")]);
	assert.ok(!/SECRET|Ruth|ndromeda|psalm/u.test(JSON.stringify(seen)));

	const LATER = "2026-12-27T00:00:00.000Z";
	const next = applyUpsertProject(all, { slug: "film", name: "Film", nextStep: "Cut" }, LATER).next;
	for (const rows of [next, applySetPinned(next, "film", true), applySetParent(next, "film", ""), migrateWorkProjects(all)]) assert.deepEqual(film(rows).assets, film(all).assets);
	// Saying where things are is no work on the card, and an empty list empties it.
	const none = applyUpsertProject(all, { slug: "film", name: "Film", assets: [] }, LATER);
	assert.deepEqual([none.changed, none.project.assets, none.project.updatedAt], [true, undefined, NOW]);
	assert.equal(applyUpsertProject(all, { slug: "film", name: "Film", private: true }, LATER).project.assets, undefined);
});
