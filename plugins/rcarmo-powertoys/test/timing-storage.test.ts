// What the timing recorder leaves in a session's store: one save per conversation however long it runs, also in a store an
// older build filled with one delta per save.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, it, mock } from "node:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type AssistantMessage, type ConversationId, defineDoc } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { RecordedTimingState } from "../own.ts";
import { emptyRecordedTimingState } from "../timing.ts";
import { PowertoysTimingDoc, TimingCollector } from "../worker.ts";

let folder: string;
let file: string;
let harness: Harness;
let conversation: ConversationId;

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "powertoys-timing-"));
	file = join(folder, "store.sqlite");
	await open();
});
afterEach(async () => {
	mock.timers.reset();
	await harness.close(context);
	await rm(folder, { recursive: true, force: true });
});

async function open() {
	const storage = await openNodeSqliteStorage(file);
	harness = await Harness.open(storage, { models: createModels(), registry: createRegistry() }, context);
	conversation = (await harness.root(context)).id;
}

const opened = () => ({ closing: false, durable: harness }) as unknown as OpenHarness;
const answerAt = (timestamp: number) => ({ timestamp }) as AssistantMessage;

function revisions(): string[] {
	const db = new DatabaseSync(file, { readOnly: true });
	try {
		return db
			.prepare(
				"SELECT r.kind FROM document_revisions r JOIN documents d ON d.id = r.document_id WHERE d.kind = ? ORDER BY r.seq",
			)
			.all(PowertoysTimingDoc.definition.kind)
			.map((row) => String(row.kind));
	} finally {
		db.close();
	}
}

it("keeps one save, not one per change", async () => {
	const collector = new TimingCollector();
	for (let at = 1; at <= 100; at += 1) {
		collector.recordResponse(conversation, answerAt(at), at + 5, opened());
		await collector.stop();
	}
	assert.deepEqual(revisions(), ["base"]);
	const saved = await harness.snapshot(PowertoysTimingDoc, conversation, context);
	assert.equal(Object.keys(saved!.models).length, 100);
});

it("folds what an older build left, keeping its timings", async () => {
	const Old = defineDoc<RecordedTimingState>({
		kind: PowertoysTimingDoc.definition.kind,
		version: 1,
		scope: "conversation",
		history: "latest",
		fork: "current",
		checkpointWhen: () => false,
		initial: emptyRecordedTimingState,
	});
	for (let at = 1; at <= 50; at += 1)
		await harness.commit(async (tx) => {
			const doc = await tx.doc(Old, conversation);
			doc.models = { ...doc.models, [at]: { timestampMs: at } };
		}, context);
	assert.ok(revisions().length >= 50);
	await harness.close(context);
	await open();

	const collector = new TimingCollector();
	collector.recordResponse(conversation, answerAt(51), 60, opened());
	await collector.stop();
	assert.deepEqual(revisions(), ["base"]);
	const saved = await harness.snapshot(PowertoysTimingDoc, conversation, context);
	assert.equal(Object.keys(saved!.models).length, 51);
});

it("saves at most once in 5 seconds, and what waits when it stops", async () => {
	mock.timers.enable({ apis: ["setTimeout"] });
	let commits = 0;
	const counting = {
		closing: false,
		durable: {
			commit: async () => {
				commits += 1;
			},
		},
	} as unknown as OpenHarness;
	const collector = new TimingCollector();
	for (let at = 0; at < 40; at += 1) {
		collector.recordResponse(conversation, answerAt(at), at, counting);
		mock.timers.tick(100);
	}
	assert.equal(commits, 0);
	mock.timers.tick(1_000);
	assert.equal(commits, 1);
	collector.recordResponse(conversation, answerAt(99), 99, counting);
	await collector.stop();
	assert.equal(commits, 2);
	mock.timers.tick(10_000);
	assert.equal(commits, 2);
});
