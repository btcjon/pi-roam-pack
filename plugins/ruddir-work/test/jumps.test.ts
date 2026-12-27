// Ghost jumps on plain node: `node --test test/jumps.test.ts`.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { DismissedJumpValue, LensValue, WorkProjectValue } from "../contract.ts";
import { applyDismissJump, applyKeepJump, suggestJumps } from "../jumps.ts";
import { resolveNodes } from "../nodes.ts";
import { applyAddThought, applyUpsertProject, type UpsertProjectInput } from "../projects.ts";

const NOW = "2026-12-26T00:00:00.000Z";
const board = (...inputs: readonly UpsertProjectInput[]) =>
	inputs.reduce<WorkProjectValue[]>((all, input) => applyUpsertProject(all, input, NOW).next, []);
const think = (all: readonly WorkProjectValue[], slug: string, text: string) => applyAddThought(all, { slug, text }, NOW, `T${text.length}`).next;
const ask = (all: readonly WorkProjectValue[], slug: string, lens: LensValue = "all", dismissed: readonly DismissedJumpValue[] = []) =>
	suggestJumps(slug, lens, resolveNodes(all), dismissed);
const to = (list: readonly { readonly to: string }[]) => list.map((each) => each.to);

const WORK = board(
	{ slug: "career", name: "Career", nodeType: "area" },
	{ slug: "shops", name: "Shops", nodeType: "area" },
	{ slug: "film", name: "Film", parent: "career", nextStep: "Put the demo on Cloudflare", edges: [{ to: "cut", kind: "depends_on" }] },
	{ slug: "cut", name: "First cut", parent: "career", nextStep: "Host it with Cloudflare" },
	{ slug: "site", name: "Company site", parent: "shops", nextStep: "Move it to Cloudflare" },
	{ slug: "ada", name: "Ada Byron", nodeType: "person", edges: [{ to: "film", kind: "participates_in" }, { to: "sync", kind: "participates_in" }] },
	{ slug: "sync", name: "Monday sync", nodeType: "meeting" },
	{ slug: "labels", name: "Label printer", parent: "shops", edges: [{ to: "sync", kind: "related_to" }] },
	{ slug: "garden", name: "Garden", parent: "shops", nextStep: "Call the plumber" },
);

it("suggests what shares a person or a name, says why, and never what is connected or has nothing in common", () => {
	const found = ask(WORK, "film");
	assert.deepEqual(to(found).sort(), ["labels", "site", "sync"]);
	const why = Object.fromEntries(found.map((each) => [each.to, [each.suggestedKind, each.reason]]));
	assert.deepEqual(why.site, ["related_to", "Both mention Cloudflare"]);
	assert.deepEqual(why.labels, ["related_to", "Both with Ada Byron"]);
	assert.deepEqual(ask(WORK, "garden"), []);
	assert.deepEqual(ask(WORK, "career"), []);
	assert.deepEqual(ask(WORK, "nowhere"), []);
	assert.deepEqual(ask(think(WORK, "garden", "Paint a Label printer green"), "garden").map(({ to, reason }) => [to, reason]), [["labels", "Mentions Label printer"]]);
});

it("suggests three at most, the strongest first", () => {
	const many = board(
		...["a", "b", "c", "d", "e", "f"].map((slug) => ({ slug, name: `Plot ${slug}`, nextStep: "Ask Gladstone" })),
		...Array.from({ length: 40 }, (_, n) => ({ slug: `x${n}`, name: `Plot x${n}` })),
	);
	const more = applyUpsertProject(many, { slug: "f", name: "Plot f", nextStep: "Ask Gladstone about Riverside" }, NOW).next;
	const found = ask(applyUpsertProject(more, { slug: "a", name: "Plot a", nextStep: "Ask Gladstone about Riverside" }, NOW).next, "a");
	assert.equal(found.length, 3);
	assert.equal(found[0]?.to, "f");
});

it("keeps a jump as a real edge, beside those a lens hides, and stops suggesting it from both ends", () => {
	const life = applyUpsertProject(
		applyUpsertProject(WORK, { slug: "run", name: "Marathon", zone: "personal" }, NOW).next,
		{ slug: "film", name: "Film", edges: [{ to: "cut", kind: "depends_on" }, { to: "run", kind: "inspired_by" }] },
		NOW,
	).next;
	const keep = { slug: "film", to: "site", kind: "related_to", lens: "work" } as const;
	const kept = applyKeepJump(life, resolveNodes(life), keep);
	assert.deepEqual(kept.find(({ slug }) => slug === "film")?.edges, [{ to: "cut", kind: "depends_on" }, { to: "run", kind: "inspired_by" }, { to: "site", kind: "related_to" }]);
	assert.ok(!to(ask(kept, "film")).includes("site") && !to(ask(kept, "site")).includes("film"));
	assert.deepEqual(applyKeepJump(kept, resolveNodes(kept), keep), kept);
});

it("hides a dismissed jump from both ends and lenses until the two have clearly more in common", () => {
	const gone = applyDismissJump([], resolveNodes(WORK), { slug: "film", to: "site", lens: "work" }, NOW);
	assert.deepEqual(gone, [{ from: "film", to: "site", dismissedAt: NOW, evidenceCount: 1 }]);
	for (const lens of ["all", "work"] as const) {
		assert.ok(!to(ask(WORK, "film", lens, gone)).includes("site"));
		assert.ok(!to(ask(WORK, "site", lens, gone)).includes("film"));
	}
	// More about something else, or a little more, brings nothing back.
	const little = think(think(think(WORK, "film", "Voice, music, captions, colour, sound"), "film", "Try Durable Objects"), "site", "Try Durable Objects");
	assert.ok(!to(ask(little, "film", "all", gone)).includes("site"));
	const much = think(think(little, "film", "Billing with Stripe, mail with Resend"), "site", "Billing with Stripe, mail with Resend");
	assert.ok(to(ask(much, "film", "all", gone)).includes("site"));
	const again = applyDismissJump(gone, resolveNodes(much), { slug: "site", to: "film", lens: "all" }, NOW);
	assert.equal(again.length, 1);
	assert.ok(!to(ask(much, "film", "all", again)).includes("site"));
});

it("never suggests, scores or names through Work Only what isn't work, nor anywhere what is locked", () => {
	const shared = "Run on Cloudflare with Zebulon and Quimby";
	const life = board(
		{ slug: "film", name: "Film", nextStep: shared },
		{ slug: "site", name: "Company site", nextStep: "Tidy up", edges: [{ to: "nana", kind: "related_to" }] },
		{ slug: "trip", name: "Zebulon trip", zone: "personal", nextStep: shared },
		{ slug: "home", name: "Home", nodeType: "realm", zone: "personal" },
		{ slug: "attic", name: "Attic", parent: "home", nextStep: shared },
		{ slug: "psalm", name: "Morning psalm", nodeType: "faith", nextStep: shared },
		{ slug: "papers", name: "Safe papers", zone: "vault", nextStep: shared },
		{ slug: "nana", name: "Nana Ruth", nodeType: "person", zone: "personal", edges: [{ to: "film", kind: "participates_in" }] },
		{ slug: "private-client", name: "PrivateClient", nextStep: shared },
		{ slug: "invoice", name: "Quimby invoice", parent: "private-client", nextStep: shared },
		{ slug: "andro-call", name: "PrivateClient call", nextStep: shared },
	);
	// `film` and `site` share only a hidden person; everything that shares words is hidden.
	assert.deepEqual(ask(life, "film", "work"), []);
	const open = applyUpsertProject(life, { slug: "site", name: "Company site", nextStep: `${shared} for PrivateClient` }, NOW).next;
	assert.deepEqual(ask(open, "film", "work"), []);
	const clear = applyUpsertProject(life, { slug: "site", name: "Company site", nextStep: shared }, NOW).next;
	assert.deepEqual(ask(clear, "film", "work"), [{ to: "site", name: "Company site", suggestedKind: "related_to", reason: "Both mention Cloudflare" }]);

	const hidden = ["trip", "attic", "psalm", "papers", "nana", "private-client", "invoice", "andro-call"];
	const resolved = resolveNodes(clear);
	for (const slug of hidden) {
		assert.deepEqual(ask(clear, slug, "work"), [], slug);
		assert.throws(() => applyKeepJump(clear, resolved, { slug: "film", to: slug, kind: "related_to", lens: "work" }), /can't be connected here/, slug);
		assert.throws(() => applyDismissJump([], resolved, { slug: "film", to: slug, lens: "work" }, NOW), /can't be connected here/, slug);
	}
	// What is hidden changes neither what is suggested nor why: the work lens answers as if it weren't there.
	const without = clear.filter(({ slug }) => !hidden.includes(slug));
	assert.deepEqual(ask(clear, "film", "work"), ask(without, "film", "work"));
	// All Mine finds his own life, and still never the client.
	const mine = JSON.stringify(clear.map(({ slug }) => ask(clear, slug)));
	assert.ok(mine.includes("Both with Nana Ruth"));
	assert.ok(!/ndromeda|invoice|andro-call|Quimby/u.test(mine), mine);
});
