import { arr, defineFacet, int, num, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { BurnEntry, BurnGuardMode, BurnGuardState, BurnSummary, CockpitId, CockpitKind, HostStats } from "./contract.ts";

export default defineFacet((_host, self) => {
	thingTools(self, CockpitKind, {
		description: "Ruddir Cockpit: read Burn Guard pacing, live host telemetry (CPU/RAM/disk/uptime), token burn tracking, and fleet status.",
		tools: () => [statusTool(), setBurnGuardTool(), reportBurnTool(), burnSnapshotTool()],
	});
});

function statusTool() {
	return defineTool({
		name: "status",
		description: "Returns a fast read-only snapshot of Burn Guard mode, provider reserve targets, host telemetry, and live fleet count.",
		parameters: obj({ cockpit: CockpitId }),
		structuredOutputSchema: obj({
			burnGuard: BurnGuardState,
			host: HostStats,
			fleetCount: int({ min: 0 }),
		}),
		replay: "safe",
		execute: async ({ cockpit }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const hub = await getThingWith(CockpitKind, cockpit, "read", ctx);
					const host = await hub.hostStats({}, ctx);
					const fleet = Array.isArray(hub.fleet.value) ? hub.fleet.value : [];
					return {
						burnGuard: hub.burnGuard.value,
						host,
						fleetCount: fleet.length,
					};
				}, context),
			),
	});
}

function reportBurnTool() {
	return defineTool({
		name: "report-burn",
		description: "Reports token usage and cost for a session's model calls. Agents should call this after significant work to keep the burn log current.",
		parameters: obj({
			cockpit: CockpitId,
			provider: str({ min: 1, max: 60 }),
			model: str({ min: 1, max: 120 }),
			sessionName: opt(str({ max: 120 })),
			inputTokens: int({ min: 0 }),
			outputTokens: int({ min: 0 }),
			cacheReadTokens: opt(int({ min: 0 })),
			cacheWriteTokens: opt(int({ min: 0 })),
			cost: num(),
			modelCalls: int({ min: 0 }),
		}),
		structuredOutputSchema: obj({ entry: BurnEntry }),
		execute: async ({ cockpit, ...input }, _api, context) =>
			answered({
				entry: await chord(
					async (ctx) => (await getThingWith(CockpitKind, cockpit, "edit", ctx)).reportBurn(input, ctx),
					context,
				),
			}),
	});
}

function burnSnapshotTool() {
	return defineTool({
		name: "burn-snapshot",
		description: "Returns per-provider aggregated token burn and cost summary from the burn log.",
		parameters: obj({ cockpit: CockpitId }),
		structuredOutputSchema: obj({ summary: arr(BurnSummary) }),
		replay: "safe",
		execute: async ({ cockpit }, _api, context) =>
			answered({
				summary: await chord(
					async (ctx) => (await getThingWith(CockpitKind, cockpit, "read", ctx)).burnSnapshot({}, ctx),
					context,
				),
			}),
	});
}

function setBurnGuardTool() {
	return defineTool({
		name: "set-burn-guard",
		description: "Updates Burn Guard mode (`normal` | `conserve` | `paused`) or provider reserve percentages.",
		parameters: obj({
			cockpit: CockpitId,
			mode: opt(BurnGuardMode),
			claudeReservePct: opt(int({ min: 0, max: 50 })),
			codexReservePct: opt(int({ min: 0, max: 50 })),
			geminiReservePct: opt(int({ min: 0, max: 50 })),
			note: opt(str({ max: 240 })),
		}),
		structuredOutputSchema: obj({ burnGuard: BurnGuardState }),
		execute: async ({ cockpit, ...input }, _api, context) =>
			answered({
				burnGuard: await chord(
					async (ctx) => (await getThingWith(CockpitKind, cockpit, "edit", ctx)).setBurnGuard(input, ctx),
					context,
				),
			}),
	});
}
