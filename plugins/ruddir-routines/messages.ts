import { routinesPlugin } from "./plugin.ts";

export const messages = routinesPlugin.messages({
	en: {
		kindTitle: "Routines",
		viewTitle: "Routines",
		railLabel: "Routines",
		tickRead: "Read routines",
		tickWrite: "Manage routines",
		newRoutine: "New routine",
		emptyRoutines: "No routines configured yet. Click New routine or ask an agent to schedule one.",
	},
});
