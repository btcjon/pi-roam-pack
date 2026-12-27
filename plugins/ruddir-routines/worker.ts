import { arr, bool, defineFacet, int, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { RoutineItem, RoutinesId, RoutinesKind } from "./contract.ts";

export default defineFacet((_host, self) => {
	thingTools(self, RoutinesKind, {
		description: "Ruddir Routines: list, create, update, toggle, trigger, or delete scheduled routines. Install starter pack for proactive daily/weekly routines.",
		tools: () => [listTool(), createTool(), updateTool(), toggleTool(), runNowTool(), installStarterPackTool()],
	});
});

function listTool() {
	return defineTool({
		name: "list",
		description: "Lists all configured routines and their schedule/status.",
		parameters: obj({ scheduler: RoutinesId }),
		structuredOutputSchema: obj({ routines: arr(RoutineItem) }),
		replay: "safe",
		execute: async ({ scheduler }, _api, context) =>
			answered({
				routines: await chord(async (ctx) => (await getThingWith(RoutinesKind, scheduler, "read", ctx)).routines.value, context),
			}),
	});
}

function createTool() {
	return defineTool({
		name: "create",
		description: "Creates a new scheduled routine.",
		parameters: obj({
			scheduler: RoutinesId,
			name: str({ min: 1, max: 140 }),
			intervalMinutes: int({ min: 1, max: 10080 }),
			prompt: str({ min: 1, max: 2000 }),
			targetSessionId: opt(str({ max: 120 })),
			enabled: opt(bool()),
		}),
		structuredOutputSchema: obj({ routine: RoutineItem }),
		execute: async ({ scheduler, ...input }, _api, context) =>
			answered({
				routine: await chord(
					async (ctx) => (await getThingWith(RoutinesKind, scheduler, "write", ctx)).createRoutine(input, ctx),
					context,
				),
			}),
	});
}

function updateTool() {
	return defineTool({
		name: "update",
		description:
			"Changes the name, daily time (HH:MM, server time, which is UTC on primary-host) or prompt of a routine. Never turns it on or off; what you leave out stays.",
		parameters: obj({
			scheduler: RoutinesId,
			id: str({ min: 1, max: 80 }),
			name: opt(str({ min: 1, max: 140 })),
			dailyTime: opt(str({ max: 10 })),
			prompt: opt(str({ min: 1, max: 2000 })),
		}),
		structuredOutputSchema: obj({ routine: RoutineItem }),
		execute: async ({ scheduler, ...input }, _api, context) =>
			answered({
				routine: await chord(
					async (ctx) => (await getThingWith(RoutinesKind, scheduler, "write", ctx)).updateRoutine(input, ctx),
					context,
				),
			}),
	});
}

function toggleTool() {
	return defineTool({
		name: "toggle",
		description: "Enables or pauses a routine.",
		parameters: obj({ scheduler: RoutinesId, id: str({ min: 1, max: 80 }), enabled: bool() }),
		structuredOutputSchema: obj({ routine: RoutineItem }),
		execute: async ({ scheduler, id, enabled }, _api, context) =>
			answered({
				routine: await chord(
					async (ctx) => (await getThingWith(RoutinesKind, scheduler, "write", ctx)).toggleRoutine({ id, enabled }, ctx),
					context,
				),
			}),
	});
}

const STARTER_ROUTINES = [
	{
		name: "Ambient Daily Pulse",
		intervalMinutes: 1440,
		dailyTime: "08:30",
		prompt:
			"Morning Pulse: Check primary-host host health (ruddir__cockpit__hub__status), review active Work items (ruddir__work__board__list), check Burn Guard pacing, and report any overnight issues. Render a concise Morning Brief widget if there's anything notable.",
	},
	{
		name: "Commitment Tracker",
		intervalMinutes: 1440,
		dailyTime: "16:30",
		prompt:
			"Afternoon commitment check: Review all active Work items in building/review/real_try stages. Flag any that have been stuck for >24h. Check if any verdicts or proofs are pending. Summarize blockers and suggest next actions.",
	},
	{
		name: "Weekly Focus Review",
		intervalMinutes: 10080,
		dailyTime: "15:00",
		prompt:
			"Friday weekly review: Summarize this week's completed work (items moved to live), outstanding wishes, any blocked items, Burn Guard usage trends, and Bolder Ideas collected. Suggest top 3 priorities for next week. Render a Weekly Review widget.",
	},
];

function installStarterPackTool() {
	return defineTool({
		name: "install-starter-pack",
		description:
			"Installs 3 proactive template routines: Ambient Daily Pulse (08:30 weekdays), Commitment Tracker (16:30 daily), Weekly Focus Review (Fri 15:00). Skips any that already exist by name.",
		parameters: obj({
			scheduler: RoutinesId,
			targetSessionId: opt(str({ max: 120 })),
		}),
		structuredOutputSchema: obj({ created: arr(RoutineItem), skipped: arr(str()) }),
		execute: async ({ scheduler, targetSessionId }, _api, context) => {
			const result = await chord(async (ctx) => {
				const sched = await getThingWith(RoutinesKind, scheduler, "write", ctx);
				const existing = sched.routines.value;
				const existingNames = new Set(existing.map((r) => r.name.toLowerCase()));
				const created: any[] = [];
				const skipped: string[] = [];
				for (const tmpl of STARTER_ROUTINES) {
					if (existingNames.has(tmpl.name.toLowerCase())) {
						skipped.push(tmpl.name);
						continue;
					}
					const routine = await sched.createRoutine(
						{
							name: tmpl.name,
							intervalMinutes: tmpl.intervalMinutes,
							dailyTime: tmpl.dailyTime,
							prompt: tmpl.prompt,
							...(targetSessionId ? { targetSessionId } : {}),
							enabled: true,
						},
						ctx,
					);
					created.push(routine);
				}
				return { created, skipped };
			}, context);
			return answered(result);
		},
	});
}

function runNowTool() {
	return defineTool({
		name: "run-now",
		description: "Triggers a routine immediately.",
		parameters: obj({ scheduler: RoutinesId, id: str({ min: 1, max: 80 }) }),
		structuredOutputSchema: obj({ routine: RoutineItem }),
		execute: async ({ scheduler, id }, _api, context) =>
			answered({
				routine: await chord(
					async (ctx) => (await getThingWith(RoutinesKind, scheduler, "write", ctx)).runNow({ id }, ctx),
					context,
				),
			}),
	});
}
