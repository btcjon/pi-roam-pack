import { arr, BACKGROUND_CONTEXT, defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { WorldEntry, type WorldEntryValue, WorldKind } from "./contract.ts";
import { worldPlugin } from "./plugin.ts";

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

const SEED_ENTRIES: WorldEntryValue[] = [
	{
		id: "WM-001",
		category: "system",
		title: "primary-host — Primary 24/7 Host",
		summary:
			"72-thread, 121 GiB RAM Ubuntu host running both Ruddir 2.0 (ruddir2-lab.service) and Pi Roam Main (pi-roam-big.service on port 8799, reachable via Tailscale HTTPS and Radius).",
		tags: ["primary-host", "infra", "24x7"],
		source: "seed",
		createdAt: "2026-12-23T00:00:00.000Z",
		updatedAt: "2026-12-23T00:00:00.000Z",
	},
	{
		id: "WM-002",
		category: "decision",
		title: "Rule 2 Approval Boundary (Owner Decides)",
		summary:
			"Bots may build, test, merge reviewed work, and run routine local checks without asking. Always raise a Rule 2 Inbox card before spending money, sending/posting externally, publishing, deleting data, changing sign-ins/keys/access, taste decisions, or forced restarts.",
		tags: ["rule-2", "governance", "inbox"],
		source: "global-memory",
		createdAt: "2026-12-22T23:24:00.000Z",
		updatedAt: "2026-12-22T23:24:00.000Z",
	},
	{
		id: "WM-003",
		category: "preference",
		title: "Burn Guard & Subscription Reserve Targets",
		summary:
			"Keep 15% reserve on Claude Max (for Mia COS & Planner), run OpenAI Codex and Gemini down to 5% reserve. Never add paid overage without asking.",
		tags: ["burn-guard", "models", "routing"],
		source: "global-memory",
		createdAt: "2026-12-22T20:00:00.000Z",
		updatedAt: "2026-12-22T20:00:00.000Z",
	},
	{
		id: "WM-004",
		category: "project",
		title: "Ruddir on Pi Roam (Native Plugin Stack)",
		summary:
			"5 native plugins (ruddir.cockpit, ruddir.work, ruddir.routines, ruddir.approvals, ruddir.world) synced between Mac and primary-host via sync-pi-roam-big, reusing Pi Roam's native Inbox, Agent-to-Agent, Subagents, Code Mode, and MCP.",
		tags: ["ruddir", "pi-roam", "plugins"],
		source: "seed",
		createdAt: "2026-12-23T20:00:00.000Z",
		updatedAt: "2026-12-23T20:00:00.000Z",
	},
	{
		id: "WM-005",
		category: "decision",
		title: "Parked Systems (NOT-NOW.md)",
		summary:
			"Do not start, repair, or suggest unless Owner asks by name: Pi Durable (standalone), OpenRig (orchd2), writing to Dropbox, OpenCode Go, Windmill, Auto-Ship / old GitHub merge queue.",
		tags: ["parked", "not-now"],
		source: "global-memory",
		createdAt: "2026-12-23T15:12:00.000Z",
		updatedAt: "2026-12-23T15:12:00.000Z",
	},
];

const Entries = worldPlugin.thingValue(WorldKind, "entries", {
	version: 2,
	schema: arr(WorldEntry),
	empty: SEED_ENTRIES,
	migrate: (old) =>
		(old as WorldEntryValue[]).map((e) => ({
			...e,
			bucket: e.bucket ?? "durable",
			triageReason: e.triageReason ?? undefined,
		})),
});

function makeId(existing: readonly WorldEntryValue[]): string {
	let n = existing.length + 1;
	while (existing.some((e) => e.id === `WM-${String(n).padStart(3, "0")}`)) n += 1;
	return `WM-${String(n).padStart(3, "0")}`;
}

export default defineFacet((host) => {
	thingServer(host, WorldKind, {
		values: [Entries],
		implement: ({ thing, self }) => {
			const entries = Entries.at(self, thing);
			return {
				entries: () => entries.value,
				addEntry: async (input) => {
					const now = new Date().toISOString();
					let created!: WorldEntryValue;
					await entries.update((prev) => {
						created = {
							id: makeId(prev),
							category: input.category,
							bucket: input.bucket ?? "durable",
							...(input.triageReason?.trim() ? { triageReason: input.triageReason.trim() } : {}),
							title: input.title.trim(),
							summary: input.summary.trim(),
							tags: (input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean),
							source: (input.source ?? "manual").trim() || "manual",
							createdAt: now,
							updatedAt: now,
						};
						return stripUndefinedDeep([created, ...prev]);
					}, BACKGROUND_CONTEXT);
					return created;
				},
				triageEntry: async ({ id, bucket, reason }) => {
					const now = new Date().toISOString();
					let updated: WorldEntryValue | undefined;
					await entries.update(
						(prev) =>
							stripUndefinedDeep(
								prev.map((e) => {
									if (e.id !== id) return e;
									updated = {
										...e,
										bucket,
										...(reason?.trim() ? { triageReason: reason.trim() } : {}),
										updatedAt: now,
									};
									return updated;
								}),
							),
						BACKGROUND_CONTEXT,
					);
					if (!updated) throw new Error(`World entry not found: ${id}`);
					return updated;
				},
				deleteEntry: async ({ id }) => {
					await entries.update((prev) => stripUndefinedDeep(prev.filter((e) => e.id !== id)), BACKGROUND_CONTEXT);
					return null;
				},
			};
		},
	});
});
