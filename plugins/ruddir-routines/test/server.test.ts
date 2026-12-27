import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	idOf,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner,
	type PagePerson,
	person,
	ROOT_CONVERSATION,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	testModelProvider,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { type RoutinesId, RoutinesKind } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SECRET = "test-routines-webhook-secret-123456";
const PREV_HOME = process.env.HOME;
const PREV_TICK_MS = process.env.RUDDIR_ROUTINES_TICK_MS;

let tempHome: string;
let t: TestServer;
let h: TestHarness;
let me: PagePerson;
let schedulerId: RoutinesId;

before(async () => {
	tempHome = mkdtempSync(join(tmpdir(), "ruddir-routines-test-"));
	const piDir = join(tempHome, ".config", "pi");
	mkdirSync(piDir, { recursive: true });
	const secretFile = join(piDir, "ruddir-webhook.secret");
	writeFileSync(secretFile, `${SECRET}\n`, { mode: 0o600 });
	chmodSync(secretFile, 0o600);
	process.env.HOME = tempHome;
	process.env.RUDDIR_ROUTINES_TICK_MS = "100";

	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	me = await owner(t, context);
	h = await testHarness(t, { plugins: [ROOT], settings: "agent thing" }, context);
	schedulerId = await t.host.root(async (ctx) => {
		const one = await ctx.get(OneThing, { kind: RoutinesKind.name });
		return (await until(one.thing, (id) => id !== "", within("Routines", ctx))) as RoutinesId;
	}, context);
});

after(async () => {
	await h?.close(context);
	await t?.close(context);
	if (PREV_HOME === undefined) delete process.env.HOME;
	else process.env.HOME = PREV_HOME;
	if (PREV_TICK_MS === undefined) delete process.env.RUDDIR_ROUTINES_TICK_MS;
	else process.env.RUDDIR_ROUTINES_TICK_MS = PREV_TICK_MS;
	if (tempHome) rmSync(tempHome, { recursive: true, force: true });
});

async function asPerson<T>(
	who: PagePerson,
	use: (ref: Reference<typeof RoutinesKind.contract>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	const client = await t.client(who, context);
	try {
		return await client.root(
			async (ctx) => use(await ctx.get(RoutinesKind.contract, { workspace: PI_WORKSPACE, thing: schedulerId }), ctx),
			context,
		);
	} finally {
		await client.close(context);
	}
}

async function asOwner<T>(
	use: (ref: Reference<typeof RoutinesKind.contract>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return asPerson(me, use);
}

async function webhook(id: string, secret: string = SECRET) {
	const res = await fetch(`http://127.0.0.1:${t.port}/_ruddir/webhooks/routines/${encodeURIComponent(id)}`, {
		method: "POST",
		headers: { "x-ruddir-webhook-secret": secret },
	});
	return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function entries(): Promise<readonly EntryRecord[]> {
	const client = await t.client(me, context);
	try {
		return await client.root(async (ctx) => {
			const conversation = await ctx.get(AgentConversation, { session: h.session, conversation: ROOT_CONVERSATION });
			return (await conversation.entries!({ order: "ascending", limit: 100 }, ctx)).items as EntryRecord[];
		}, context);
	} finally {
		await client.close(context);
	}
}

async function routineMessages(name: string): Promise<number> {
	const all = await entries();
	return all.filter((e) => JSON.stringify(e.model ?? []).includes(`[Routine: ${name} (`)).length;
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 4000): Promise<boolean> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await predicate()) return true;
		await new Promise((r) => setTimeout(r, 80));
	}
	return false;
}

it("(d) rejects a wrong webhook secret with 401", async () => {
	const res = await webhook("RT-001", "wrong-secret-000000000000000000");
	assert.equal(res.status, 401);
	assert.equal(res.body.ok, false);
});

it("(a) webhook succeeds with 200 and sends exactly one message after the creating session ends", async () => {
	// Open a separate client (simulating an agent session), create a routine, then close that client.
	const created = await asOwner((ref, ctx) =>
		ref.createRoutine!(
			{
				name: "Webhook After Close",
				intervalMinutes: 1440,
				prompt: "Say hello from webhook",
				targetSessionId: h.session,
				enabled: false,
			},
			ctx,
		),
	);
	// Let teardown of the creator's opened copy finish.
	await new Promise((r) => setTimeout(r, 150));

	const res = await webhook(created.id);
	assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
	assert.equal(res.body.ok, true);
	assert.equal(res.body.status, "ok");
	assert.equal(res.body.runCount, 1);

	const arrived = await waitFor(async () => (await routineMessages("Webhook After Close")) >= 1);
	assert.equal(arrived, true, "expected routine message to arrive in target session");
	assert.equal(await routineMessages("Webhook After Close"), 1);
});

it("(b) a due enabled routine runs exactly once by schedule after the creating session ends", async () => {
	const created = await asOwner((ref, ctx) =>
		ref.createRoutine!(
			{
				name: "Scheduled Due",
				intervalMinutes: 1,
				prompt: "Run on schedule",
				targetSessionId: h.session,
				enabled: true,
			},
			ctx,
		),
	);
	// Backdate createdAt indirectly isn't exposed; wait? No, we can check a dailyTime that already passed today!
	const past = new Date(Date.now() - 60_000);
	const pastHour = String(past.getHours()).padStart(2, "0");
	const pastMinute = String(past.getMinutes()).padStart(2, "0");
	await asOwner((ref, ctx) =>
		ref.updateRoutine!({ id: created.id, dailyTime: `${pastHour}:${pastMinute}` }, ctx),
	);
	// Creator client is now closed. Wait for background tick to fire and stay at 1.
	const arrived = await waitFor(async () => (await routineMessages("Scheduled Due")) >= 1, 5000);
	assert.equal(arrived, true, "expected due scheduled routine to fire after creating session closed");
	// Give several extra ticks to verify it does not fire a second time.
	await new Promise((r) => setTimeout(r, 500));
	assert.equal(await routineMessages("Scheduled Due"), 1);
});

it("(c) a disabled routine does not run by schedule, but does run by webhook", async () => {
	const past = new Date(Date.now() - 60_000);
	const pastHour = String(past.getHours()).padStart(2, "0");
	const pastMinute = String(past.getMinutes()).padStart(2, "0");
	const created = await asOwner((ref, ctx) =>
		ref.createRoutine!(
			{
				name: "Disabled Routine",
				intervalMinutes: 1,
				dailyTime: `${pastHour}:${pastMinute}`,
				prompt: "Should only run via webhook",
				targetSessionId: h.session,
				enabled: false,
			},
			ctx,
		),
	);
	await new Promise((r) => setTimeout(r, 500));
	assert.equal(await routineMessages("Disabled Routine"), 0, "disabled routine must not run on schedule");

	const res = await webhook(created.id);
	assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
	const arrived = await waitFor(async () => (await routineMessages("Disabled Routine")) >= 1);
	assert.equal(arrived, true, "disabled routine should still run via webhook");
	assert.equal(await routineMessages("Disabled Routine"), 1);
});

it("(e) refuses a caller without send access to the target session", async () => {
	// Create a shared workspace where Bea is a participant (can write routines there),
	// but has no access to h.session.
	const sharedFolder = mkdtempSync(join(tmpdir(), "ruddir-routines-shared-"));
	try {
		const by = { kind: "person", person: me.person } as const;
		const { shared, sharedScheduler } = await t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const rootWs = await things.pi({}, ctx);
			const made = await makeWorkspace(
				things,
				Project,
				{ workspace: rootWs, name: "Shared Routines", input: { folder: ids.folder(sharedFolder) }, by },
				ctx,
			);
			const sched = await makeThing(
				things,
				RoutinesKind,
				{ workspace: made.workspace, name: "Shared Scheduler", input: {}, by },
				ctx,
			);
			return {
				shared: made.workspace as WorkspaceId,
				sharedScheduler: idOf(RoutinesKind, { ...sched, kind: RoutinesKind.name })!,
			};
		}, context);

		const bea = await person(t, { name: "Bea", in: [shared] }, context);
		const asShared = async <T>(
			who: PagePerson,
			use: (ref: Reference<typeof RoutinesKind.contract>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
		): Promise<T> => {
			const client = await t.client(who, context);
			try {
				return await client.root(
					async (ctx) =>
						use(await ctx.get(RoutinesKind.contract, { workspace: shared, thing: sharedScheduler }), ctx),
					context,
				);
			} finally {
				await client.close(context);
			}
		};

		const denied = (err: unknown) =>
			err instanceof Error && /you may not send to this session's agent/i.test(err.message);

		await assert.rejects(
			asShared(bea, (ref, ctx) =>
				ref.createRoutine!(
					{
						name: "Forbidden Routine",
						intervalMinutes: 60,
						prompt: "Should not be created",
						targetSessionId: h.session,
						enabled: false,
					},
					ctx,
				),
			),
			denied,
		);

		// An owner-created routine targeting h.session cannot be updated, toggled, or run by Bea.
		const own = await asShared(me, (ref, ctx) =>
			ref.createRoutine!(
				{
					name: "Owner Routine",
					intervalMinutes: 60,
					prompt: "Original prompt",
					targetSessionId: h.session,
					enabled: false,
				},
				ctx,
			),
		);
		await assert.rejects(
			asShared(bea, (ref, ctx) => ref.updateRoutine!({ id: own.id, prompt: "Hijacked" }, ctx)),
			denied,
		);
		await assert.rejects(
			asShared(bea, (ref, ctx) => ref.toggleRoutine!({ id: own.id, enabled: true }, ctx)),
			denied,
		);
		await assert.rejects(asShared(bea, (ref, ctx) => ref.runNow!({ id: own.id }, ctx)), denied);
		await assert.rejects(asShared(bea, (ref, ctx) => ref.deleteRoutine!({ id: own.id }, ctx)), denied);
	} finally {
		rmSync(sharedFolder, { recursive: true, force: true });
	}
});

it("(f) agent (worker principal) can manage and run routines targeting its own session", async () => {
	const by = { kind: "person", person: me.person } as const;
	const ownScheduler = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const sched = await makeThing(
			things,
			RoutinesKind,
			{ workspace: h.workspace, name: "Agent Own Routines", input: {}, by },
			ctx,
		);
		return idOf(RoutinesKind, { ...sched, kind: RoutinesKind.name })!;
	}, context);

	const asWorker = <T>(
		use: (ref: Reference<typeof RoutinesKind.contract>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	): Promise<T> =>
		h.host.root(
			async (ctx) =>
				use(await ctx.get(RoutinesKind.contract, { workspace: h.workspace, thing: ownScheduler }), ctx),
			context,
		);

	const created = await asWorker((ref, ctx) =>
		ref.createRoutine!(
			{
				name: "Agent Self Routine",
				intervalMinutes: 1440,
				prompt: "Self check",
				targetSessionId: h.session,
				enabled: false,
			},
			ctx,
		),
	);
	assert.equal(created.targetSessionId, h.session);

	const updated = await asWorker((ref, ctx) =>
		ref.updateRoutine!({ id: created.id, prompt: "Self check updated" }, ctx),
	);
	assert.equal(updated.prompt, "Self check updated");

	const ran = await asWorker((ref, ctx) => ref.runNow!({ id: created.id }, ctx));
	assert.equal(ran.lastStatus, "ok");
	assert.equal(ran.runCount, 1);

	const arrived = await waitFor(async () => (await routineMessages("Agent Self Routine")) >= 1);
	assert.equal(arrived, true, "expected worker-dispatched routine message in its own session");

	await asWorker((ref, ctx) => ref.deleteRoutine!({ id: created.id }, ctx));
});

it("(g) switching a routine on after its daily time fires at once when never run today", async () => {
	const past = new Date(Date.now() - 60_000);
	const pastHour = String(past.getHours()).padStart(2, "0");
	const pastMinute = String(past.getMinutes()).padStart(2, "0");
	const created = await asOwner((ref, ctx) =>
		ref.createRoutine!(
			{
				name: "Enabled After Daily Time",
				intervalMinutes: 1440,
				dailyTime: `${pastHour}:${pastMinute}`,
				prompt: "Check behavior when enabled after daily time",
				targetSessionId: h.session,
				enabled: false,
			},
			ctx,
		),
	);
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(await routineMessages("Enabled After Daily Time"), 0);

	await asOwner((ref, ctx) => ref.toggleRoutine!({ id: created.id, enabled: true }, ctx));
	const arrived = await waitFor(async () => (await routineMessages("Enabled After Daily Time")) >= 1, 3000);
	assert.equal(arrived, true, "current behavior: routine enabled after dailyTime fires at once if not run today");
	await new Promise((r) => setTimeout(r, 400));
	assert.equal(await routineMessages("Enabled After Daily Time"), 1, "fires only once");
});

it("(h) changed or deleted routine during a run preserves edit and never resurrects deleted item", async () => {
	const toUpdate = await asOwner((ref, ctx) =>
		ref.createRoutine!(
			{
				name: "Update During Run",
				intervalMinutes: 1440,
				prompt: "Initial prompt",
				targetSessionId: h.session,
				enabled: false,
			},
			ctx,
		),
	);
	const [runUpdate] = await Promise.all([
		webhook(toUpdate.id),
		asOwner((ref, ctx) => ref.updateRoutine!({ id: toUpdate.id, prompt: "Concurrent edit" }, ctx)),
	]);
	assert.equal(runUpdate.status, 200);
	const afterUpdate = await asOwner(async (ref) => ref.routines!.value.find((r) => r.id === toUpdate.id));
	assert.equal(afterUpdate?.prompt, "Concurrent edit");

	const toDelete = await asOwner((ref, ctx) =>
		ref.createRoutine!(
			{
				name: "Delete During Run",
				intervalMinutes: 1440,
				prompt: "Delete me",
				targetSessionId: h.session,
				enabled: false,
			},
			ctx,
		),
	);
	await Promise.all([
		webhook(toDelete.id),
		asOwner((ref, ctx) => ref.deleteRoutine!({ id: toDelete.id }, ctx)),
	]);
	const afterDelete = await asOwner(async (ref) => ref.routines!.value.find((r) => r.id === toDelete.id));
	assert.equal(afterDelete, undefined, "deleted routine must not be resurrected by an in-flight run");
});

it("(i) archived target session records an error and logs it instead of failing silently", async () => {
	const tempFolder = mkdtempSync(join(tmpdir(), "ruddir-routines-archived-"));
	const logged: unknown[][] = [];
	const origError = console.error;
	console.error = (...args: unknown[]) => {
		logged.push(args);
	};
	try {
		const by = { kind: "person", person: me.person } as const;
		const { projWs, archivedWs } = await t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const rootWs = await things.pi({}, ctx);
			const proj = await makeWorkspace(
				things,
				Project,
				{ workspace: rootWs, name: "Archived Proj", input: { folder: ids.folder(tempFolder) }, by },
				ctx,
			);
			const provider = await testModelProvider(t, { workspace: proj.workspace, by: me, script: ["ok"] }, ctx);
			const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
			const made = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: proj.workspace, name: "Archived Session", input: { model }, by },
				ctx,
			);
			return { projWs: proj.workspace as WorkspaceId, archivedWs: made.workspace as WorkspaceId };
		}, context);

		const created = await asOwner((ref, ctx) =>
			ref.createRoutine!(
				{
					name: "Archived Target",
					intervalMinutes: 1440,
					prompt: "Should handle archived session",
					targetSessionId: archivedWs,
					enabled: false,
				},
				ctx,
			),
		);

		const archived = await waitFor(async () => {
			try {
				await t.host.root(async (ctx) => {
					const ws = await ctx.get(Workspace, { workspace: projWs });
					try {
						await ws.archiveWorkspace!({ workspace: archivedWs, archived: true }, ctx);
					} finally {
						ws.release();
					}
				}, context);
				return true;
			} catch {
				return false;
			}
		}, 5000);
		assert.equal(archived, true, "expected session to finish making and be archived");
		const res = await webhook(created.id);
		assert.equal(res.status, 200);
		assert.equal(res.body.status, "error", "dispatch to archived session should record error status");
		assert.equal(
			logged.some((args) => args.some((a) => String(a).includes("[ruddir-routines]"))),
			true,
			"expected dispatch error to be logged with console.error",
		);
	} finally {
		console.error = origError;
		rmSync(tempFolder, { recursive: true, force: true });
	}
});

it("(j) no handle leaks after 50 webhook runs", async () => {
	const created = await asOwner((ref, ctx) =>
		ref.createRoutine!(
			{
				name: "Fifty Runs",
				intervalMinutes: 1440,
				prompt: "Leak check",
				enabled: false,
			},
			ctx,
		),
	);
	// Warm up once
	const warm = await webhook(created.id);
	assert.equal(warm.status, 200);
	const refsBefore = t.host.references(SessionControl).value.length;

	for (let i = 0; i < 50; i += 1) {
		const res = await webhook(created.id);
		assert.equal(res.status, 200, `run ${i + 1} failed: ${JSON.stringify(res.body)}`);
	}
	const refsAfter = t.host.references(SessionControl).value.length;
	assert.equal(refsAfter, refsBefore, `SessionControl refs grew from ${refsBefore} to ${refsAfter}`);
});

it("(k) due routine runs only once across double tick and server restart", async () => {
	const s2 = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	let s2Restarted: TestServer | undefined;
	try {
		const me2 = await owner(s2, context);
		const sched2 = await s2.host.root(async (ctx) => {
			const one = await ctx.get(OneThing, { kind: RoutinesKind.name });
			return (await until(one.thing, (id) => id !== "", within("Routines", ctx))) as RoutinesId;
		}, context);
		const h2 = await testHarness(s2, { plugins: [ROOT], settings: "agent thing" }, context);
		const past = new Date(Date.now() - 60_000);
		const pastHour = String(past.getHours()).padStart(2, "0");
		const pastMinute = String(past.getMinutes()).padStart(2, "0");

		const c1 = await s2.client(me2, context);
		let routineId = "";
		try {
			const created = await c1.root(async (ctx) => {
				const ref = await ctx.get(RoutinesKind.contract, { workspace: PI_WORKSPACE, thing: sched2 });
				return ref.createRoutine!(
					{
						name: "Once Across Restart",
						intervalMinutes: 1440,
						dailyTime: `${pastHour}:${pastMinute}`,
						prompt: "Run once even after restart",
						targetSessionId: h2.session,
						enabled: true,
					},
					ctx,
				);
			}, context);
			routineId = created.id;
		} finally {
			await c1.close(context);
		}

		// Wait for first scheduled run before restart
		const countRuns = async (srv: TestServer) => {
			const cl = await srv.client(me2, context);
			try {
				return await cl.root(async (ctx) => {
					const ref = await ctx.get(RoutinesKind.contract, { workspace: PI_WORKSPACE, thing: sched2 });
					return ref.routines!.value.find((r) => r.id === routineId)?.runCount ?? 0;
				}, context);
			} finally {
				await cl.close(context);
			}
		};
		const ranBefore = await waitFor(async () => (await countRuns(s2)) >= 1, 5000);
		assert.equal(ranBefore, true, "expected routine to run before restart");
		await new Promise((r) => setTimeout(r, 350));
		assert.equal(await countRuns(s2), 1, "double tick before restart must run only once");

		await h2.close(context);
		s2Restarted = await s2.restart(context);
		await new Promise((r) => setTimeout(r, 450));
		assert.equal(await countRuns(s2Restarted), 1, "after server restart, daily routine must not run a second time");
	} finally {
		await (s2Restarted ?? s2).close(context);
	}
});
