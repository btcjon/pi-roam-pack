import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { arr, BACKGROUND_CONTEXT, defineFacet, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, ServerRuntime, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BurnEntry,
	type BurnEntryValue,
	BurnGuardState,
	type BurnGuardValue,
	CockpitKind,
	FleetMember,
	type FleetMemberValue,
} from "./contract.ts";
import { mergeBurnSummaries, readLiveUsageSummaries } from "./burn-telemetry.ts";
import { reconcileFleet, type RootWorkspaceChild } from "./fleet-match.ts";
import { cockpitPlugin } from "./plugin.ts";
import { readHostStats } from "./telemetry.ts";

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

const DEFAULT_BURN_GUARD: BurnGuardValue = {
	mode: "normal",
	claudeReservePct: 15,
	codexReservePct: 5,
	geminiReservePct: 5,
	note: "Claude keeps 15% reserve for Mia COS & Planner chats; Codex & Gemini run to 5% reserve.",
	updatedAt: new Date().toISOString(),
};

const BurnGuard = cockpitPlugin.thingValue(CockpitKind, "burn-guard", {
	version: 1,
	schema: BurnGuardState,
	empty: DEFAULT_BURN_GUARD,
});

const Fleet = cockpitPlugin.thingValue(CockpitKind, "fleet", {
	version: 1,
	schema: arr(FleetMember),
	empty: [],
});

const BurnLog = cockpitPlugin.thingValue(CockpitKind, "burn-log", {
	version: 1,
	schema: arr(BurnEntry),
	empty: [],
});

interface FleetBlueprint {
	key: string;
	name: string;
	kind: "session" | "place";
	isPrivate: boolean;
	folderSlug?: string;
	preferWorkDir?: boolean;
}

const FLEET_BLUEPRINT: readonly FleetBlueprint[] = [
	{ key: "mia", name: "Mia (Chief of Staff)", kind: "session", isPrivate: false },
	{ key: "planner", name: "Planner", kind: "session", isPrivate: false },
	{ key: "design", name: "Design", kind: "session", isPrivate: false },
	{ key: "ops", name: "Machine Maintenance", kind: "session", isPrivate: false },
	{ key: "research-agent", name: "Research & Notion", kind: "session", isPrivate: false },
	{
		key: "place-engineering",
		name: "Engineering",
		kind: "place",
		isPrivate: false,
		folderSlug: "engineering",
		preferWorkDir: true,
	},
	{ key: "place-research", name: "Research", kind: "place", isPrivate: false, folderSlug: "research" },
	{ key: "place-finance", name: "Finance (Private)", kind: "place", isPrivate: true, folderSlug: "finance-private" },
	{ key: "place-clients", name: "Clients (Private)", kind: "place", isPrivate: true, folderSlug: "clients-private" },
];

const PLACE_CHARTERS: Record<string, string> = {
	"place-engineering":
		"# Engineering Place Charter\n\n- Scope: Software builds, infrastructure, plugins, tests, and system fixes.\n- Always file scoped jobs on the Work board (`ruddir__work__board__create`) with `Works when` and `Stretch:`.\n- Enforce independent review (`submit_verdict`) and independent real-try proof (`record_proof`).\n- Raise a Rule 2 Inbox card (`ruddir__approvals__gate__ask`) before publishing, deleting data, changing access/keys, or forced restarts.\n",
	"place-research":
		"# Research Place Charter\n\n- Scope: Deep web research, Notion synthesis, competitive analysis, and durable World Context curation.\n- Store verified durable findings in Memory & World (`ruddir__world__brain__remember`).\n- Render clean dark-themed comparison tables and summaries via `pi.html-widgets` when helpful.\n",
	"place-finance":
		"# Finance (Private) — Rule 3 Isolated Place\n\n- STRICT RULE 3 PRIVACY: Never log, copy, or reference financial amounts, accounts, or personal matters in shared Work boards, shared Memory & World, or public files.\n- Raise a Rule 2 Inbox card with exact dollar amounts and recipients visible in `summary` / `amountOrTarget` before any money movement or external send.\n",
	"place-clients":
		"# Clients (Private) — Rule 3 Isolated Place\n\n- STRICT RULE 3 PRIVACY: Keep client deliverables, emails, and confidential notes strictly inside this Private Place — never in shared trackers or public logs.\n- Always raise a Rule 2 Inbox card before sending emails, posting externally, or publishing client work.\n",
};

function ensurePlaceFolder(bp: FleetBlueprint): string {
	const home = os.homedir();
	let dir: string;
	if (bp.preferWorkDir && existsSync(path.join(home, "work"))) {
		dir = path.join(home, "work");
	} else {
		dir = path.join(home, ".config", "pi", "places", bp.folderSlug ?? bp.key);
		mkdirSync(dir, { recursive: true });
	}
	const charter = PLACE_CHARTERS[bp.key];
	if (charter) {
		const agentsFile = path.join(dir, "AGENTS.md");
		if (!existsSync(agentsFile)) {
			try {
				writeFileSync(agentsFile, charter, "utf8");
			} catch {
				// non-fatal if directory is read-only
			}
		}
	}
	return dir;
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

export default defineFacet((host) => {
	thingServer(host, CockpitKind, {
		values: [BurnGuard, Fleet, BurnLog],
		implement: ({ thing, self }) => {
			const runtime = self.registry(ServerRuntime);
			const state = BurnGuard.at(self, thing);
			const fleetState = Fleet.at(self, thing);
			const burnLog = BurnLog.at(self, thing);
			return {
				burnGuard: () => state.value,
				fleet: () => fleetState.value,

				hostStats: async () => readHostStats(),
				setBurnGuard: async (input, ctx) => {
					const now = new Date().toISOString();
					let next!: BurnGuardValue;
					await state.update((prev) => {
						next = {
							mode: input.mode ?? prev.mode,
							claudeReservePct: input.claudeReservePct ?? prev.claudeReservePct,
							codexReservePct: input.codexReservePct ?? prev.codexReservePct,
							geminiReservePct: input.geminiReservePct ?? prev.geminiReservePct,
							note: input.note !== undefined ? input.note.trim() : prev.note,
							updatedAt: now,
						};
						return stripUndefinedDeep(next);
					}, ctx);
					return next;
				},
				reportBurn: async (input) => {
					const now = new Date().toISOString();
					const id = `BRN-${Date.now()}`;
					const entry: BurnEntryValue = {
						id,
						provider: input.provider.trim(),
						model: input.model.trim(),
						sessionName: (input.sessionName ?? "unknown").trim(),
						inputTokens: input.inputTokens,
						outputTokens: input.outputTokens,
						cacheReadTokens: input.cacheReadTokens ?? 0,
						cacheWriteTokens: input.cacheWriteTokens ?? 0,
						cost: input.cost,
						modelCalls: input.modelCalls,
						at: now,
					};
					await burnLog.update((prev) => stripUndefinedDeep([entry, ...prev].slice(0, 500)), BACKGROUND_CONTEXT);
					return entry;
				},
				burnSnapshot: async () => {
					const entries = readCurrentArray<BurnEntryValue>(burnLog);
					const dataDir = runtime.value?.dataDir;
					const liveSummaries = dataDir ? readLiveUsageSummaries(dataDir) : [];
					return mergeBurnSummaries(entries, liveSummaries);
				},
				bootstrapFleet: async (_input, ctx) => {
					const things = await ctx.get(Things, {});
					const pi = await things.pi({}, ctx);
					const existing = [...readCurrentArray<FleetMemberValue>(fleetState)];

					let rootChildren: readonly RootWorkspaceChild[] = [];
					const piRef = await ctx.get(Workspace, { workspace: pi });
					try {
						const watch = await piRef.children.watch(ctx);
						try {
							rootChildren = watch.value.rows.map((row) => ({
								workspace: row.workspace,
								name: row.name,
								kind: row.kind,
							}));
						} finally {
							await watch.stop();
						}
					} finally {
						piRef.release();
					}

					const allIds = [
						...new Set<WorkspaceId>([
							...existing.map((m) => m.workspaceId as WorkspaceId),
							...rootChildren.map((c) => c.workspace as WorkspaceId),
						]),
					];
					const liveSet = new Set<string>();
					if (allIds.length > 0) {
						const states = await things.archivedOf({ workspaces: allIds }, ctx);
						for (const st of states) {
							if (st.archived === false) liveSet.add(st.workspace);
						}
					}

					const by =
						ctx.principal.kind === "person"
							? { kind: "person" as const, person: ctx.principal.person }
							: ctx.principal;

					for (const bp of FLEET_BLUEPRINT) {
						if (bp.kind === "place") ensurePlaceFolder(bp);
					}

					const { fleet: nextList } = await reconcileFleet({
						blueprint: FLEET_BLUEPRINT,
						stored: existing,
						liveWorkspaceIds: liveSet,
						rootChildren,
						kindNames: {
							session: SessionWorkspace.name,
							place: Project.name,
						},
						createWorkspace: async (bp) => {
							if (bp.kind === "session") {
								const { workspace } = await makeWorkspace(
									things,
									SessionWorkspace,
									{
										workspace: pi,
										name: bp.name,
										input: { nameFromFirstMessage: false },
										by,
									},
									ctx,
								);
								return workspace;
							}
							const folder = ensurePlaceFolder(bp);
							const { workspace } = await makeWorkspace(
								things,
								Project,
								{
									workspace: pi,
									name: bp.name,
									input: { folder, private: bp.isPrivate },
									by,
								},
								ctx,
							);
							return workspace;
						},
					});

					await fleetState.update(() => stripUndefinedDeep(nextList), BACKGROUND_CONTEXT);
					return nextList;
				},
			};
		},
	});
});
