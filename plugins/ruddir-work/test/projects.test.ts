import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	applyAddThought,
	applySetProjectMode,
	applyUndoProjectMode,
	applyUpsertProject,
	buildPulseActivity,
	enforceSingleFocus,
	matchSessionProject,
	sessionState,
	migrateWorkItems,
	migrateWorkProjects,
	normalizeLinks,
	parseProjectCard,
	planProjectImport,
	sanitizeProject,
} from "../projects.ts";
import { loadCardsFromDir } from "../scripts/import-projects.mjs";
import type { ActivityEntryValue, WorkItemValue, WorkProjectValue } from "../contract.ts";

describe("migrateWorkItems (v1/v2 -> v3)", () => {
	it("preserves every realistic old item and all fields without losing data", () => {
		const oldItems = [
			{
				id: "WI-20261224-001",
				title: "Fix send gate",
				wish: "Hold emails until Owner approves",
				worksWhen: "Fake email is held in Inbox",
				stretch: "Cover scripts too",
				stage: "review",
				priority: "high",
				owner: "Builder",
				reviewer: "Reviewer A",
				tester: undefined,
				verdict: {
					decision: "pass",
					by: "Reviewer A",
					summary: "Looks solid",
					findings: ["Check edge case"],
					at: "2026-12-24T12:00:00.000Z",
				},
				proof: { status: "not_tried" },
				sessionId: "sess-123",
				createdAt: "2026-12-24T10:00:00.000Z",
				updatedAt: "2026-12-24T12:00:00.000Z",
			},
			{
				id: "WI-20261225-002",
				title: "Old item with blank project",
				wish: "",
				worksWhen: "",
				stage: "wish",
				priority: "normal",
				owner: "Unassigned",
				proof: { status: "not_tried" },
				project: "   ",
				createdAt: "2026-12-25T08:00:00.000Z",
				updatedAt: "2026-12-25T08:00:00.000Z",
			},
			{
				id: "WI-20261225-003",
				title: "Item with project slug",
				wish: "Ship demo",
				worksWhen: "Opens on phone",
				stage: "building",
				priority: "low",
				owner: "Mia",
				proof: { status: "works", by: "Tester", note: "OK", at: "2026-12-25T09:00:00.000Z" },
				project: "  edgepilot  ",
				createdAt: "2026-12-25T07:00:00.000Z",
				updatedAt: "2026-12-25T09:00:00.000Z",
			},
		];

		const migrated = migrateWorkItems(oldItems);
		assert.equal(migrated.length, 3);

		assert.equal(migrated[0].id, "WI-20261224-001");
		assert.equal(migrated[0].verdict?.decision, "pass");
		assert.equal(migrated[0].sessionId, "sess-123");
		assert.equal("tester" in migrated[0], false);
		assert.equal("project" in migrated[0], false);

		assert.equal(migrated[1].id, "WI-20261225-002");
		assert.equal("project" in migrated[1], false);

		assert.equal(migrated[2].id, "WI-20261225-003");
		assert.equal(migrated[2].project, "edgepilot");
	});

	it("handles non-array or malformed rows safely without throwing", () => {
		assert.deepEqual(migrateWorkItems(null), []);
		assert.deepEqual(migrateWorkItems({}), []);
		assert.deepEqual(migrateWorkItems([null, "bad", { id: "" }, { id: "WI-1", title: "  " }]), []);
	});
});

describe("project rules (single focus, private, undo)", () => {
	const t1 = "2026-12-25T10:00:00.000Z";
	const t2 = "2026-12-25T11:00:00.000Z";
	const t3 = "2026-12-25T12:00:00.000Z";

	it("enforces at most one project in focus", () => {
		const list: WorkProjectValue[] = [
			{ slug: "a", name: "A", mode: "focus", lastResult: "", nextStep: "", needsJon: "", private: false, updatedAt: t1 },
			{ slug: "b", name: "B", mode: "focus", lastResult: "", nextStep: "", needsJon: "", private: false, updatedAt: t1 },
			{ slug: "c", name: "C", mode: "parked", lastResult: "", nextStep: "", needsJon: "", private: false, updatedAt: t1 },
		];
		const out = enforceSingleFocus(list);
		assert.equal(out.filter((p) => p.mode === "focus").length, 1);
		assert.equal(out.find((p) => p.slug === "a")?.mode, "focus");
		assert.equal(out.find((p) => p.slug === "b")?.mode, "moving");
		assert.equal(out.find((p) => p.slug === "c")?.mode, "parked");
	});

	it("clears sensitive fields for private projects", () => {
		const cleaned = sanitizeProject({
			slug: "private-client",
			name: "PrivateClient",
			mode: "moving",
			lastResult: "secret status",
			nextStep: "secret next step",
			needsJon: "secret question",
			private: true,
			updatedAt: t1,
		});
		assert.equal(cleaned.name, "PrivateClient");
		assert.equal(cleaned.lastResult, "");
		assert.equal(cleaned.nextStep, "");
		assert.equal(cleaned.needsJon, "");
		assert.equal(cleaned.private, true);
	});

	it("moves previous focus to moving and undo restores both atomically", () => {
		let projects: WorkProjectValue[] = [];
		projects = applyUpsertProject(
			projects,
			{ slug: "edgepilot", name: "EdgePilot", mode: "focus", lastResult: "v1 live", nextStep: "Film" },
			t1,
		).next;
		projects = applyUpsertProject(
			projects,
			{ slug: "pi-roam", name: "Pi Roam", mode: "moving", lastResult: "Stable", nextStep: "Now page" },
			t1,
		).next;

		const moved = applySetProjectMode(projects, "pi-roam", "focus", t2);
		assert.equal(moved.result.project.slug, "pi-roam");
		assert.equal(moved.result.project.mode, "focus");
		assert.equal(moved.result.project.updatedAt, t1);
		assert.equal(moved.result.demotedFocus?.slug, "edgepilot");
		assert.equal(moved.result.demotedFocus?.mode, "moving");
		assert.equal(moved.result.demotedFocus?.updatedAt, t1);
		assert.equal(moved.next.filter((p) => p.mode === "focus").length, 1);

		const undone = applyUndoProjectMode(moved.next, moved.result.undo, t3);
		assert.equal(undone.next.find((p) => p.slug === "edgepilot")?.mode, "focus");
		assert.equal(undone.next.find((p) => p.slug === "edgepilot")?.updatedAt, t1);
		assert.equal(undone.next.find((p) => p.slug === "pi-roam")?.mode, "moving");
		assert.equal(undone.next.find((p) => p.slug === "pi-roam")?.updatedAt, t1);
		assert.equal(undone.next.filter((p) => p.mode === "focus").length, 1);
	});

	it("is idempotent when upserting identical content", () => {
		const first = applyUpsertProject(
			[],
			{ slug: "nc-land", name: "Land Project (NC)", mode: "moving", lastResult: "v1 live", nextStep: "Publish v4" },
			t1,
		);
		const second = applyUpsertProject(
			first.next,
			{ slug: "nc-land", name: "Land Project (NC)", mode: "moving", lastResult: "v1 live", nextStep: "Publish v4" },
			t2,
		);
		assert.equal(second.changed, false);
		assert.equal(second.project.updatedAt, t1);
	});

	it("rejects unknown slug on setProjectMode", () => {
		assert.throws(() => applySetProjectMode([], "nope", "focus", t1), /Project not found/);
	});
});

describe("project card import script", () => {
	it("treats private-client as private (name only) even if markdown has text", () => {
		const card = parseProjectCard(
			"private-client",
			"# PrivateClient\n\n- **State:** confidential\n- **Next step:** confidential\n- **Checked on:** 2026-12-25\n",
			"2026-12-25T00:00:00.000Z",
		);
		assert.equal(card.private, true);
		assert.equal(card.name, "PrivateClient");
		assert.equal(card.lastResult, "");
		assert.equal(card.nextStep, "");
		assert.equal(card.needsJon, "");
	});

	it("imports real ~/.config/pi/projects cards idempotently", () => {
		const dir = join(homedir(), ".config/pi/projects");
		const cards = loadCardsFromDir(dir);
		assert.ok(cards.length >= 10, `expected >= 10 cards, got ${cards.length}`);

		const private-client = cards.find((c) => c.slug === "private-client");
		assert.ok(private-client, "private-client card should exist");
		assert.equal(private-client.private, true);
		assert.equal(private-client.lastResult, "");
		assert.equal(private-client.nextStep, "");
		assert.equal(private-client.needsJon, "");

		const firstRun = planProjectImport([], cards, "2026-12-25T15:00:00.000Z");
		assert.equal(firstRun.added.length, cards.length);
		assert.equal(firstRun.updated.length, 0);
		assert.equal(firstRun.projects.filter((p) => p.mode === "focus").length, 1);

		const secondRun = planProjectImport(firstRun.projects, cards, "2026-12-26T15:00:00.000Z");
		assert.equal(secondRun.added.length, 0);
		assert.equal(secondRun.updated.length, 0);
		assert.equal(secondRun.unchanged.length, cards.length);
		assert.deepEqual(secondRun.projects, firstRun.projects);
	});
});

describe("migrateWorkProjects (v1 -> v2), links, thoughts, and pulse helpers", () => {
	const t1 = "2026-12-25T10:00:00.000Z";
	const t2 = "2026-12-25T11:00:00.000Z";

	it("migrates v1 project records safely without losing fields", () => {
		const v1 = [
			{
				slug: "edgepilot",
				name: "EdgePilot",
				mode: "focus",
				lastResult: "Preview up",
				nextStep: "Finish film",
				needsJon: "Watch cut",
				private: false,
				updatedAt: t1,
			},
			{
				slug: "private-client",
				name: "PrivateClient",
				mode: "parked",
				lastResult: "SECRET",
				nextStep: "SECRET",
				needsJon: "SECRET",
				private: true,
				links: ["edgepilot"],
				thoughts: [{ id: "TH-1", text: "SECRET", kind: "thought", at: t1 }],
				updatedAt: t1,
			},
			{
				slug: "pi-roam",
				name: "Pi Roam",
				mode: "moving",
				lastResult: "Now live",
				nextStep: "Voice",
				needsJon: "",
				private: false,
				links: [" EdgePilot ", "edgepilot", "pi-roam", "  "],
				thoughts: [{ id: "TH-2", text: "Keep it calm", kind: "taste", at: t1 }],
				updatedAt: t1,
			},
			null,
			{ slug: "" },
		];

		const migrated = migrateWorkProjects(v1);
		assert.equal(migrated.length, 3);
		assert.equal(migrated[0].slug, "edgepilot");
		assert.equal("links" in migrated[0], false);
		assert.equal("thoughts" in migrated[0], false);

		assert.equal(migrated[1].slug, "private-client");
		assert.equal(migrated[1].private, true);
		assert.equal(migrated[1].lastResult, "");
		assert.equal("links" in migrated[1], false);
		assert.equal("thoughts" in migrated[1], false);

		assert.deepEqual(migrated[2].links, ["edgepilot"]);
		assert.equal(migrated[2].thoughts?.length, 1);
		assert.equal(migrated[2].thoughts?.[0].kind, "taste");
	});

	it("normalizes links and preserves links/thoughts across upsertProject", () => {
		assert.deepEqual(normalizeLinks([" Pi-Roam ", "pi-roam", "edgepilot", ""], "edgepilot"), ["pi-roam"]);

		const created = applyUpsertProject(
			[],
			{ slug: "edgepilot", name: "EdgePilot", mode: "focus", links: ["pi-roam", "young-official", "edgepilot"] },
			t1,
		);
		assert.deepEqual(created.project.links, ["pi-roam", "young-official"]);

		const withThought = applyAddThought(
			created.next,
			{ slug: "edgepilot", text: "Ruddir is the real business case", kind: "decision", links: ["job-scout"] },
			t2,
			"TH-1",
		);
		assert.deepEqual(withThought.project.links, ["pi-roam", "young-official", "job-scout"]);
		assert.equal(withThought.project.thoughts?.[0].id, "TH-1");
		assert.equal(withThought.project.thoughts?.[0].kind, "decision");

		const updated = applyUpsertProject(
			withThought.next,
			{ slug: "edgepilot", name: "EdgePilot", mode: "focus", lastResult: "New cut" },
			t2,
		);
		assert.deepEqual(updated.project.links, ["pi-roam", "young-official", "job-scout"]);
		assert.equal(updated.project.thoughts?.length, 1);
	});

	it("refuses addThought on private or unknown projects", () => {
		const list: WorkProjectValue[] = [
			{ slug: "private-client", name: "PrivateClient", mode: "parked", lastResult: "", nextStep: "", needsJon: "", private: true, updatedAt: t1 },
		];
		assert.throws(() => applyAddThought(list, { slug: "private-client", text: "nope" }, t1, "TH-1"), /private/i);
		assert.throws(() => applyAddThought(list, { slug: "missing", text: "nope" }, t1, "TH-1"), /not found/i);
	});

	it("builds pulse activity with resolved project slugs and matches sessions safely", () => {
		const items: WorkItemValue[] = [
			{
				id: "WI-1",
				title: "Film cut",
				wish: "",
				worksWhen: "",
				stage: "building",
				priority: "high",
				owner: "Mia",
				proof: { status: "not_tried" },
				project: "edgepilot",
				createdAt: t1,
				updatedAt: t1,
			},
		];
		const entries: ActivityEntryValue[] = [
			{ id: "ACT-1", itemId: "WI-1", action: "created", by: "Mia", detail: "Created: Film cut", at: t1 },
			{ id: "ACT-2", itemId: "project:pi-roam", action: "thought:taste", by: "mia", detail: "Keep it calm", at: t2 },
		];
		const pulse = buildPulseActivity(entries, items, 10);
		assert.equal(pulse.length, 2);
		assert.equal(pulse[0].project, "pi-roam");
		assert.equal(pulse[0].itemId, undefined);
		assert.equal(pulse[1].project, "edgepilot");
		assert.equal(pulse[1].itemId, "WI-1");

		const projects: WorkProjectValue[] = [
			{ slug: "edgepilot", name: "EdgePilot", mode: "focus", lastResult: "", nextStep: "", needsJon: "", private: false, updatedAt: t1 },
			{ slug: "private-client", name: "PrivateClient", mode: "parked", lastResult: "", nextStep: "", needsJon: "", private: true, updatedAt: t1 },
		];
		assert.equal(matchSessionProject("Film lead", "edgepilot", projects), "edgepilot");
		assert.equal(matchSessionProject("PrivateClient work", undefined, projects), undefined);
		assert.equal(matchSessionProject("Random chat", "Home", projects), undefined);
	});
});

it("tells a working session by its row's own shape, not by a field the row doesn't have", () => {
	const row = (attention: string, summary: unknown) => ({ kind: "present", touchedAt: 1, attention, summary, access: {}, marks: {} });
	assert.equal(sessionState(row("working", null)), "working");
	assert.equal(sessionState(row("needs-you", { run: "busy", busy: 1 })), "working");
	assert.equal(sessionState(row("none", { run: "idle", busy: 0 })), "idle");
	assert.equal(sessionState({ kind: "inert" }), "idle");
});

it("putting a card somewhere in the Brain leaves it as old as it is", () => {
	const old = "2026-01-01T00:00:00.000Z";
	const now = "2026-12-26T00:00:00.000Z";
	let all = applyUpsertProject([], { slug: "work", name: "Work", nodeType: "realm" }, old).next;
	all = applyUpsertProject(all, { slug: "film", name: "Film", nextStep: "Cut it" }, old).next;
	const placed = applyUpsertProject(all, { slug: "film", name: "Film", parent: "work", pinned: true }, now);
	assert.equal(placed.project.parent, "work");
	assert.equal(placed.project.updatedAt, old);
	assert.equal(applyUpsertProject(placed.next, { slug: "film", name: "Film", parent: "", nextStep: "Show it" }, now).project.updatedAt, now);
});
