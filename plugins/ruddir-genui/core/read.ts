// Reads what an agent wrote, in any of the three formats, to one checked surface. `render_ui` and the page's fences
// both read with it, so what the tool accepts is what draws.

import { COMMON, type Prop, specOf } from "./catalog.ts";
import { fromDsh, isDsh } from "./dsh.ts";
import {
	boundPath,
	type Component,
	calledOf,
	type Format,
	isObject,
	type Json,
	type JsonObject,
	type Surface,
} from "./model.ts";
import { parseOpenUi } from "./openui.ts";
import { PatchError, partsOf, patched } from "./pointer.ts";
import { FUNCTIONS } from "./values.ts";

export const TEXT_MAX = 200_000;
const COMPONENTS_MAX = 1500;
const DEPTH_MAX = 40;
const DRAWN_MAX = 5000;
const ERRORS_MAX = 12;

export type Read = {
	readonly format: Format;
	/** What can be drawn; there may be errors all the same. */
	readonly surface: Surface | undefined;
	readonly errors: readonly string[];
};

/** Names of a rendered UI in a fence: `{"surface": "ui_…"}`. */
export function surfaceRef(raw: string): string | undefined {
	if (raw.length > 200) return undefined;
	const id = /^\s*\{\s*"surface"\s*:\s*"(ui_[A-Za-z0-9_-]{4,80})"\s*\}\s*$/.exec(raw);
	return id?.[1];
}

/**
 * The format `raw` is written in, told by its own words: a page's code block doesn't say its language, and the three
 * can't be mistaken for each other. `undefined`: none, or too little of it yet.
 */
export function formatOf(raw: string): Format | undefined {
	const start = raw.trimStart();
	if (/^[[{]/.test(start)) {
		if (surfaceRef(raw) !== undefined) return "a2ui";
		if (/"(createSurface|updateComponents)"\s*:/.test(start)) return "a2ui";
		if (/"component"\s*:\s*"[A-Z]/.test(start) && /"components"\s*:\s*\[/.test(start)) return "a2ui";
		if (/"items"\s*:\s*\[/.test(start) && /"type"\s*:\s*"[a-z]/.test(start)) return "dsh-ui";
		return undefined;
	}
	const root = /^\s*root\s*=\s*([A-Z]\w*)\s*\(/m.exec(raw);
	const first = /^(?:\s|\/\/[^\n]*\n|#[^\n]*\n)*(?:root|\$\w+|[A-Za-z_]\w*)\s*=/.test(raw);
	return root !== null && first && (specOf(root[1]!) !== undefined || /^(Stack|Col)$/.test(root[1]!))
		? "openui"
		: undefined;
}

/** Reads `written`: a text in any format, or A2UI's or dsh-ui's JSON itself. */
export function readUi(written: unknown): Read {
	if (typeof written === "string") {
		const raw = unfenced(written);
		if (raw.length > TEXT_MAX)
			return { format: "a2ui", surface: undefined, errors: [`too long: at most ${TEXT_MAX} characters`] };
		if (!/^\s*[[{]/.test(raw)) {
			const { surface, errors } = parseOpenUi(raw);
			return checked("openui", surface, errors);
		}
		let json: unknown;
		try {
			json = parsed(raw);
		} catch (error) {
			// `{…}{…}` line by line is how A2UI streams its messages.
			const lines = linesOf(raw);
			if (lines === undefined)
				return { format: "a2ui", surface: undefined, errors: [`no valid JSON: ${(error as Error).message}`] };
			json = lines;
		}
		return readUi(json);
	}
	if (JSON.stringify(written)?.length > TEXT_MAX)
		return { format: "a2ui", surface: undefined, errors: [`too long: at most ${TEXT_MAX} characters`] };
	if (isDsh(written)) return checked("dsh-ui", fromDsh(written), []);
	const { surface, errors } = fromMessages(written);
	return checked("a2ui", surface, errors);
}

/** Checks a surface that was read before (`Surface`, as `render_ui` sends it to the server). */
export function readSurface(written: unknown): Read {
	const known = isObject(written) && Array.isArray(written.components) && isObject(written.data);
	if (!known) return { format: "a2ui", surface: undefined, errors: ["no surface"] };
	const { components, data, sendData, title } = written;
	const read = fromMessages({
		components: components!,
		dataModel: data!,
		...(sendData === true ? { sendDataModel: true } : {}),
		...(title === undefined ? {} : { title }),
	});
	return checked("a2ui", read.surface, read.errors);
}

function unfenced(raw: string): string {
	return /^\s*```[\w-]*\s*\n([\s\S]*?)\n?```\s*$/.exec(raw)?.[1] ?? raw;
}

/** JSON, also with the two slips models make in it: a line break inside a text, and a comma before a closing bracket. */
function parsed(raw: string): unknown {
	try {
		return JSON.parse(raw);
	} catch (error) {
		const mended = raw.replace(/"(?:[^"\\]|\\[\s\S])*"|,(?=\s*[\]}])/g, (part) =>
			part === "," ? "" : part.replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\t", "\\t"),
		);
		try {
			return JSON.parse(mended);
		} catch {
			throw error;
		}
	}
}

function linesOf(raw: string): unknown[] | undefined {
	try {
		return raw
			.split("\n")
			.filter((line) => line.trim() !== "")
			.map((line) => JSON.parse(line) as unknown);
	} catch {
		return undefined;
	}
}

/** A2UI: one message, a list of them, or the inside of `createSurface` alone. */
function fromMessages(written: unknown): { surface: Surface | undefined; errors: string[] } {
	const errors: string[] = [];
	const messages = Array.isArray(written)
		? written
		: isObject(written) && Array.isArray(written.messages)
			? written.messages
			: [written];
	const components = new Map<string, Component>();
	let data: JsonObject = {};
	let sendData = false;
	let title: string | undefined;
	let surfaceId: string | undefined;
	for (const [index, message] of messages.entries()) {
		if (!isObject(message)) {
			errors.push(`message ${index + 1} is no object`);
			continue;
		}
		const whole = "components" in message && !("version" in message);
		if (!whole && message.version !== "1.0" && message.version !== "v1.0")
			errors.push(`message ${index + 1}: "version" must be "1.0"`);
		const body = whole ? message : (message.createSurface ?? message.updateComponents ?? message.updateDataModel);
		if (!isObject(body)) {
			errors.push(`message ${index + 1}: needs createSurface, updateComponents or updateDataModel`);
			continue;
		}
		if (typeof body.surfaceId === "string") {
			surfaceId ??= body.surfaceId;
			if (surfaceId !== body.surfaceId) {
				errors.push(
					`message ${index + 1}: one call renders one surface, and this is "${body.surfaceId}", not "${surfaceId}"`,
				);
				continue;
			}
		}
		if (message.updateDataModel !== undefined) {
			const path = typeof body.path === "string" ? body.path : "/";
			try {
				if (path === "/" || path === "") data = isObject(body.value) ? body.value : {};
				else if (body.value === null || body.value === undefined) data = patched(data, [{ op: "remove", path }]);
				else data = patched(data, [{ op: "set", path, value: body.value }]);
			} catch (error) {
				if (!(error instanceof PatchError)) throw error;
				errors.push(`message ${index + 1}: ${error.message}`);
			}
			continue;
		}
		if (body.sendDataModel === true) sendData = true;
		if (typeof body.title === "string") title = body.title;
		if (isObject(body.dataModel)) data = body.dataModel;
		if (body.components !== undefined && !Array.isArray(body.components))
			errors.push(`message ${index + 1}: components must be a list`);
		for (const [at, component] of (Array.isArray(body.components) ? body.components : []).entries()) {
			if (typeof component === "string") {
				errors.push(`message ${index + 1}: components are objects; send OpenUI Lang as plain text instead`);
				break;
			}
			if (!isObject(component) || typeof component.id !== "string" || typeof component.component !== "string") {
				errors.push(`components[${at}] needs an "id" and a "component"`);
				continue;
			}
			components.set(component.id, component as Component);
		}
	}
	const surface =
		components.size === 0
			? undefined
			: {
					components: [...components.values()],
					data,
					...(sendData ? { sendData } : {}),
					...(title === undefined ? {} : { title }),
				};
	return {
		surface: surface as Surface | undefined,
		errors: surface === undefined && errors.length === 0 ? ["no components"] : errors,
	};
}

/** `surface` when it can be drawn, with what is wrong in it. */
function checked(format: Format, surface: Surface | undefined, before: readonly string[]): Read {
	if (surface === undefined) return { format, surface, errors: before.slice(0, ERRORS_MAX) };
	const errors = [...before];
	const byId = new Map(surface.components.map((component) => [component.id, component]));
	if (surface.components.length > COMPONENTS_MAX)
		errors.push(`${surface.components.length} components: at most ${COMPONENTS_MAX}`);
	const fatal = !byId.has("root") || surface.components.length > COMPONENTS_MAX;
	if (!byId.has("root")) errors.push('one component must have the id "root"');
	for (const component of surface.components) errors.push(...componentErrors(component, byId));
	const loop = fatal ? undefined : tooDeep(byId);
	if (loop !== undefined) errors.push(loop);
	const shown =
		errors.length > ERRORS_MAX
			? [...errors.slice(0, ERRORS_MAX), `… and ${errors.length - ERRORS_MAX} more`]
			: errors;
	return { format, surface: fatal || loop !== undefined ? undefined : surface, errors: shown };
}

function componentErrors(component: Component, byId: ReadonlyMap<string, Component>): string[] {
	const at = `${component.component} "${component.id}"`;
	const spec = specOf(component.component);
	if (spec === undefined) return [`${at}: there is no component ${component.component}`];
	const errors: string[] = [];
	const known = new Map(spec.props.map((prop) => [prop.name, prop]));
	for (const prop of spec.props)
		if (prop.required && component[prop.name] === undefined) errors.push(`${at}: ${prop.name} is missing`);
	for (const [name, value] of Object.entries(component)) {
		const prop = known.get(name);
		if (prop === undefined) {
			if (!COMMON.has(name) && !EXTRA.has(name))
				errors.push(`${at}: no prop ${name}; it takes ${[...known.keys()].join(", ")}`);
			continue;
		}
		const problem = propError(prop, value);
		if (problem !== undefined) errors.push(`${at}: ${name} ${problem}`);
	}
	for (const id of childrenOf(component)) if (!byId.has(id)) errors.push(`${at}: there is no component "${id}"`);
	errors.push(...dynamicErrors(component).map((problem) => `${at}: ${problem}`));
	return errors;
}

/** Props only the dsh-ui reading writes. */
const EXTRA = new Set(["option", "action"]);

function propError(prop: Prop, value: Json): string | undefined {
	if (boundPath(value) !== undefined || calledOf(value) !== undefined) return undefined;
	const fits: Readonly<Record<Prop["type"], boolean>> = {
		text: typeof value !== "object",
		number:
			typeof value === "number" ||
			(typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))),
		flag: typeof value === "boolean",
		list: Array.isArray(value),
		child: typeof value === "string",
		children: Array.isArray(value)
			? value.every((id) => typeof id === "string")
			: isObject(value) && typeof value.componentId === "string" && typeof value.path === "string",
		childLists: Array.isArray(value),
		action: typeof value === "string" || (isObject(value) && (isObject(value.event) || isObject(value.functionCall))),
		any: true,
	};
	const wanted: Readonly<Record<Prop["type"], string>> = {
		text: "text",
		number: "a number",
		flag: "true or false",
		list: "a list",
		child: "a component's id",
		children: 'a list of component ids, or {"componentId", "path"}',
		childLists: "a list",
		action: "an action's name or {event: {name}}",
		any: "",
	};
	if (!fits[prop.type]) return `must be ${wanted[prop.type]}`;
	if (prop.oneOf !== undefined && typeof value === "string" && !prop.oneOf.includes(value))
		return `must be one of ${prop.oneOf.join(", ")}`;
	return undefined;
}

/** Bindings and calls anywhere in `value` that could never be answered. */
function dynamicErrors(value: Json): string[] {
	if (typeof value !== "object" || value === null) return [];
	if (Array.isArray(value)) return value.flatMap(dynamicErrors);
	const path = boundPath(value);
	if (path !== undefined) {
		try {
			partsOf(path);
			return [];
		} catch (error) {
			return [(error as Error).message];
		}
	}
	const call = calledOf(value);
	const unknown = call !== undefined && !FUNCTIONS.has(call.name) ? [`there is no function ${call.name}`] : [];
	return [...unknown, ...Object.values(value).flatMap(dynamicErrors)];
}

/** The ids of what `component` draws inside itself. */
export function childrenOf(component: Component): string[] {
	const ids: string[] = [];
	const add = (value: Json | undefined) => {
		if (typeof value === "string") ids.push(value);
		else if (Array.isArray(value)) for (const each of value) add(each);
		else if (isObject(value) && typeof value.componentId === "string") ids.push(value.componentId);
	};
	const inside = (value: Json | undefined) => {
		if (!Array.isArray(value)) return;
		for (const each of value) {
			if (Array.isArray(each)) inside(each);
			else if (isObject(each)) {
				add(each.child);
				add(each.children);
			}
		}
	};
	for (const prop of specOf(component.component)?.props ?? []) {
		if (prop.type === "child" || prop.type === "children" || prop.type === "childLists") add(component[prop.name]);
		else if (prop.type === "list") inside(component[prop.name]);
	}
	return ids;
}

/** Why the tree from `root` can't be drawn: a component inside itself, too many levels, or too much of it. */
function tooDeep(byId: ReadonlyMap<string, Component>): string | undefined {
	// How much each draws, itself included: a part used twice draws twice, so the count is of the drawing, not the list.
	const sizes = new Map<string, number>();
	const open = new Set<string>();
	const sizeOf = (id: string): number => {
		const known = sizes.get(id);
		if (known !== undefined) return known;
		if (open.has(id)) throw new Error(`"${id}" contains itself`);
		if (open.size > DEPTH_MAX) throw new Error(`nested more than ${DEPTH_MAX} levels deep`);
		open.add(id);
		const component = byId.get(id);
		const size = component === undefined ? 0 : childrenOf(component).reduce((sum, child) => sum + sizeOf(child), 1);
		if (size > DRAWN_MAX) throw new Error(`it would draw more than ${DRAWN_MAX} parts`);
		open.delete(id);
		sizes.set(id, size);
		return size;
	};
	try {
		sizeOf("root");
		return undefined;
	} catch (error) {
		return (error as Error).message;
	}
}
