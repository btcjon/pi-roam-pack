// What a reader did in a UI (fields, choices, what was sent), over the data the agent wrote. A value the agent changed
// since wins over the reader's. Kept on this device, so a reload loses nothing.

import type { Json, JsonObject } from "../core/model.ts";
import { type Patch, PatchError, patched, valueAt } from "../core/pointer.ts";

/** A value the reader set, and what was there then, or since came from the reader's own sharing: the agent's is neither. */
export type Edits = Readonly<Record<string, { readonly value: Json; readonly was: readonly string[] }>>;
const WAS_KEPT = 8;

const wasOf = (data: JsonObject, path: string): string => JSON.stringify(valueAt(data, path) ?? null);

export function edited(edits: Edits, data: JsonObject, changes: Readonly<Record<string, Json>>): Edits {
	const next = { ...edits };
	for (const [path, value] of Object.entries(changes)) {
		const now = wasOf(data, path);
		const before = edits[path]?.was;
		next[path] = { value, was: before?.includes(now) ? before : [now] };
	}
	return next;
}

/** `edits` once `patches` are on their way to the server: their values are the reader's when they come back. */
export function sharedAs(edits: Edits, patches: readonly Patch[]): Edits {
	const next = { ...edits };
	for (const patch of patches) {
		const edit = next[patch.path];
		if (edit === undefined || patch.op === "remove") continue;
		const sent = JSON.stringify(patch.value);
		if (!edit.was.includes(sent)) next[patch.path] = { ...edit, was: [...edit.was, sent].slice(-WAS_KEPT) };
	}
	return next;
}

/** The edits the agent hasn't written over, as patches. */
export function patchesOf(edits: Edits, data: JsonObject): Patch[] {
	return Object.entries(edits).flatMap(([path, { value, was }]) =>
		was.includes(wasOf(data, path)) ? [{ op: "set" as const, path, value }] : [],
	);
}

export function withEdits(data: JsonObject, edits: Edits): JsonObject {
	let now = data;
	for (const patch of patchesOf(edits, data)) {
		try {
			now = patched(now, [patch]);
		} catch (error) {
			// The agent took away what it was in.
			if (!(error instanceof PatchError)) throw error;
		}
	}
	return now;
}

const PREFIX = "ruddir.genui:";
const KEPT = 200;

export function loadEdits(key: string | undefined): Edits {
	if (key === undefined) return {};
	try {
		const kept = JSON.parse(localStorage.getItem(PREFIX + key) ?? "null") as { edits?: Edits } | null;
		return kept?.edits ?? {};
	} catch {
		return {};
	}
}

export function saveEdits(key: string | undefined, edits: Edits): void {
	if (key === undefined) return;
	try {
		localStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), edits }));
		const all = Object.keys(localStorage).filter((name) => name.startsWith(PREFIX));
		if (all.length <= KEPT) return;
		const at = (name: string) => (JSON.parse(localStorage.getItem(name) ?? "{}") as { at?: number }).at ?? 0;
		for (const old of all.sort((a, b) => at(a) - at(b)).slice(0, all.length - KEPT)) localStorage.removeItem(old);
	} catch {
		// A full or closed storage: the edits live as long as the page.
	}
}
