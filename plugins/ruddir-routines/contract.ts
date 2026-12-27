import {
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { routinesPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const RoutinesView = routinesPlugin.view("list");

export const RoutineStatus = oneOf("idle", "ok", "error");

export const RoutineItem = obj({
	id: str({ min: 1, max: 80 }),
	name: str({ min: 1, max: 140 }),
	intervalMinutes: int({ min: 1, max: 10080 }),
	dailyTime: opt(str({ max: 10 })),
	prompt: str({ min: 1, max: 2000 }),
	targetSessionId: opt(str({ max: 120 })),
	enabled: bool(),
	runCount: int({ min: 0 }),
	lastStatus: RoutineStatus,
	lastRunAt: opt(str()),
	lastNote: opt(str({ max: 400 })),
	createdAt: str(),
	updatedAt: str(),
});

export type RoutineItemValue = Static<typeof RoutineItem>;

export const RoutineRunRecord = obj({
	id: str({ min: 1, max: 80 }),
	routineId: str({ min: 1, max: 80 }),
	routineName: str({ min: 1, max: 140 }),
	trigger: oneOf("schedule", "manual", "webhook"),
	status: oneOf("ok", "error"),
	note: str({ max: 400 }),
	at: str(),
});

export type RoutineRunRecordValue = Static<typeof RoutineRunRecord>;

export const RoutinesKind = routinesPlugin.thing("scheduler", {
	version: 1,
	make: { atLeast: editor },
	state: {
		routines: arr(RoutineItem),
		runs: arr(RoutineRunRecord),
	},
	methods: {
		createRoutine: method(
			obj({
				name: str({ min: 1, max: 140 }),
				intervalMinutes: int({ min: 1, max: 10080 }),
				dailyTime: opt(str({ max: 10 })),
				prompt: str({ min: 1, max: 2000 }),
				targetSessionId: opt(str({ max: 120 })),
				enabled: opt(bool()),
			}),
			RoutineItem,
		),
		updateRoutine: method(
			obj({
				id: str({ min: 1, max: 80 }),
				name: opt(str({ min: 1, max: 140 })),
				dailyTime: opt(str({ max: 10 })),
				prompt: opt(str({ min: 1, max: 2000 })),
			}),
			RoutineItem,
		),
		toggleRoutine: method(obj({ id: str({ min: 1, max: 80 }), enabled: bool() }), RoutineItem),
		runNow: method(obj({ id: str({ min: 1, max: 80 }) }), RoutineItem),
		deleteRoutine: method(obj({ id: str({ min: 1, max: 80 }) }), nul()),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["routines", "runs"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "createRoutine", "updateRoutine", "toggleRoutine", "runNow", "deleteRoutine"],
			atLeast: participant,
		},
	},
	seed: { name: "Routines", input: {} },
});

export type RoutinesId = IdOf<typeof RoutinesKind>;
export const RoutinesId = str<RoutinesId>();
