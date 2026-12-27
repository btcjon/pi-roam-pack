import {
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	num,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { cockpitPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const CockpitView = cockpitPlugin.view("hub");

export const BurnGuardMode = oneOf("normal", "conserve", "paused");

export const BurnGuardState = obj({
	mode: BurnGuardMode,
	claudeReservePct: int({ min: 0, max: 50 }),
	codexReservePct: int({ min: 0, max: 50 }),
	geminiReservePct: int({ min: 0, max: 50 }),
	note: str({ max: 240 }),
	updatedAt: str(),
});

export type BurnGuardValue = Static<typeof BurnGuardState>;

export const HostStats = obj({
	hostname: str(),
	platform: str(),
	uptimeSec: int({ min: 0 }),
	uptimeLabel: str(),
	load1: num(),
	freeMemGb: num(),
	totalMemGb: num(),
	memUsedPct: int({ min: 0, max: 100 }),
	diskFreeGb: num(),
	diskTotalGb: num(),
	diskUsedPct: int({ min: 0, max: 100 }),
	capturedAt: str(),
});

export type HostStatsValue = Static<typeof HostStats>;

export const FleetMember = obj({
	key: str({ min: 1, max: 60 }),
	name: str({ min: 1, max: 120 }),
	kind: oneOf("session", "place"),
	isPrivate: bool(),
	workspaceId: str({ min: 1, max: 120 }),
	createdAt: str(),
});

export type FleetMemberValue = Static<typeof FleetMember>;

export const BurnEntry = obj({
	id: str({ min: 1, max: 80 }),
	provider: str({ min: 1, max: 60 }),
	model: str({ min: 1, max: 120 }),
	sessionName: str({ max: 120 }),
	inputTokens: int({ min: 0 }),
	outputTokens: int({ min: 0 }),
	cacheReadTokens: int({ min: 0 }),
	cacheWriteTokens: int({ min: 0 }),
	cost: num(),
	modelCalls: int({ min: 0 }),
	at: str(),
});

export type BurnEntryValue = Static<typeof BurnEntry>;

export const BurnSummary = obj({
	provider: str(),
	totalCost: num(),
	totalInput: int({ min: 0 }),
	totalOutput: int({ min: 0 }),
	totalCacheRead: int({ min: 0 }),
	totalCalls: int({ min: 0 }),
	entryCount: int({ min: 0 }),
});

export type BurnSummaryValue = Static<typeof BurnSummary>;

export const CockpitKind = cockpitPlugin.thing("hub", {
	version: 1,
	make: { atLeast: editor },
	state: {
		burnGuard: BurnGuardState,
		fleet: arr(FleetMember),
	},
	methods: {
		setBurnGuard: method(
			obj({
				mode: opt(BurnGuardMode),
				claudeReservePct: opt(int({ min: 0, max: 50 })),
				codexReservePct: opt(int({ min: 0, max: 50 })),
				geminiReservePct: opt(int({ min: 0, max: 50 })),
				note: opt(str({ max: 240 })),
			}),
			BurnGuardState,
		),
		hostStats: method(obj({}), HostStats),
		bootstrapFleet: method(obj({}), arr(FleetMember)),
		reportBurn: method(
			obj({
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
			BurnEntry,
		),
		burnSnapshot: method(obj({}), arr(BurnSummary)),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["burnGuard", "fleet", "hostStats", "burnSnapshot"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setBurnGuard", "bootstrapFleet", "reportBurn"],
			atLeast: participant,
		},
	},
	seed: { name: "Cockpit", input: {} },
});

export type CockpitId = IdOf<typeof CockpitKind>;
export const CockpitId = str<CockpitId>();
