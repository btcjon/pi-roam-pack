// What a piece of browser code presses: the element's role and name, from a locator, a CSS selector or the page's last
// listing. An element is `isSeen` only when the code says plainly which one it is. Pure.

import type { Chain, Range, Script, Step } from "./script.ts";

/** A name as the code looks for it: the whole of it, a part, or a pattern's source. */
export type Name = { readonly text: string; readonly how: "whole" | "part" | "pattern" };
export type Target = {
	/** `button`, `link`, …; `input` for a field that may be a button; `labelled`; `""` when it isn't said. */
	readonly role: string;
	readonly names: readonly Name[];
	/** The words of its id, its test id or its field name. */
	readonly id: string;
	readonly isSeen: boolean;
};
export const UNSEEN: Target = { role: "", names: [], id: "", isSeen: false };
const target = (role: string, names: readonly Name[] = [], id = ""): Target => ({ role, names, id, isSeen: true });

/** An element's number in a page listing: `e12`, in a frame `f1e12`. */
const REF = /^(?:aria-ref=|ref=)?((?:f\d+)?e\d+)$/;

/** What a listing calls the element `ref`; undefined when it doesn't, or is out of date. */
export type Listed = (ref: string) => string | undefined;

const words = (id: string) => id.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[^\p{L}\d]+/gu, " ").trim().toLowerCase();
const unquoted = (text: string) => text.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
const nameOf = (text: string): Name => {
	const pattern = /^\/([\s\S]+)\/[a-z]*$/.exec(text.trim());
	return pattern ? { text: pattern[1]!, how: "pattern" } : { text: unquoted(text), how: /^\s*["']/.test(text) ? "whole" : "part" };
};

/** `text` cut at each of `marks` that stands outside brackets and quotes. */
function cutAt(text: string, marks: string): string[] {
	const found = [""];
	let depth = 0;
	let quote = "";
	for (let i = 0; i < text.length; i++) {
		const char = text[i]!;
		if (char === "\\") {
			found[found.length - 1] += char + (text[++i] ?? "");
			continue;
		}
		if (quote !== "") quote = char === quote ? "" : quote;
		else if (char === '"' || char === "'") quote = char;
		else if (char === "(" || char === "[") depth++;
		else if (char === ")" || char === "]") depth--;
		else if (depth === 0 && marks.includes(char)) {
			found.push("");
			continue;
		}
		found[found.length - 1] += char;
	}
	return found.map((part) => part.trim()).filter((part) => part !== "");
}

const PART = /#((?:[\w-]|[^\x00-\x7f]|\\.)+)|\.((?:[\w-]|[^\x00-\x7f]|\\.)+)|\[\s*([\w-]+)\s*(?:([*^$~|]?=)\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\]\s]*)\s*[is]?\s*)?\]|::?([\w-]+)(?:\(((?:[^()"']|"[^"]*"|'[^']*'|\([^()]*\))*)\))?/y;
const TAGS: Record<string, string> = { a: "link", button: "button", textarea: "textbox", select: "combobox", option: "option", label: "label", summary: "button", h1: "heading", h2: "heading" };
const TYPES: Record<string, string> = { submit: "submit", image: "submit", button: "button", reset: "button", radio: "radio", checkbox: "checkbox", file: "file" };

/** The element a CSS selector's last step picks. */
function lastStep(step: string): Target {
	const tag = /^(?:\*|[a-z][\w-]*)/i.exec(step)?.[0] ?? "";
	let role = tag === "" || tag === "*" ? "" : (TAGS[tag.toLowerCase()] ?? (tag.toLowerCase() === "input" ? "input" : ""));
	const names: Name[] = [];
	const ids: string[] = [];
	for (PART.lastIndex = tag.length; PART.lastIndex < step.length; ) {
		const found = PART.exec(step);
		if (!found) return UNSEEN;
		const [, id, , attribute, sign, given = "", pseudo, inside = ""] = found;
		const value = unquoted(given).replace(/\\(.)/g, "$1");
		if (id !== undefined) ids.push(id.replace(/\\(.)/g, "$1"));
		else if (attribute !== undefined && sign !== undefined) {
			if (attribute === "role") role = value;
			else if (attribute === "type") role = TYPES[value] ?? (role === "input" ? "textbox" : role);
			else if (/^(?:aria-label|title|alt|value)$/.test(attribute)) names.push({ text: value, how: sign === "=" ? "whole" : "part" });
			else if (attribute === "placeholder") role = "textbox";
			else if (/^(?:id|name|for|data-(?:testid|test|test-id|qa|ui|field|cy|automation-id|decision))$/.test(attribute)) ids.push(value);
			else if (attribute.startsWith("data-")) ids.push(attribute.slice(5));
		} else if (attribute?.startsWith("data-")) ids.push(attribute.slice(5));
		else if (pseudo !== undefined) {
			if (/^(?:has-text|text|text-is)$/.test(pseudo)) names.push(nameOf(inside));
			else if (!/^(?:visible|enabled|first-child|last-child|only-child|first-of-type|last-of-type|nth-\w+(?:-\w+)*|focus|checked|hover)$/.test(pseudo)) return UNSEEN;
		}
	}
	return target(role, names, words(ids.join(" ")));
}

/** What the selector `text` picks, one entry for each of `a, b`. */
export function selected(text: string, listed: Listed): Target[] {
	const selector = text.trim();
	const ref = REF.exec(selector)?.[1];
	if (ref !== undefined) return [fromListing(listed(ref))];
	const chained = selector.split(">>").map((part) => part.trim()).filter((part) => !/^(?:nth|visible)=/.test(part));
	if (chained.length > 1) return selected(chained.at(-1)!, listed);
	const only = chained[0] ?? "";
	const [, engine, rest = ""] = /^(text|role|css|id|data-testid|data-test|data-test-id)=([\s\S]*)$/.exec(only) ?? [];
	if (engine === "text") return [target("", [nameOf(rest)])];
	if (engine === "role") {
		const [, role = "", name] = /^(\w+)(?:\[name\s*=\s*("[^"]*"|'[^']*'|\/.*\/[a-z]*)\s*[is]?\])?$/.exec(rest) ?? [];
		return [role === "" ? UNSEEN : target(role, name === undefined ? [] : [nameOf(name)])];
	}
	if (engine !== undefined && engine !== "css") return [target("", [], words(rest))];
	if (engine === undefined && /^(?:\/\/|\.\.|\(|[\w-]+=)/.test(only)) return [UNSEEN];
	if (engine === undefined && /^["']/.test(only)) return [target("", [nameOf(only)])];
	const all = cutAt(engine === "css" ? rest : only, ",");
	return all.length === 0 ? [UNSEEN] : all.map((each) => lastStep(cutAt(each, " \n\t>+~").at(-1) ?? ""));
}

/** An element as a listing writes it: `button "Next"`. */
export function fromListing(label: string | undefined): Target {
	const [, role, name] = /^([\w-]+)(?: "([\s\S]*)")?$/.exec(label ?? "") ?? [];
	return role === undefined ? UNSEEN : target(role, name ? [{ text: name, how: "whole" }] : []);
}

/** Calls that pick an element anew. */
const PICKS = /^(?:getBy(?:Role|Text|Label|Placeholder|Title|AltText|TestId)|locator|\$\$?|querySelector(?:All)?|waitForSelector|getElementById|getElementsBy(?:Name|TagName|ClassName)|closest)$/;
/** What changes nothing about which element is named. */
const SAME = /^(?:first|last|nth|at|item|and|elementHandle|asElement|all|elementHandles|then|catch|contentFrame|frameLocator|owner|describe)$/;

/** The elements that `range` may stand for; none when it is a page or a frame. */
export function targetsOf(script: Script, range: Range, listed: Listed, depth = 0): Target[] {
	if (depth > 8 || !script.spend()) return [UNSEEN];
	return script.choices(range).flatMap((each) => {
		const chain = script.chain(each);
		return chain === undefined ? [UNSEEN] : ofChain(script, chain, listed, depth);
	});
}

function ofChain(script: Script, { root, steps }: Chain, listed: Listed, depth: number): Target[] {
	const last = steps.findLastIndex(({ name, args }) => args !== undefined && PICKS.test(name ?? ""));
	let found = last >= 0 ? picked(script, steps[last]!, listed, depth) : ofRoot(script, root, listed, depth);
	for (const { name = "", args } of steps.slice(last + 1)) {
		// `list[2]`, `.first()`: one of them, by its place.
		if (args === undefined ? name === "" || /^(?:page|frame|document|body|contentDocument|contentWindow|mouse|keyboard|touchscreen|request|forms|elements|globalThis|window)$/.test(name) : SAME.test(name)) continue;
		const [first] = args ?? [];
		if (name === "or" && first) found = [...found, ...targetsOf(script, first, listed, depth + 1)];
		else if (name === "filter" && first && script.is(first[0], "{")) {
			const names = option(script, first, "hasText");
			const isPlain = script.parts(first[0]).every(([from]) => script.is(from, "hasText") && script.is(from + 1, ":"));
			found = names === undefined || !isPlain ? [UNSEEN] : found.map((each) => ({ ...each, names: [...each.names, ...names] }));
		} else if (/^(?:find|filter)$/.test(name) && first) {
			const text = soughtText(script, first);
			found = text === undefined ? [UNSEEN] : found.map((each) => ({ ...each, names: [text] }));
		} else return [UNSEEN];
	}
	return found;
}

function ofRoot(script: Script, [from, to]: Range, listed: Listed, depth: number): Target[] {
	// `[...document.querySelectorAll("a")]`
	if (script.is(from, "[") && script.is(from + 1, "...") && script.parts(from).length === 1) return targetsOf(script, [from + 2, to - 1], listed, depth + 1);
	if (script.is(from, "(")) return targetsOf(script, [from, to], listed, depth + 1);
	const name = script.nameAt(from);
	if (name === undefined) return [UNSEEN];
	if (!script.isSet(name)) return /^(?:page|document|window|globalThis|self|frame|tab)$/.test(name) ? [] : [UNSEEN];
	const { whole, part, isOpen } = script.sourcesOf(name);
	return [...whole.flatMap((each) => targetsOf(script, each, listed, depth + 1)), ...(part.length > 0 || isOpen ? [UNSEEN] : [])];
}

function picked(script: Script, { name = "", args = [] }: Step, listed: Listed, depth: number): Target[] {
	const [first, second] = args;
	if (first === undefined) return [UNSEEN];
	if (name === "getByRole") {
		const roles = script.valuesOf(first);
		const names = second === undefined ? [] : option(script, second, "name");
		return roles.isOpen || names === undefined ? [UNSEEN] : roles.values.map((role) => target(role, names));
	}
	const { values, isOpen } = script.valuesOf(first);
	if (/^getBy(?:Text|Label|Title|AltText)$/.test(name)) {
		const isWhole = second !== undefined && isExact(script, second);
		const pattern = patternIn(script, first);
		if (pattern === undefined && isOpen) return [UNSEEN];
		return [target(name === "getByLabel" ? "labelled" : "", pattern ? [pattern] : values.map((text) => ({ text, how: isWhole ? "whole" : "part" })))];
	}
	if (name === "getByPlaceholder") return [target("textbox", isOpen ? [] : values.map((text) => ({ text, how: "part" })))];
	if (isOpen) {
		// `row.locator(page.getByRole(…))`
		const inner = script.chain(first);
		return inner?.steps.some((step) => PICKS.test(step.name ?? "")) ? targetsOf(script, first, listed, depth + 1) : [UNSEEN];
	}
	if (/^(?:getByTestId|getElementById|getElementsByName)$/.test(name)) return values.map((id) => target("", [], words(id)));
	if (/^getElementsBy/.test(name)) return [UNSEEN];
	const found = values.flatMap((each) => selected(each, listed));
	if (second === undefined || name !== "locator") return found;
	const names = option(script, second, "hasText");
	const isPlain = script.parts(second[0]).every(([from]) => script.is(from, "hasText"));
	return names === undefined || !isPlain ? [UNSEEN] : found.map((each) => ({ ...each, names: [...each.names, ...names] }));
}

const patternIn = (script: Script, range: Range): Name | undefined => {
	const [from, to] = script.bare(range);
	const token = script.tokens[from];
	if (to === from + 1 && token?.kind === "pattern") return { text: token.value, how: "pattern" };
	const name = to === from + 1 ? script.nameAt(from) : undefined;
	const { whole, part, isOpen } = name === undefined ? { whole: [], part: [], isOpen: true } : script.sourcesOf(name);
	const only = whole.length === 1 && part.length === 0 && !isOpen ? whole[0]! : undefined;
	return only && script.tokens[only[0]]?.kind === "pattern" && only[1] === only[0] + 1 ? { text: script.tokens[only[0]]!.value, how: "pattern" } : undefined;
};

/** Whether the options at `range` say `exact: true`. */
const isExact = (script: Script, [from]: Range): boolean => script.is(from, "{") && script.parts(from).some(([at]) => script.is(at, "exact") && script.is(at + 1, ":") && script.is(at + 2, "true"));

/** The names given as `key` in the options at `range`; none without the key, undefined when they can't be told. */
function option(script: Script, range: Range, key: string): Name[] | undefined {
	const [from] = script.bare(range);
	if (!script.is(from, "{")) return undefined;
	let found: Name[] = [];
	for (const [at, end] of script.parts(from)) {
		// `...rest`, `[key]: …`
		if (script.is(at, "...", "[")) return undefined;
		const token = script.tokens[at]!;
		if (token.value !== key) continue;
		const value: Range = script.is(at + 1, ":") ? [at + 2, end] : [at, end];
		const pattern = patternIn(script, value);
		const { values, isOpen } = pattern ? { values: [], isOpen: false } : script.valuesOf(value);
		if (isOpen) return undefined;
		found = pattern ? [pattern] : values.map((text) => ({ text, how: isExact(script, [from, from + 1]) ? "whole" : "part" }));
	}
	return found;
}

/** The text that `(b) => b.textContent === "Next"` looks for; undefined for any other test. */
function soughtText(script: Script, range: Range): Name | undefined {
	const [from, to] = script.bare(range);
	let arrow = from;
	while (arrow < to && !script.is(arrow, "=>")) arrow++;
	const body = script.tokens.slice(arrow + 1, to);
	const texts = body.filter(({ kind }) => kind === "text" || kind === "pattern");
	const isPlain = body.every(({ kind, value }) => kind === "text" || kind === "pattern" || (kind === "name" ? !/^(?:not|return)$/.test(value) : [".", "?.", "(", ")", "===", "=="].includes(value)));
	if (texts.length !== 1 || !isPlain || body.length === 0) return undefined;
	const isWhole = body.some(({ kind, value }) => kind === "mark" && /^===?$/.test(value));
	const [only] = texts;
	if (only!.kind === "pattern") return body.some(({ value }) => value === "test") ? { text: only!.value, how: "pattern" } : undefined;
	return isWhole || body.some(({ value }) => /^(?:includes|startsWith|endsWith)$/.test(value)) ? { text: only!.value, how: isWhole ? "whole" : "part" } : undefined;
}
