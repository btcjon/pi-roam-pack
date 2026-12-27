// JSON pointers into a data model, and the patches `update_ui` makes with them. Nothing here changes its input.

import { isObject, type Json, type JsonObject } from "./model.ts";

export type Patch =
	| { readonly op: "set" | "append"; readonly path: string; readonly value: Json }
	| { readonly op: "remove"; readonly path: string };

/** Names that would reach an object's prototype instead of a value of its own. */
const UNSAFE = new Set(["__proto__", "prototype", "constructor"]);

export class PatchError extends Error {}

/** `path`'s parts; one that doesn't start with `/` is read from `scope`, `.` being the scope itself. */
export function partsOf(path: string, scope = ""): string[] {
	const whole = path.startsWith("/") ? path : path === "." || path === "" ? scope : `${scope}/${path}`;
	const parts = whole
		.split("/")
		.slice(1)
		.map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));
	const kept = parts.length === 1 && parts[0] === "" ? [] : parts;
	const unsafe = kept.find((part) => UNSAFE.has(part));
	if (unsafe !== undefined) throw new PatchError(`${path}: "${unsafe}" is not allowed in a path`);
	return kept;
}

export const pointerOf = (parts: readonly string[]): string =>
	parts.map((part) => `/${part.replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");

/** The value at `path`; `undefined`: nothing there. */
export function valueAt(data: Json, path: string, scope = ""): Json | undefined {
	let at: Json | undefined = data;
	for (const part of partsOf(path, scope)) {
		if (Array.isArray(at)) at = /^\d+$/.test(part) ? at[Number(part)] : undefined;
		else if (isObject(at)) at = Object.hasOwn(at, part) ? at[part] : undefined;
		else return undefined;
	}
	return at;
}

/** `data` after all of `patches`, in order. The first that can't be made throws, and then none is. */
export function patched(data: JsonObject, patches: readonly Patch[]): JsonObject {
	let now: Json = data;
	for (const [index, patch] of patches.entries()) {
		try {
			now = change(now, partsOf(absolute(patch.path)), patch);
		} catch (error) {
			if (error instanceof PatchError)
				throw new PatchError(`patch ${index + 1} (${patch.op} ${patch.path}): ${error.message}`);
			throw error;
		}
	}
	if (!isObject(now)) throw new PatchError("the data model must stay an object");
	return now;
}

function absolute(path: string): string {
	// Agents also write the binding's own spelling, `@/rows` or `@path:/rows`.
	const bare = path.replace(/^@(path:)?/, "");
	if (bare !== "" && !bare.startsWith("/")) throw new PatchError('a path starts with "/", such as /rows/0/state');
	return bare;
}

function change(at: Json | undefined, parts: readonly string[], patch: Patch): Json {
	const [part, ...rest] = parts;
	if (part === undefined) {
		if (patch.op === "set") return patch.value;
		if (patch.op === "remove") throw new PatchError("the whole data model can't be removed; set it to {}");
		if (at === undefined) return [patch.value];
		if (typeof at === "string" && typeof patch.value === "string") return at + patch.value;
		if (!Array.isArray(at)) throw new PatchError("append needs a list (or text to text)");
		return [...at, patch.value];
	}
	if (Array.isArray(at)) {
		const index = part === "-" ? at.length : /^\d+$/.test(part) ? Number(part) : Number.NaN;
		if (Number.isNaN(index)) throw new PatchError(`"${part}" is no position in a list`);
		const last = rest.length === 0;
		if (index > at.length || (index === at.length && !(last && patch.op === "set")))
			throw new PatchError(`the list has ${at.length} items, so there is no item ${part}`);
		if (last && patch.op === "remove") return at.toSpliced(index, 1);
		return at.toSpliced(index, 1, change(at[index], rest, patch));
	}
	if (at !== undefined && !isObject(at))
		throw new PatchError(`nothing can be inside "${part}"'s parent: it is no object or list`);
	const object = at ?? {};
	const has = Object.hasOwn(object, part);
	if (patch.op === "remove" && !has) throw new PatchError("nothing is there to remove");
	if (patch.op === "remove" && rest.length === 0) {
		const { [part]: _gone, ...kept } = object;
		return kept;
	}
	return { ...object, [part]: change(has ? object[part] : undefined, rest, patch) };
}
