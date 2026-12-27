// A press, as the message it sends to the agent.

import { isObject, type Json, type JsonObject } from "../core/model.ts";

const ACT_MAX = 20_000;

/** The action's name, then each value on a line of its own: people read it in the transcript too. */
export function actText(action: string, payload: JsonObject, said?: string): string {
	const lines = Object.entries(payload).flatMap(([name, value]) => linesOf(name, value));
	const text = [...(said ? [said] : []), `[genui-action] ${action}`, ...lines].join("\n");
	return text.length <= ACT_MAX ? text : `${text.slice(0, ACT_MAX)}\n… (cut: ${text.length} characters)`;
}

function linesOf(name: string, value: Json): string[] {
	if (isObject(value)) return Object.entries(value).flatMap(([inner, each]) => linesOf(`${name}.${inner}`, each));
	return [`${name}: ${shown(value)}`];
}

/** On one line: a plain word as it is, anything else as JSON, so no value passes for a line of its own. */
function shown(value: Json): string {
	return typeof value === "string" && value !== "" && value === value.trim() && !/["\n\r]/.test(value)
		? value
		: JSON.stringify(value);
}
