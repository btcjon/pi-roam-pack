import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	arr,
	BACKGROUND_CONTEXT,
	contribute,
	type Ctx,
	defineFacet,
	type FacetHost,
	forbidden,
	method,
	obj,
	oneOf,
	type PiRoamPrincipal,
	type SessionId,
	str,
	until,
} from "@earendil-works/pi-roam/v1";
import {
	callerKey,
	Http,
	OneThing,
	ServerRuntime,
	SessionAccess,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { sendRuddirAlert } from "./alerts.ts";
import {
	RoutineItem,
	type RoutineItemValue,
	RoutineRunRecord,
	type RoutineRunRecordValue,
	RoutinesId,
	RoutinesKind,
} from "./contract.ts";
import { routinesPlugin } from "./plugin.ts";
import { changedRoutine, isRoutineDue, parseDailyTime } from "./schedule.ts";
import { extractWebhookToken, verifyWebhookSecret } from "./webhook-auth.ts";

function stripUndefinedDeep<T>(value: T): T {
	if (Array.isArray(value)) {
		return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
	}
	if (value && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			if (v !== undefined) out[k] = stripUndefinedDeep(v);
		}
		return out as T;
	}
	return value;
}

const Routines = routinesPlugin.thingValue(RoutinesKind, "routines", {
	version: 2,
	schema: arr(RoutineItem),
	empty: [],
	migrate: (old) => old as RoutineItemValue[],
});

const Runs = routinesPlugin.thingValue(RoutinesKind, "runs", {
	version: 2,
	schema: arr(RoutineRunRecord),
	empty: [],
	migrate: (old) => old as RoutineRunRecordValue[],
});

const TriggerKind = oneOf("schedule", "manual", "webhook");

/** Live server-side scheduler object keyed by thing ID, independent of any session's opened copy. */
const Scheduler = routinesPlugin.local("dispatch", {
	version: 1,
	params: { thing: RoutinesId },
	members: {
		list: method(obj({}), arr(RoutineItem)),
		dispatch: method(obj({ id: str({ min: 1, max: 80 }), trigger: TriggerKind }), RoutineItem),
	},
});

function makeId(existing: readonly RoutineItemValue[]): string {
	let n = existing.length + 1;
	while (existing.some((r) => r.id === `RT-${String(n).padStart(3, "0")}`)) n += 1;
	return `RT-${String(n).padStart(3, "0")}`;
}

function readCurrentArray<T>(handle: { readonly value: unknown }): readonly T[] {
	const v = handle.value;
	if (Array.isArray(v)) return v as readonly T[];
	if (v && typeof v === "object" && "value" in v) {
		const inner = (v as { readonly value: unknown }).value;
		if (Array.isArray(inner)) return inner as readonly T[];
	}
	return [];
}

function loadOrCreateWebhookSecret(): string {
	const dir = join(homedir(), ".config", "pi");
	const file = join(dir, "ruddir-webhook.secret");
	try {
		if (existsSync(file)) {
			const val = readFileSync(file, "utf8").trim();
			if (val.length >= 16) return val;
		}
		mkdirSync(dir, { recursive: true });
		const generated = randomBytes(32).toString("hex");
		writeFileSync(file, `${generated}\n`, { mode: 0o600 });
		chmodSync(file, 0o600);
		return generated;
	} catch (err) {
		console.error("[ruddir-routines] failed to load or create webhook secret:", err);
		return "";
	}
}

function tickIntervalMs(): number {
	const raw = Number(process.env.RUDDIR_ROUTINES_TICK_MS);
	if (Number.isFinite(raw) && raw >= 50) return raw;
	return 30_000;
}

function jsonResponse(status: number, value: Record<string, unknown>) {
	return { kind: "json" as const, status, value };
}

/**
 * Throws unless the caller may send to `session`'s agent. Routine dispatches go out as this plugin,
 * so without this check anyone who can write routines could inject messages into any session.
 */
async function mustMaySend(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const { principal } = ctx;
	if (principal === undefined) throw forbidden("routines: no caller");
	if (principal.kind === "server" || (principal.kind === "worker" && principal.session === session)) return;
	const access = await ctx.get(SessionAccess, { session, callerKey: callerKey(principal) });
	try {
		const answer = await until(access.answer, (now) => now !== undefined, ctx);
		if (answer?.ticks.includes("send") !== true) {
			throw forbidden("routines: you may not send to this session's agent");
		}
	} finally {
		access.release();
	}
}

function allSchedulerIds(oneValue: string, trackedIds: ReadonlySet<RoutinesId>): RoutinesId[] {
	const ids = new Set<RoutinesId>();
	if (oneValue) ids.add(oneValue as RoutinesId);
	for (const id of trackedIds) {
		if (id) ids.add(id);
	}
	return [...ids];
}

function withScheduler<T>(
	runtime: ServerRuntime,
	thing: RoutinesId,
	use: (scheduler: {
		list: (args: Record<string, never>, ctx: Ctx<PiRoamPrincipal>) => Promise<readonly RoutineItemValue[]>;
		dispatch: (
			args: { id: string; trigger: "schedule" | "manual" | "webhook" },
			ctx: Ctx<PiRoamPrincipal>,
		) => Promise<RoutineItemValue>;
	}, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return runtime.host.root(async (root) => {
		const scheduler = await root.get(Scheduler, { thing });
		try {
			return await use(scheduler, root);
		} finally {
			scheduler.release();
		}
	}, BACKGROUND_CONTEXT);
}

function serveScheduler(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Scheduler, ({ thing }, self) => {
		const list = Routines.at(self, thing);
		const runs = Runs.at(self, thing);
		const runtime = self.registry(ServerRuntime);

		return {
			list: async () => [...readCurrentArray<RoutineItemValue>(list)],
			dispatch: async ({ id, trigger }) => {
				const target = readCurrentArray<RoutineItemValue>(list).find((r) => r.id === id);
				if (!target) throw new Error(`Routine not found: ${id}`);

				const now = new Date().toISOString();
				let status: "ok" | "error" = "ok";
				let note = "Triggered (set a Target Session ID to dispatch automatically)";

				if (target.targetSessionId) {
					try {
						await runtime.value.host.root(async (root) => {
							const control = await root.get(SessionControl, { session: target.targetSessionId as SessionId });
							try {
								await control.send(
									{
										text: `[Routine: ${target.name} (${trigger})]\n\n${target.prompt}`,
										author: { kind: "plugin", plugin: routinesPlugin.name, name: target.name },
										requestId: `ruddir-routine:${target.id}:${Date.now()}`,
										whenBusy: "followUp",
									},
									root,
								);
							} finally {
								control.release();
							}
						}, BACKGROUND_CONTEXT);
						note = `Dispatched to session ${target.targetSessionId.slice(0, 8)}…`;
					} catch (err) {
						status = "error";
						note = `Dispatch failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 380);
						console.error(`[ruddir-routines] dispatch failed for ${target.id} (${trigger}):`, err);
						void sendRuddirAlert(`Ruddir Routine Failed: ${target.name}`, `${target.id} (${trigger}): ${note}`, "high");
					}
				}

				let updated: RoutineItemValue | undefined;
				await list.update(
					(prev) =>
						stripUndefinedDeep(
							prev.map((r) => {
								if (r.id !== id) return r;
								updated = {
									...r,
									runCount: r.runCount + 1,
									lastStatus: status,
									lastRunAt: now,
									lastNote: note,
									updatedAt: now,
								};
								return updated;
							}),
						),
					BACKGROUND_CONTEXT,
				);

				const rec: RoutineRunRecordValue = {
					id: `RUN-${Date.now()}`,
					routineId: target.id,
					routineName: target.name,
					trigger,
					status,
					note,
					at: now,
				};
				await runs.update((prev) => stripUndefinedDeep([rec, ...prev].slice(0, 50)), BACKGROUND_CONTEXT);

				return updated ?? target;
			},
		};
	});
}

function serveWebhook(
	host: FacetHost<PiRoamPrincipal>,
	webhookSecret: string,
	schedulerIds: ReadonlySet<RoutinesId>,
): void {
	contribute(host, routinesPlugin.id("webhook"), (self) => {
		const one = self.get(OneThing, { kind: RoutinesKind.name });
		const runtime = self.registry(ServerRuntime);

		self.contribute(Http, {
			routes: {
				"POST /_ruddir/webhooks/routines/:id": {
					public: true,
					crossSite: true,
					handler: async (request) => {
						const token = extractWebhookToken(
							request.headers as Record<string, string | readonly string[] | undefined>,
						);
						if (!verifyWebhookSecret(webhookSecret, token)) {
							return jsonResponse(401, { ok: false, error: "unauthorized" });
						}
						const id = (request.params?.id ?? "").trim();
						if (!id) return jsonResponse(400, { ok: false, error: "missing routine id" });

						const ids = allSchedulerIds(one.thing.value, schedulerIds);
						for (const thing of ids) {
							try {
								const result = await withScheduler(runtime.value, thing, async (scheduler, root) => {
									const items = await scheduler.list({}, root);
									if (!items.some((r) => r.id === id)) return null;
									return scheduler.dispatch({ id, trigger: "webhook" }, root);
								});
								if (result) {
									return jsonResponse(200, {
										ok: true,
										id: result.id,
										status: result.lastStatus,
										runCount: result.runCount,
									});
								}
							} catch (err) {
								console.error(`[ruddir-routines] webhook dispatch failed for ${id} on ${thing}:`, err);
								return jsonResponse(500, {
									ok: false,
									error: err instanceof Error ? err.message : String(err),
								});
							}
						}
						return jsonResponse(404, { ok: false, error: "routine not found" });
					},
				},
			},
		});
	});
}

function serveTicker(host: FacetHost<PiRoamPrincipal>, schedulerIds: ReadonlySet<RoutinesId>): void {
	contribute(host, routinesPlugin.id("ticker"), (self) => {
		const one = self.get(OneThing, { kind: RoutinesKind.name });
		const runtime = self.registry(ServerRuntime);
		const inFlight = new Set<string>();
		let ticking = false;
		let closed = false;

		const runTick = async () => {
			if (ticking || closed) return;
			ticking = true;
			try {
				const nowMs = Date.now();
				const ids = allSchedulerIds(one.thing.value, schedulerIds);
				for (const thing of ids) {
					if (closed) return;
					try {
						await withScheduler(runtime.value, thing, async (scheduler, root) => {
							const items = await scheduler.list({}, root);
							for (const r of items) {
								if (closed) return;
								if (!r.enabled || !r.targetSessionId) continue;
								if (!isRoutineDue(r, nowMs)) continue;
								const key = `${thing}:${r.id}`;
								if (inFlight.has(key)) continue;
								inFlight.add(key);
								try {
									await scheduler.dispatch({ id: r.id, trigger: "schedule" }, root);
								} catch (err) {
									if (!closed) {
										console.error(`[ruddir-routines] scheduled dispatch failed for ${r.id} on ${thing}:`, err);
									}
								} finally {
									inFlight.delete(key);
								}
							}
						});
					} catch (err) {
						if (!closed) {
							console.error(`[ruddir-routines] scheduler tick failed on ${thing}:`, err);
						}
					}
				}
			} finally {
				ticking = false;
			}
		};

		const intervalMs = tickIntervalMs();
		self.open(
			() => {
				closed = false;
				const timer = setInterval(() => {
					void runTick();
				}, intervalMs);
				timer.unref?.();
				return timer;
			},
			(timer) => {
				closed = true;
				clearInterval(timer);
			},
		);
	});
}

export default defineFacet((host) => {
	const webhookSecret = loadOrCreateWebhookSecret();
	// Only string IDs live here; live handles are opened fresh via Scheduler per use.
	const schedulerIds = new Set<RoutinesId>();

	serveScheduler(host);
	serveWebhook(host, webhookSecret, schedulerIds);
	serveTicker(host, schedulerIds);

	thingServer(host, RoutinesKind, {
		values: [Routines, Runs],
		implement: ({ thing, self }) => {
			const list = Routines.at(self, thing);
			const runs = Runs.at(self, thing);
			const scheduler = self.get(Scheduler, { thing });
			schedulerIds.add(thing);

			return {
				routines: () => list.value,
				runs: () => runs.value,
				createRoutine: async (input, ctx) => {
					const targetSessionId = input.targetSessionId?.trim();
					if (targetSessionId) {
						await mustMaySend(targetSessionId as SessionId, ctx);
					}
					const now = new Date().toISOString();
					const daily = input.dailyTime?.trim()
						? parseDailyTime(input.dailyTime)
							? input.dailyTime.trim()
							: undefined
						: undefined;
					if (input.dailyTime?.trim() && !daily) {
						throw new Error("Daily time must be HH:MM (24-hour, e.g. 08:00).");
					}
					let created!: RoutineItemValue;
					await list.update((prev) => {
						created = {
							id: makeId(prev),
							name: input.name.trim(),
							intervalMinutes: input.intervalMinutes,
							...(daily ? { dailyTime: daily } : {}),
							prompt: input.prompt.trim(),
							...(targetSessionId ? { targetSessionId } : {}),
							enabled: input.enabled ?? true,
							runCount: 0,
							lastStatus: "idle",
							createdAt: now,
							updatedAt: now,
						};
						return stripUndefinedDeep([created, ...prev]);
					}, ctx);
					return created;
				},
				updateRoutine: async ({ id, ...changes }, ctx) => {
					const existing = readCurrentArray<RoutineItemValue>(list).find((r) => r.id === id);
					if (!existing) throw new Error(`Routine not found: ${id}`);
					if (existing.targetSessionId) {
						await mustMaySend(existing.targetSessionId as SessionId, ctx);
					}
					let updated: RoutineItemValue | undefined;
					await list.update(
						(prev) =>
							stripUndefinedDeep(
								prev.map((r) => {
									if (r.id !== id) return r;
									updated = changedRoutine(r, changes, new Date().toISOString());
									return updated;
								}),
							),
						ctx,
					);
					if (!updated) throw new Error(`Routine not found: ${id}`);
					return updated;
				},
				toggleRoutine: async ({ id, enabled }, ctx) => {
					const existing = readCurrentArray<RoutineItemValue>(list).find((r) => r.id === id);
					if (!existing) throw new Error(`Routine not found: ${id}`);
					if (existing.targetSessionId) {
						await mustMaySend(existing.targetSessionId as SessionId, ctx);
					}
					const now = new Date().toISOString();
					let updated: RoutineItemValue | undefined;
					await list.update(
						(prev) =>
							stripUndefinedDeep(
								prev.map((r) => {
									if (r.id !== id) return r;
									updated = { ...r, enabled, updatedAt: now };
									return updated;
								}),
							),
						ctx,
					);
					if (!updated) throw new Error(`Routine not found: ${id}`);
					return updated;
				},
				runNow: async ({ id }, ctx) => {
					const existing = readCurrentArray<RoutineItemValue>(list).find((r) => r.id === id);
					if (!existing) throw new Error(`Routine not found: ${id}`);
					if (existing.targetSessionId) {
						await mustMaySend(existing.targetSessionId as SessionId, ctx);
					}
					return scheduler.dispatch({ id, trigger: "manual" }, ctx);
				},
				deleteRoutine: async ({ id }, ctx) => {
					const existing = readCurrentArray<RoutineItemValue>(list).find((r) => r.id === id);
					if (existing?.targetSessionId) {
						await mustMaySend(existing.targetSessionId as SessionId, ctx);
					}
					await list.update((prev) => stripUndefinedDeep(prev.filter((r) => r.id !== id)), ctx);
					return null;
				},
			};
		},
		deleted: async (thing) => {
			schedulerIds.delete(thing as RoutinesId);
		},
	});
});
