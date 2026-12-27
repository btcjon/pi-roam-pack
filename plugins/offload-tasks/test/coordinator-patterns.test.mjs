import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	createDurableOffload,
	deliverPendingReports,
	ensureReport,
	formatTaskPrompt,
	maybeWakeRoomOpen,
	reportKey,
	roomOpenText,
} from "../src/engine/index.js";

/** Minimal in-memory durable stub sufficient to exercise DurableTasks, room-open wakeups, and report delivery. */
function makeMockRuntime() {
	const docs = new Map();
	const admitted = [];
	const createdTasks = [];
	let nextTaskId = 1;
	let failNextAdmit = null;
	let parentAvailable = true;
	const counts = { commits: 0, snapshots: 0, conversations: 0, waitForTask: 0 };

	const keyOf = (doc, id) => `${doc.kind}:${id}`;
	const clone = (v) => JSON.parse(JSON.stringify(v));

	const getDoc = (doc, id) => {
		const k = keyOf(doc, id);
		if (!docs.has(k)) docs.set(k, clone(doc.initial()));
		return docs.get(k);
	};

	const parentHandle = {
		async admit(_tx, item) {
			if (failNextAdmit) {
				const err = failNextAdmit;
				failNextAdmit = null;
				throw err;
			}
			admitted.push(clone(item));
		},
	};

	const access = {
		async snapshot(doc, id) {
			counts.snapshots++;
			return clone(getDoc(doc, id));
		},
		async conversation(id) {
			counts.conversations++;
			if (id === 1 && parentAvailable) return parentHandle;
			return undefined;
		},
		async waitForTask() {
			counts.waitForTask++;
			// Simulate a long-running background task that would stall if awaited by delegate.
			await new Promise((resolve) => setTimeout(resolve, 10_000));
		},
		async commit(fn) {
			counts.commits++;
			// Snapshot current docs so a thrown error inside fn rolls back cleanly like a real DB tx.
			const backup = new Map();
			for (const [k, v] of docs.entries()) backup.set(k, clone(v));
			const tx = {
				async doc(doc, id) {
					return getDoc(doc, id);
				},
				async createTask(kind, input, opts) {
					const id = nextTaskId++;
					createdTasks.push({ id, kind: kind.name, input, opts });
					return id;
				},
				async task(id) {
					const found = createdTasks.find((t) => t.id === id);
					if (!found) return undefined;
					return { state: { status: "running" } };
				},
				async signal() {},
			};
			try {
				return await fn(tx);
			} catch (err) {
				docs.clear();
				for (const [k, v] of backup.entries()) docs.set(k, v);
				throw err;
			}
		},
	};

	const durable = {
		defineDoc: (def) => def,
		defineSignal: (def) => def,
		defineTask: (def) => def,
		defineTool: (def) => def,
		defineExtension: (def) => def,
		hook: (target, handlers) => ({ target, handlers }),
		hookTask: (task, input) => ({ task, input }),
		section: (name, fn) => ({ name, fn }),
		GenerationTask: { name: "generation" },
		SubmissionSettled: { key: (k) => `settled:${k}` },
		AgentDoc: { kind: "agent", initial: () => ({}) },
		LiveDoc: { kind: "live", initial: () => ({}) },
		UsageDoc: { kind: "usage", initial: () => ({ models: {} }) },
		InboxDoc: { kind: "inbox", initial: () => ({ items: [] }) },
		ConversationIdle: class ConversationIdle extends Error {},
	};

	return {
		runtime: { durable, withAbortSignal: (s, ctx) => ctx },
		access,
		counts,
		resetCounts: () => {
			counts.commits = 0;
			counts.snapshots = 0;
			counts.conversations = 0;
			counts.waitForTask = 0;
		},
		admitted,
		createdTasks,
		getBoard: (id = 1) => getDoc({ kind: "offload.board", initial: () => ({ counter: 0, tasks: {}, notes: [], seen: {}, calls: [] }) }, id),
		setBoard: (val, id = 1) => docs.set(`offload.board:${id}`, clone(val)),
		setFailNextAdmit: (err) => {
			failNextAdmit = err;
		},
		setParentAvailable: (ok) => {
			parentAvailable = ok;
		},
		parentHandle,
	};
}

describe("Pattern 3: verbatim words passthrough on delegate", () => {
	it("returns brief unchanged when words is omitted or blank", () => {
		assert.equal(formatTaskPrompt("Do the thing", undefined), "Do the thing");
		assert.equal(formatTaskPrompt("Do the thing", ""), "Do the thing");
		assert.equal(formatTaskPrompt("Do the thing", "   \n  "), "Do the thing");
	});

	it("quotes multi-line user words verbatim alongside the brief", () => {
		const exact = "Check why billing failed on invoice #42.\nDo NOT refund yet — just tell me.";
		const out = formatTaskPrompt("Investigate invoice #42 and report back.", exact);
		assert.match(out, /A person wrote \(verbatim\):/);
		assert.ok(out.includes("> Check why billing failed on invoice #42."));
		assert.ok(out.includes("> Do NOT refund yet — just tell me."));
		assert.match(out, /Your task \(and nothing more\):/);
		assert.ok(out.endsWith("Investigate invoice #42 and report back."));
	});

	it("stores task.words verbatim and sets task.prompt via DurableTasks.start", async () => {
		const mock = makeMockRuntime();
		const offload = createDurableOffload(mock.runtime, { config: { maxConcurrent: 2 } });
		const tasks = offload.tasks(mock.access, 1);
		const exactWords = "Please fix the typo on line 12 of README.md only.";
		const task = await tasks.start(
			{ title: "Fix typo", task: "Update README.md line 12.", words: exactWords },
			{ cwd: "/tmp" },
			{},
			"call-1",
		);
		assert.equal(task.words, exactWords);
		assert.ok(task.prompt.includes(`> ${exactWords}`));
		assert.ok(task.prompt.includes("Update README.md line 12."));
	});

	it("exposes optional words parameter on the delegate tool spec", () => {
		const mock = makeMockRuntime();
		const offload = createDurableOffload(mock.runtime);
		const delegateTool = offload.tools.find((t) => t.spec.name === "delegate");
		assert.ok(delegateTool);
		assert.ok(delegateTool.spec.parameters.properties.words);
		assert.equal(delegateTool.spec.parameters.properties.words.type, "string");
		assert.ok(!delegateTool.spec.parameters.required?.includes("words"));
	});
});

describe("Pattern 1: concurrency cap + room open wakeup", () => {
	it("queues at maxConcurrent, marks waitingForRoom, and reports capacityReached", async () => {
		const mock = makeMockRuntime();
		const offload = createDurableOffload(mock.runtime, { config: { maxConcurrent: 2 } });
		const tasks = offload.tasks(mock.access, 1);

		const t1 = await tasks.start({ title: "A", task: "a" }, { cwd: "/tmp" }, {}, "c1");
		const t2 = await tasks.start({ title: "B", task: "b" }, { cwd: "/tmp" }, {}, "c2");
		const t3 = await tasks.start({ title: "C", task: "c" }, { cwd: "/tmp" }, {}, "c3");

		assert.equal(t1.status, "running");
		assert.equal(t2.status, "running");
		assert.equal(t3.status, "queued");
		assert.equal(mock.getBoard().waitingForRoom, true);
		assert.equal(typeof mock.getBoard().waitingForRoomAt, "number");
	});

	it("wakes dispatcher once when a slot opens and does not double-wake", async () => {
		const mock = makeMockRuntime();
		const offload = createDurableOffload(mock.runtime, { config: { maxConcurrent: 2 } });
		const tasks = offload.tasks(mock.access, 1);

		await tasks.start({ title: "A", task: "a" }, { cwd: "/tmp" }, {}, "c1");
		await tasks.start({ title: "B", task: "b" }, { cwd: "/tmp" }, {}, "c2");
		await tasks.start({ title: "C", task: "c" }, { cwd: "/tmp" }, {}, "c3");

		// Cancelling the queued task while still at cap (2/2 running) must NOT wake.
		await tasks.cancel("t3", "agent", {});
		assert.equal(mock.admitted.length, 0);
		assert.equal(mock.getBoard().waitingForRoom, true);

		// Dropping running below cap triggers exactly one wakeup.
		const engineLike = {
			host: {},
			docs: { BoardDoc: offload.BoardDoc },
		};
		const board = mock.getBoard();
		board.tasks.t1.task.status = "done";
		mock.setBoard(board);

		let woke = false;
		await mock.access.commit(async (tx) => {
			const b = await tx.doc(offload.BoardDoc, 1);
			woke = await maybeWakeRoomOpen(engineLike, tx, mock.parentHandle, b, 2);
		});
		assert.equal(woke, true);
		assert.equal(mock.admitted.length, 1);
		assert.equal(mock.admitted[0].entry.data.kind, "room_open");
		assert.equal(mock.admitted[0].content, roomOpenText(1, 2, 0));
		assert.equal(mock.getBoard().waitingForRoom, undefined);

		// Second completion does NOT wake again.
		await mock.access.commit(async (tx) => {
			const b = await tx.doc(offload.BoardDoc, 1);
			b.tasks.t2.task.status = "done";
			woke = await maybeWakeRoomOpen(engineLike, tx, mock.parentHandle, b, 2);
		});
		assert.equal(woke, false);
		assert.equal(mock.admitted.length, 1);
	});
});

describe("Pattern 2: durable once-per-run completion reports + sweep", () => {
	it("persists report once per run and skips cancelled or zero-run tasks", () => {
		const board = { counter: 0, tasks: {}, notes: [], seen: {}, calls: [] };
		const doneRecord = {
			task: {
				id: "t1",
				title: "Done task",
				status: "done",
				runs: 1,
				resultText: "All good",
				usage: { input: 0, output: 0, cost: 0 },
			},
			child: 99,
		};
		const r1 = ensureReport(board, doneRecord, 4000);
		assert.ok(r1);
		assert.equal(r1.key, reportKey("t1", 1));
		assert.equal(r1.deliveredAt, undefined);
		assert.equal(r1.attempts, 0);

		// Calling again for the same run returns existing entry unchanged.
		const r2 = ensureReport(board, { ...doneRecord, task: { ...doneRecord.task, resultText: "Changed" } }, 4000);
		assert.equal(r2, r1);
		assert.ok(r2.message.includes("All good"));

		// Cancelled or zero-run tasks do not create completion reports.
		assert.equal(ensureReport(board, { task: { id: "t2", title: "C", status: "cancelled", runs: 1 } }, 4000), undefined);
		assert.equal(ensureReport(board, { task: { id: "t3", title: "Q", status: "done", runs: 0 } }, 4000), undefined);
	});

	it("keeps report pending on missing parent or admit failure, then delivers once on retry", async () => {
		const mock = makeMockRuntime();
		const offload = createDurableOffload(mock.runtime, { config: { maxConcurrent: 2 } });
		const engineLike = {
			host: {},
			docs: { BoardDoc: offload.BoardDoc },
		};

		const board = mock.getBoard();
		board.tasks.t1 = {
			task: {
				id: "t1",
				title: "Build X",
				status: "done",
				runs: 1,
				resultText: "Built X cleanly",
				usage: { input: 0, output: 0, cost: 0 },
			},
			child: 42,
			spec: {},
			seed: "abc",
			pending: [],
			writes: [],
		};
		ensureReport(board, board.tasks.t1, 4000);
		mock.setBoard(board);

		// 1. Parent unavailable -> report remains durably undelivered.
		mock.setParentAvailable(false);
		const res1 = await deliverPendingReports(engineLike, mock.access, 1, {});
		assert.deepEqual(res1, { attempted: 0, delivered: 0, pending: 1, errors: 0 });
		assert.equal(mock.admitted.length, 0);

		// 2. Parent available, admit throws -> tx rolls back, deliveredAt stays unset, attempts increments.
		mock.setParentAvailable(true);
		mock.setFailNextAdmit(new Error("transient mailbox error"));
		const res2 = await deliverPendingReports(engineLike, mock.access, 1, {});
		assert.deepEqual(res2, { attempted: 1, delivered: 0, pending: 1, errors: 1 });
		assert.equal(mock.admitted.length, 0);
		const failedReport = mock.getBoard().reports["t1:run1"];
		assert.equal(failedReport.deliveredAt, undefined);
		assert.equal(failedReport.attempts, 1);
		assert.equal(failedReport.lastError, "transient mailbox error");

		// 3. Next sweep succeeds -> delivered once, deliveredAt and readAt stamped.
		const res3 = await deliverPendingReports(engineLike, mock.access, 1, {});
		assert.deepEqual(res3, { attempted: 1, delivered: 1, pending: 0, errors: 0 });
		assert.equal(mock.admitted.length, 1);
		const deliveredReport = mock.getBoard().reports["t1:run1"];
		assert.equal(typeof deliveredReport.deliveredAt, "number");
		assert.equal(deliveredReport.lastError, undefined);
		assert.equal(typeof mock.getBoard().tasks.t1.task.readAt, "number");

		// 4. Subsequent sweep is a no-op (no duplicate delivery).
		const res4 = await deliverPendingReports(engineLike, mock.access, 1, {});
		assert.deepEqual(res4, { attempted: 0, delivered: 0, pending: 0, errors: 0 });
		assert.equal(mock.admitted.length, 1);
	});

	it("sweepReports catches missed finished runs without re-delivering already-read tasks", async () => {
		const mock = makeMockRuntime();
		const offload = createDurableOffload(mock.runtime, { config: { maxConcurrent: 2 } });
		const tasks = offload.tasks(mock.access, 1);

		const board = mock.getBoard();
		// Missed finished run (no report, no readAt).
		board.tasks.t1 = {
			task: {
				id: "t1",
				title: "Missed run",
				status: "done",
				runs: 2,
				resultText: "Finished while restarting",
				usage: { input: 0, output: 0, cost: 0 },
			},
			spec: {},
			seed: "s1",
			pending: [],
			writes: [],
		};
		// Already-read finished run (legacy task before durable reports existed).
		board.tasks.t2 = {
			task: {
				id: "t2",
				title: "Old read run",
				status: "done",
				runs: 1,
				readAt: 1000,
				resultText: "Old result",
				usage: { input: 0, output: 0, cost: 0 },
			},
			spec: {},
			seed: "s2",
			pending: [],
			writes: [],
		};
		// Running task (must not be touched or woken).
		board.tasks.t3 = {
			task: { id: "t3", title: "Still running", status: "running", runs: 1 },
			spec: {},
			seed: "s3",
			pending: [],
			writes: [],
		};
		mock.setBoard(board);

		const res = await tasks.sweepReports({});
		assert.deepEqual(res, { missed: 1, attempted: 1, delivered: 1, pending: 0, errors: 0 });
		assert.equal(mock.admitted.length, 1);
		assert.equal(mock.admitted[0].entry.data.taskId, "t1");
		assert.equal((await tasks.pendingReports({})).length, 0);

		// Second sweep delivers nothing.
		const res2 = await tasks.sweepReports({});
		assert.deepEqual(res2, { missed: 0, attempted: 0, delivered: 0, pending: 0, errors: 0 });
		assert.equal(mock.admitted.length, 1);
	});
});

describe("Non-blocking delegate & zero-write idle sweep", () => {
	it("delegate tool returns immediately without waiting on background runs or sweepReports", async () => {
		const mock = makeMockRuntime();
		const offload = createDurableOffload(mock.runtime, { config: { maxConcurrent: 4 } });
		const delegateTool = offload.tools.find((t) => t.spec.name === "delegate");
		assert.ok(delegateTool);

		const api = {
			...mock.access,
			conversationId: 1,
			taskId: 901,
			env: { cwd: "/tmp" },
			async agent() {
				return { cwd: "/tmp", model: { provider: "test", modelId: "m1" }, thinkingLevel: "medium" };
			},
		};

		const tasks = offload.tasks(mock.access, 1);
		const t0 = performance.now();
		const [res, sweepRes] = await Promise.all([
			delegateTool.run({ title: "Fast spawn", task: "Do background work", tier: "standard" }, api, {}),
			tasks.sweepReports({}),
		]);
		const elapsedMs = performance.now() - t0;

		assert.ok(elapsedMs < 200, `delegate took ${elapsedMs.toFixed(1)}ms (expected < 200ms)`);
		assert.equal(res.details.id, "t1");
		assert.equal(res.details.status, "running");
		assert.equal(mock.counts.waitForTask, 0);
		assert.equal(mock.createdTasks.length, 1);
		assert.equal(mock.createdTasks[0].kind, "offload.run");
		assert.equal(mock.createdTasks[0].opts.background, true);
		assert.deepEqual(sweepRes, { missed: 0, attempted: 0, delivered: 0, pending: 0, errors: 0 });
	});

	it("idle sweepReports performs zero write commits and a single read-only snapshot", async () => {
		const mock = makeMockRuntime();
		const offload = createDurableOffload(mock.runtime, { config: { maxConcurrent: 4 } });
		const tasks = offload.tasks(mock.access, 1);

		// Populate board with an active task and an already-read finished task.
		const board = mock.getBoard();
		board.tasks.t1 = {
			task: { id: "t1", title: "Running", status: "running", runs: 1 },
			spec: {},
			seed: "s1",
			pending: [],
			writes: [],
		};
		board.tasks.t2 = {
			task: { id: "t2", title: "Already read", status: "done", runs: 1, readAt: 1234 },
			spec: {},
			seed: "s2",
			pending: [],
			writes: [],
		};
		mock.setBoard(board);
		mock.resetCounts();

		const res = await tasks.sweepReports({});
		assert.deepEqual(res, { missed: 0, attempted: 0, delivered: 0, pending: 0, errors: 0 });
		assert.equal(mock.counts.commits, 0, "idle sweep must not open a write transaction");
		assert.equal(mock.counts.snapshots, 1, "idle sweep should read only one snapshot");
		assert.equal(mock.counts.conversations, 0, "idle sweep should not look up parent conversation");
	});

	it("deliverPendingReports strips message body after delivery while preserving idempotency", async () => {
		const mock = makeMockRuntime();
		const offload = createDurableOffload(mock.runtime, { config: { maxConcurrent: 2 } });
		const engineLike = { host: {}, docs: { BoardDoc: offload.BoardDoc } };

		const board = mock.getBoard();
		board.tasks.t1 = {
			task: {
				id: "t1",
				title: "Big output",
				status: "done",
				runs: 1,
				resultText: "x".repeat(5000),
				usage: { input: 0, output: 0, cost: 0 },
			},
			child: 77,
			spec: {},
			seed: "s1",
			pending: [],
			writes: [],
		};
		ensureReport(board, board.tasks.t1, 4000);
		mock.setBoard(board);

		const res1 = await deliverPendingReports(engineLike, mock.access, 1, {});
		assert.deepEqual(res1, { attempted: 1, delivered: 1, pending: 0, errors: 0 });
		const delivered = mock.getBoard().reports["t1:run1"];
		assert.equal(typeof delivered.deliveredAt, "number");
		assert.equal(delivered.message, undefined, "delivered report body should be cleared to prevent board bloat");

		mock.resetCounts();
		const res2 = await deliverPendingReports(engineLike, mock.access, 1, {});
		assert.deepEqual(res2, { attempted: 0, delivered: 0, pending: 0, errors: 0 });
		assert.equal(mock.counts.commits, 0);
		assert.equal(mock.counts.conversations, 0);
		assert.equal(mock.counts.snapshots, 1);
	});
});
