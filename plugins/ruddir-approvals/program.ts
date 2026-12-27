// Reads a JavaScript program without running it: which `tools.<app>.<operation>(…)` it calls, and what it passes them as
// far as that is written out. Pure. What can't be read is said to be unknown, never guessed.

/** A value the text doesn't give: a variable, a call, a joined string. `source` is how it is written. */
export class Unknown {
	readonly source: string;
	constructor(source: string) {
		this.source = source.trim().slice(0, 2000);
	}
}

/** Marks an object or array with parts that aren't written out (`...rest`, `[key]: value`). */
export const OPEN = Symbol("open");

const CLOSERS = ",)]};";

type Parsed = { readonly value: unknown; readonly end: number };

/** The place after white space and comments from `at`. */
function skip(text: string, at: number): number {
	for (let i = at; ; ) {
		if (/\s/.test(text[i] ?? "")) i++;
		else if (text.startsWith("//", i)) i = lineEnd(text, i);
		else if (text.startsWith("/*", i)) i = after(text, "*/", i + 2);
		else return i;
	}
}

const lineEnd = (text: string, at: number) => (text.indexOf("\n", at) + 1 || text.length + 1) - 1;
const after = (text: string, what: string, at: number) => {
	const found = text.indexOf(what, at);
	return found < 0 ? text.length : found + what.length;
};

/** The place after the string or template that starts at `at`. Only a template goes on over the end of its line. */
function stringEnd(text: string, at: number): number {
	const quote = text[at];
	for (let i = at + 1; i < text.length; i++) {
		if (text[i] === "\\") i++;
		else if (text[i] === quote) return i + 1;
		else if (quote !== "`" && text[i] === "\n") return i;
		else if (quote === "`" && text.startsWith("${", i)) i = expressionEnd(text, i + 2, "}");
	}
	return text.length;
}

/** Words a value may follow, so a `/` after one starts a pattern. */
const BEFORE_VALUE = /(?:^|[^\w$.])(?:return|typeof|case|in|of|delete|void|throw|new|else|do|instanceof|yield|await)$/;

/** The place after the regular expression that starts at `at`; undefined when the `/` there divides. */
export function patternEnd(text: string, at: number): number | undefined {
	if (text[at] !== "/") return undefined;
	let from = at - 1;
	while (from >= 0 && /\s/.test(text[from]!)) from--;
	const before = text.slice(Math.max(0, from - 12), from + 1);
	if (/[\w$)\]}"'`]$/.test(before) && !BEFORE_VALUE.test(before)) return undefined;
	let inClass = false;
	for (let i = at + 1; i < text.length && text[i] !== "\n"; i++) {
		if (text[i] === "\\") i++;
		else if (text[i] === "[") inClass = true;
		else if (text[i] === "]") inClass = false;
		else if (text[i] === "/" && !inClass) return i + 1;
	}
	return undefined;
}

/** The place of the first of `stops` outside every bracket, string, pattern and comment from `at`. */
function expressionEnd(text: string, at: number, stops: string): number {
	let depth = 0;
	for (let i = at; i < text.length; ) {
		const char = text[i]!;
		if (depth === 0 && stops.includes(char)) return i;
		if (char === '"' || char === "'" || char === "`") i = stringEnd(text, i);
		else if (text.startsWith("//", i)) i = lineEnd(text, i);
		else if (text.startsWith("/*", i)) i = after(text, "*/", i + 2);
		else if (char === "/") i = patternEnd(text, i) ?? i + 1;
		else {
			if ("([{".includes(char)) depth++;
			if (")]}".includes(char)) depth--;
			if (depth < 0) return i;
			i++;
		}
	}
	return text.length;
}

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0", "\n": "" };

export function stringValue(source: string): string {
	return source
		.slice(1, -1)
		.replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|([\s\S]))/gi, (_all, long, four, two, one) =>
			one === undefined ? String.fromCodePoint(Number.parseInt(long ?? four ?? two, 16)) : (ESCAPES[one] ?? one),
		);
}

/** The value written at `at`, `Unknown` where it isn't written out. */
export function valueAt(text: string, at: number): Parsed {
	const start = skip(text, at);
	const literal = literalAt(text, start);
	if (literal !== undefined) {
		const next = skip(text, literal.end);
		if (next >= text.length || CLOSERS.includes(text[next]!)) return { value: literal.value, end: next };
	}
	const end = expressionEnd(text, start, CLOSERS);
	return { value: new Unknown(text.slice(start, end)), end };
}

function literalAt(text: string, at: number): Parsed | undefined {
	const char = text[at];
	if (char === '"' || char === "'" || char === "`") {
		const end = stringEnd(text, at);
		const source = text.slice(at, end);
		if (char === "`" && /(?<!\\)\$\{/.test(source)) return { value: new Unknown(source), end };
		return { value: stringValue(source), end };
	}
	if (char === "{") return objectAt(text, at);
	if (char === "[") return arrayAt(text, at);
	const word = /^(?:-?\d[\d_]*(?:\.\d+)?|true|false|null|undefined)\b/.exec(text.slice(at, at + 40))?.[0];
	if (word === undefined) return undefined;
	const values: Record<string, unknown> = { true: true, false: false, null: null, undefined };
	return { value: word in values ? values[word] : Number(word.replaceAll("_", "")), end: at + word.length };
}

function objectAt(text: string, at: number): Parsed {
	const value: Record<string | symbol, unknown> = {};
	let i = skip(text, at + 1);
	while (i < text.length && text[i] !== "}") {
		const key = /^(?:([A-Za-z_$][\w$]*)|(\d+))/.exec(text.slice(i, i + 200));
		let name: string | undefined = key?.[0];
		if (text[i] === '"' || text[i] === "'") {
			const end = stringEnd(text, i);
			name = stringValue(text.slice(i, end));
			i = end;
		} else if (name !== undefined) i += name.length;
		const next = skip(text, i);
		if (name !== undefined && text[next] === ":") {
			const item = valueAt(text, next + 1);
			value[name] = item.value;
			i = item.end;
		} else if (name !== undefined && (text[next] === "," || text[next] === "}")) {
			value[name] = new Unknown(name);
			i = next;
		} else {
			value[OPEN] = true;
			i = expressionEnd(text, next, ",}");
		}
		if (text[i] !== "," && text[i] !== "}") return { value: new Unknown(text.slice(at, i)), end: text.length };
		if (text[i] === ",") i = skip(text, i + 1);
	}
	return { value, end: i + 1 };
}

function arrayAt(text: string, at: number): Parsed {
	const value: unknown[] = [];
	let i = skip(text, at + 1);
	while (i < text.length && text[i] !== "]") {
		const item = valueAt(text, i);
		value.push(item.value);
		i = item.end;
		if (text[i] !== "," && text[i] !== "]") return { value: new Unknown(text.slice(at, i)), end: text.length };
		if (text[i] === ",") i = skip(text, i + 1);
	}
	return { value, end: i + 1 };
}

/** Which characters of `code` are inside a string, a pattern or a comment. A template's `${…}` counts as code. */
function quoted(code: string): (at: number) => boolean {
	const ranges: [number, number][] = [];
	const read = (from: number, to: number) => {
		for (let i = from; i < to; ) {
			const char = code[i]!;
			const comment = code.startsWith("//", i) ? lineEnd(code, i) : code.startsWith("/*", i) ? after(code, "*/", i + 2) : 0;
			if (comment > 0) {
				ranges.push([i, comment]);
				i = comment;
			} else if (char === '"' || char === "'" || char === "/") {
				const end = char === "/" ? (patternEnd(code, i) ?? i + 1) : stringEnd(code, i);
				if (end > i + 1) ranges.push([i, end]);
				i = end;
			} else if (char === "`") {
				const end = stringEnd(code, i);
				let text = i;
				for (let j = i + 1; j < end - 1; j++) {
					if (code[j] === "\\") j++;
					else if (code.startsWith("${", j)) {
						ranges.push([text, j + 2]);
						const inner = expressionEnd(code, j + 2, "}");
						read(j + 2, inner);
						text = inner;
						j = inner;
					}
				}
				ranges.push([text, end]);
				i = end;
			} else i++;
		}
	};
	read(0, code.length);
	return (at) => ranges.some(([start, end]) => at >= start && at < end);
}

/** One use of an app's operation in a program: `input` is `Unknown` when the operation is only named, not called. */
export type ProgramCall = { readonly app: string; readonly operation: string; readonly input: unknown };

export type Program = {
	readonly calls: readonly ProgramCall[];
	/** Each `fetch(address, options)`. */
	readonly fetches: readonly { readonly url: unknown; readonly options: unknown }[];
	/** Why it can't be told what the program calls; undefined when it can. */
	readonly unclear?: string;
};

/** Ways to reach a function without naming it, which no reading of the text follows. */
const HIDDEN =
	/\beval\b|\bFunction\s*\(|\bconstructor\b|\bglobalThis\b|\bReflect\b|\bimport\s*\(|\\u[\da-f{]/i;

/** Reads what `code`, a program of Executor's `execute`, calls. */
export function readProgram(code: string): Program {
	const isQuoted = quoted(code);
	const calls: ProgramCall[] = [];
	const fetches: { url: unknown; options: unknown }[] = [];
	let unclear: string | undefined;
	for (const { index } of code.matchAll(new RegExp(HIDDEN, "gi")))
		if (!isQuoted(index)) unclear ??= "The program builds code or reaches its tools indirectly.";
	for (const { index } of code.matchAll(/\bfetch\s*\(/g)) {
		if (isQuoted(index)) continue;
		const url = valueAt(code, code.indexOf("(", index) + 1);
		const options = code[url.end] === "," ? valueAt(code, url.end + 1).value : undefined;
		fetches.push({ url: url.value, options });
	}
	for (const { index } of code.matchAll(/(?<![\w$])tools(?![\w$])/g)) {
		// A key or a property of that name is not the tools: `{ tools: [] }`, `app.tools`.
		const chain = chainAt(code, index + "tools".length);
		if (chain.path.length === 0) {
			const isKey = /^\s*:(?!:)/.test(code.slice(index + 5)) && /[{,]\s*$/.test(code.slice(0, index));
			if (!isQuoted(index) && !isKey) unclear ??= "The program passes its tools around, so what it calls can't be read.";
			continue;
		}
		const [app = "", ...rest] = chain.path;
		// `tools.executor.tools.call(…)`: read once, from its first `tools`.
		if (app === "call" && /(?<![\w$])tools\s*\.\s*executor\s*\.\s*$/.test(code.slice(Math.max(0, index - 60), index))) continue;
		if (app === "search" || app === "describe") continue;
		if (chain.computed && !isQuoted(index)) {
			unclear ??= "The program picks the operation while it runs.";
			continue;
		}
		if (isQuoted(index) && chain.input === undefined) continue;
		const last = rest.at(-1);
		const isTool = app === "executor" && rest.join(".") === "tools.call";
		const indirect = (last === "call" && !isTool) || last === "apply" || last === "bind";
		calls.push({
			app,
			operation: (indirect ? rest.slice(0, -1) : rest).join("."),
			input: indirect || chain.input === undefined ? new Unknown("") : chain.input.value,
		});
	}
	return { calls, fetches, ...(unclear === undefined ? {} : { unclear }) };
}

/** The property chain from `at` (`.google.gmail["send"]`), and its arguments when it is called. */
function chainAt(code: string, at: number) {
	const path: string[] = [];
	for (let i = at; ; ) {
		i = skip(code, i);
		const dot = /^\??\.\s*([A-Za-z_$][\w$]*)/.exec(code.slice(i, i + 300));
		if (dot) {
			path.push(dot[1]!);
			i += dot[0].length;
			continue;
		}
		const open = /^(?:\?\.)?\s*\[/.exec(code.slice(i, i + 50));
		if (open) {
			const item = valueAt(code, i + open[0].length);
			if (typeof item.value !== "string" || code[item.end] !== "]") return { path: [...path, "?"], computed: true };
			path.push(item.value);
			i = item.end + 1;
			continue;
		}
		const call = /^(?:\?\.)?\s*\(/.exec(code.slice(i, i + 50));
		if (!call) return { path, computed: false };
		const inside = skip(code, i + call[0].length);
		return { path, computed: false, input: { value: code[inside] === ")" ? {} : valueAt(code, inside).value } };
	}
}
