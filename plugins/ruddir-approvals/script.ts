// Browser code as words, brackets and the values they stand for, so that `browser.ts` can tell what a press presses: what
// stands in a string or a comment is no code, a chain is followed back to its start, a name to where it is set. Pure, and
// it runs nothing. What isn't written out stays open (`isOpen`), never guessed.

import { patternEnd, stringValue } from "./program.ts";

export type Token = {
	readonly kind: "name" | "text" | "pattern" | "number" | "mark";
	/** A name, a text's or a pattern's content, or the mark itself. */
	readonly value: string;
	readonly at: number;
	/** Whether a line ends before it. */
	readonly isFirst: boolean;
};
/** Tokens from the first up to, not with, the second. */
export type Range = readonly [from: number, to: number];

/** One step of a chain: `.locator("a")`, `.length`, `[0]`. */
export type Step = { readonly name?: string; readonly args?: readonly Range[]; readonly index?: Range };
export type Chain = { readonly root: Range; readonly steps: readonly Step[] };

/** How a name gets its value: from an expression, from a part of one (`for (const [a] of list)`), or as a function's argument. */
type Source =
	| { readonly kind: "value"; readonly range: Range }
	| { readonly kind: "part"; readonly range: Range }
	| { readonly kind: "argument"; readonly of: string; readonly at: number }
	| { readonly kind: "open" };

export type Values = { readonly values: readonly string[]; readonly isOpen: boolean };
const OPEN: Values = { values: [], isOpen: true };

const NAME = /(?:[\p{ID_Start}$_]|\\u[\da-fA-F]{4}|\\u\{[\da-fA-F]+\})(?:[\p{ID_Continue}$]|\\u[\da-fA-F]{4}|\\u\{[\da-fA-F]+\})*/uy;
const NUMBER = /(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)n?/y;
const MARK = /\.\.\.|=>|===|!==|==|!=|\?\.(?!\d)|&&=|&&|\|\|=|\|\||\?\?=|\?\?|[-+*/%&|^]=|\+\+|--|<=|>=|[\s\S]/uy;
const CLOSES: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const KEYWORDS = new Set("await async new return typeof void delete yield throw case else do in of const let var function class if while for with switch catch".split(" "));
/** Where a condition ends in `)`, a pattern may follow. */
const CONDITIONS = /^(?:if|while|for|with)$/;
/** How far names are followed, and how much work one call may make: more is open. */
const DEPTH = 12;
const WORK = 60_000;
const VALUES_MAX = 300;
const PATTERN_MAX = 2000;
/** How many steps reading a call may take. More is no program a person wrote, and the gate stops a call it can't read. */
const STEPS = 10_000_000;

/** The tokens of `code`. A template's `a${b}` becomes `("a" + (b) + "")`. */
function tokensOf(code: string): Token[] {
	const found: Token[] = [];
	let isFirst = true;
	const add = (kind: Token["kind"], value: string, at: number) => {
		found.push({ kind, value, at, isFirst });
		isFirst = false;
	};
	const opens: number[] = [];
	const read = (from: number, to: number) => {
		for (let i = from; i < to; ) {
			const char = code[i]!;
			if (/\s/.test(char)) {
				if (char === "\n") isFirst = true;
				i++;
			} else if (code.startsWith("//", i)) i = (code.indexOf("\n", i) + 1 || to + 1) - 1;
			else if (code.startsWith("/*", i)) {
				const end = code.indexOf("*/", i + 2);
				i = end < 0 ? to : end + 2;
			} else if (char === '"' || char === "'") {
				let end = i + 1;
				while (end < to && code[end] !== char && code[end] !== "\n") end += code[end] === "\\" ? 2 : 1;
				add("text", stringValue(`${code.slice(i, end)}"`), i);
				i = Math.min(to, end + 1);
			} else if (char === "`") i = template(i, to);
			else if (char === "/" && startsPattern(i)) {
				const end = i - 1 + patternEnd(`=${code.slice(i, i + PATTERN_MAX)}`, 1)!;
				add("pattern", code.slice(i + 1, end - 1), i);
				i = end;
				while (/[a-z]/.test(code[i] ?? "")) i++;
			} else {
				NAME.lastIndex = NUMBER.lastIndex = MARK.lastIndex = i;
				const name = NAME.exec(code)?.[0];
				const number = name === undefined ? NUMBER.exec(code)?.[0] : undefined;
				const mark = name === undefined && !number ? MARK.exec(code)![0] : "";
				if (mark in CLOSES) opens.push(found.length);
				else if (/^[)\]}]$/.test(mark)) before = opens.pop() ?? -1;
				add(name !== undefined ? "name" : number ? "number" : "mark", name?.includes("\\") ? stringValue(`"${name}"`) : name || number || mark, i);
				i += (name || number || mark).length;
			}
		}
	};
	/** Where the bracket that was closed last was opened. */
	let before = -1;
	const startsPattern = (at: number): boolean => {
		const last = found.at(-1);
		const isAfterValue =
			last !== undefined &&
			(last.kind === "mark"
				? last.value === "]" || last.value === "++" || last.value === "--" || (last.value === ")" && !CONDITIONS.test(found[before - 1]?.value ?? ""))
				: !(last.kind === "name" && KEYWORDS.has(last.value) && found.at(-2)?.value !== "."));
		return !isAfterValue && patternEnd(`=${code.slice(at, at + PATTERN_MAX)}`, 1) !== undefined;
	};
	const template = (from: number, to: number): number => {
		add("mark", "(", from);
		let text = "";
		let i = from + 1;
		for (; i < to && code[i] !== "`"; i++) {
			if (code[i] === "\\") text += code[i++]! + (code[i] ?? "");
			else if (code.startsWith("${", i)) {
				add("text", stringValue(`"${text}"`), i);
				add("mark", "+", i);
				add("mark", "(", i);
				const end = holeEnd(code, i + 2, to);
				read(i + 2, end);
				add("mark", ")", end);
				add("mark", "+", end);
				text = "";
				i = end;
			} else text += code[i];
		}
		add("text", stringValue(`"${text}"`), i);
		add("mark", ")", i);
		before = -1;
		return i + 1;
	};
	read(0, code.length);
	return found;
}

/** Where the `}` stands that ends a template's `${` before `at`. */
function holeEnd(code: string, at: number, to: number): number {
	let depth = 0;
	for (let i = at; i < to; i++) {
		const char = code[i]!;
		if (char === "\\") i++;
		else if (char === '"' || char === "'") {
			let end = i + 1;
			while (end < to && code[end] !== char && code[end] !== "\n") end += code[end] === "\\" ? 2 : 1;
			i = end;
		} else if (char === "`") {
			let end = i + 1;
			while (end < to && code[end] !== "`") {
				if (code[end] === "\\") end += 2;
				else if (code.startsWith("${", end)) end = holeEnd(code, end + 2, to) + 1;
				else end++;
			}
			i = end;
		} else if (char === "{") depth++;
		else if (char === "}" && depth-- === 0) return i;
	}
	return to;
}

/** Marks an expression can't go on over, and those that need more after them. */
const ENDS_VALUE = (token: Token) => (token.kind === "mark" ? /^[)\]}]$|^\+\+$|^--$/.test(token.value) : token.kind !== "name" || !KEYWORDS.has(token.value));

export class Script {
	readonly tokens: readonly Token[];
	/** The place of each bracket's other half. */
	readonly #mates = new Map<number, number>();
	readonly #sources = new Map<string, Source[]>();
	/** The arguments of each call of a function by its name. */
	readonly #calls = new Map<string, Range[][]>();
	readonly #handedOn = new Set<string>();
	/** Lists and objects that are changed after they were made: `list.push(…)`, `options.name = …`. */
	readonly #changed = new Set<string>();
	readonly #functions = new Set<string>();
	readonly #made = new Set<string>();
	/** The bracket each token stands in; -1 for none. */
	readonly #around: number[] = [];
	#work = 0;
	#steps = 0;

	constructor(code: string) {
		this.tokens = tokensOf(code);
		const opens: number[] = [];
		this.tokens.forEach(({ kind, value }, at) => {
			const isClosing = kind === "mark" && /^[)\]}]$/.test(value);
			this.#around.push(opens.at(isClosing ? -2 : -1) ?? -1);
			if (kind !== "mark") return;
			if (value in CLOSES) opens.push(at);
			else if (")]}".includes(value)) {
				const open = opens.pop();
				if (open !== undefined) this.#mates.set(open, at).set(at, open);
			}
		});
		for (const open of opens) this.#mates.set(open, this.tokens.length);
		this.tokens.forEach(({ value }, at) => {
			if (this.is(at, "const", "let", "var")) for (const name of this.#namesAt(at + 1)) this.#made.add(name);
			else if (value === "function" && this.nameAt(at + 1) !== undefined) this.#made.add(this.nameAt(at + 1)!);
		});
		this.#findSources();
	}

	#step(): void {
		if (++this.#steps > STEPS) throw new Error("the code is too tangled to read");
	}

	is(at: number, ...values: string[]): boolean {
		this.#step();
		const token = this.tokens[at];
		return token !== undefined && (token.kind === "mark" || token.kind === "name") && values.includes(token.value);
	}
	nameAt = (at: number): string | undefined => (this.tokens[at]?.kind === "name" ? this.tokens[at]!.value : undefined);
	mate = (at: number): number => this.#mates.get(at) ?? this.tokens.length;
	isChanged = (name: string): boolean => this.#changed.has(name);
	isSet = (name: string): boolean => this.#sources.has(name);
	/** Whether the name at `at` is a property's: `a.name`, `{ name: … }`. */
	isProperty = (at: number): boolean => this.is(at - 1, ".", "?.") || (this.is(at + 1, ":") && this.is(at - 1, "{", ","));

	/** The names a `const` before `at` makes: `a`, `[a, b]`, `{ a, b: c }`, `a = 1, b = 2`. */
	#namesAt(at: number): string[] {
		if (this.is(at, "[", "{")) {
			const found: string[] = [];
			for (let i = at + 1; i < this.mate(at); i++) if (this.nameAt(i) !== undefined && !this.is(i + 1, ":")) found.push(this.nameAt(i)!);
			return found;
		}
		const name = this.nameAt(at);
		if (name === undefined) return [];
		const end = this.is(at + 1, "=") ? this.#expressionEnd(at + 2) : at + 1;
		return [name, ...(this.is(end, ",") ? this.#namesAt(end + 1) : [])];
	}

	/** Whether `name` is made in this code, `const name`, not only set. */
	isMade = (name: string): boolean => this.#made.has(name);

	/**
	 * Whether what stands at `from` surely ran when `to`, after it, does: nothing decides over it alone, such as an `if`, a
	 * loop, a function it stands in or `a && b`.
	 */
	surelyRan(from: number, to: number): boolean {
		if (from >= to) return false;
		for (let at = from; ; ) {
			// Back to the start of its statement.
			const around = this.#around[at]!;
			for (let i = at - 1; i > around; i--) {
				if (this.is(i, ";")) break;
				if (this.is(i, "?", "&&", "||", "??", "=>", "else", "case", "do")) return false;
				const isNewLine = this.tokens[i + 1]!.isFirst;
				if (this.is(i, ")", "]", "}")) {
					const open = this.mate(i);
					const isCondition = CONDITIONS.test(this.nameAt(open - 1) ?? "");
					if (isCondition) return false;
					if (this.is(i, "}") ? !this.is(i + 1, ".", "?.", "[", "(", "catch", "finally") : isNewLine && !this.is(i + 1, ".", "?.")) break;
					i = open;
				} else if (isNewLine && this.tokens[i]!.kind !== "mark" && !KEYWORDS.has(this.tokens[i]!.value) && !this.is(i + 1, ".", "?.")) break;
			}
			if (around < 0 || this.mate(around) > to) return true;
			// A block of its own runs like the rest; any other may not.
			if (this.is(around, "{") && !(around === 0 || this.is(around - 1, ";", "{", "}") || (this.tokens[around]!.isFirst && !this.is(around - 1, ")", "=>", "else", "try", "do", "finally", "=")))) return false;
			at = around;
		}
	}

	/** The parts of a bracket's content, `(a, b)`; `at` is the opening one. */
	parts(at: number): Range[] {
		const end = this.mate(at);
		const found: Range[] = [];
		let from = at + 1;
		for (let i = from; i <= end; i++) {
			if (i === end || this.is(i, ",")) {
				if (i > from) found.push([from, i]);
				from = i + 1;
			} else if (this.is(i, "(", "[", "{")) i = this.mate(i);
		}
		return found;
	}

	/** Where the expression that starts at `from` ends. */
	#expressionEnd(from: number): number {
		for (let i = from; i < this.tokens.length; i++) {
			const token = this.tokens[i]!;
			if (this.is(i, ";", ",", ")", "]", "}")) return i;
			if (i > from && token.isFirst && ENDS_VALUE(this.tokens[i - 1]!) && (token.kind !== "mark" || token.value === "{") && !this.is(i, "in", "of", "instanceof")) return i;
			if (this.is(i, "(", "[", "{")) i = this.mate(i);
		}
		return this.tokens.length;
	}

	#add(name: string, source: Source): void {
		const known = this.#sources.get(name);
		if (known) known.push(source);
		else this.#sources.set(name, [source]);
	}

	/** The names a pattern sets, `{ a, b: c }`, `[a, b]`: each to a part of `source`. */
	#bind(at: number, source: Source): void {
		const end = this.mate(at);
		for (let i = at + 1; i < end; i++) {
			const name = this.nameAt(i);
			if (name !== undefined && !this.is(i + 1, ":") && !KEYWORDS.has(name)) this.#add(name, source);
			if (this.is(i, "=")) i = this.#expressionEnd(i + 1) - 1;
		}
	}

	/** `const [title, priority] = rows[i]`, with `rows` written out and only read: each name to its own column. */
	#bindColumns(at: number): boolean {
		const from = this.mate(at) + 2;
		const list = this.nameAt(from);
		if (!this.is(at, "[") || !this.is(at - 1, "const") || list === undefined || !this.is(from + 1, "[") || this.#expressionEnd(from) !== this.mate(from + 1) + 1) return false;
		const uses = this.tokens.flatMap((_token, i) => (this.nameAt(i) === list ? [i] : []));
		const made = uses.filter((i) => this.is(i - 1, "const") && this.is(i + 1, "=") && this.is(i + 2, "[") && this.#expressionEnd(i + 2) === this.mate(i + 2) + 1);
		if (made.length !== 1 || !uses.every((i) => i === made[0] || i === from || (this.is(i + 1, ".") && this.is(i + 2, "length") && !this.is(i + 3, "=")))) return false;
		const cells = (open: number): Range[] | undefined => {
			const all = this.parts(open);
			const commas = all.slice(1).every(([start], i) => all[i]![1] === start - 1);
			return this.is(open, "[") && commas && !this.is(open + 1, ",") && !all.some(([start]) => this.is(start, "...")) ? all : undefined;
		};
		const names = cells(at);
		const rows = cells(made[0]! + 2)?.map(([start, end]) => (this.mate(start) === end - 1 ? cells(start) : undefined));
		if (names === undefined || rows === undefined || rows.length === 0 || !names.every(([start, end]) => end === start + 1 && this.nameAt(start) !== undefined)) return false;
		if (!rows.every((row) => row !== undefined && row.length >= names.length)) return false;
		names.forEach(([start], column) => rows.forEach((row) => this.#add(this.nameAt(start)!, { kind: "value", range: row![column]! })));
		return true;
	}

	#findSources(): void {
		const { tokens } = this;
		for (let i = 0; i < tokens.length; i++) {
			const name = this.nameAt(i);
			const isGlobal = this.is(i - 1, ".") && this.is(i - 2, "globalThis", "window", "self");
			if (name !== undefined && this.is(i + 1, "(") && !this.is(i - 1, "function")) {
				const calls = this.#calls.get(name) ?? [];
				if (calls.length < VALUES_MAX) calls.push(this.parts(i + 1));
				this.#calls.set(name, calls);
			}
			if (name !== undefined && !this.isProperty(i) && !this.is(i - 1, "function") && (!this.is(i + 1, "(", "=", ".", "?.") || (this.is(i + 1, ".") && this.is(i + 2, "call", "apply", "bind")))) this.#handedOn.add(name);
			if (name !== undefined && !this.isProperty(i) && this.#isChangedAt(i)) this.#changed.add(name);
			if (name !== undefined && (!this.is(i - 1, ".", "?.") || isGlobal)) {
				if (this.is(i + 1, "=")) this.#add(name, { kind: "value", range: [i + 2, this.#expressionEnd(i + 2)] });
				else if (this.is(i + 1, "+=", "||=", "&&=", "??=")) this.#add(name, { kind: "open" });
				else if (this.is(i + 1, "of", "in") && this.is(i - 1, "const", "let", "var", "(")) this.#add(name, { kind: "part", range: [i + 2, this.#expressionEnd(i + 2)] });
			}
			if (this.is(i, "[", "{") && this.is(i - 1, "const", "let", "var", "(") && this.is(this.mate(i) + 1, "of", "="))
				this.#bindColumns(i) || this.#bind(i, { kind: "part", range: [this.mate(i) + 2, this.#expressionEnd(this.mate(i) + 2)] });
			// `[a] = list`, `({ a } = from)`, without a `const`.
			else if (this.is(i, "[", "{") && this.is(this.mate(i) + 1, "=") && (i === 0 || this.is(i - 1, ";", "(", ",", "{", "}") || this.tokens[i]!.isFirst))
				this.#bind(i, { kind: "part", range: [this.mate(i) + 2, this.#expressionEnd(this.mate(i) + 2)] });
			if (this.is(i, "=>")) this.#function(this.is(i - 1, ")") ? this.mate(i - 1) : i - 1);
			if (this.is(i, "function")) {
				const isNamed = this.nameAt(i + 1) !== undefined;
				if (isNamed) {
					this.#add(this.nameAt(i + 1)!, { kind: "open" });
					this.#functions.add(this.nameAt(i + 1)!);
				}
				this.#parameters(i + (isNamed ? 2 : 1), isNamed ? this.nameAt(i + 1) : this.#nameFor(i));
			} else if (name !== undefined && this.is(i + 1, "(") && this.is(this.mate(i + 1) + 1, "{") && !/^(?:if|for|while|switch|catch|with|function)$/.test(name) && this.is(i - 1, "{", ",", "}", "async"))
				this.#parameters(i + 1, name);
		}
	}

	/** Whether the variable at `at` has something in it set, or added: `a.b = c`, `a.push(b)`, `Object.assign(a, b)`. */
	#isChangedAt(at: number): boolean {
		if (this.is(at - 1, "(") && this.is(at - 2, "assign", "defineProperty", "set")) return true;
		let i = at + 1;
		for (; ; ) {
			if (this.is(i, ".", "?.") && this.nameAt(i + 1) !== undefined) {
				if (this.is(i + 2, "(")) return this.is(i + 1, "push", "unshift", "splice", "fill", "set", "add", "copyWithin");
				i += 2;
			} else if (this.is(i, "[")) i = this.mate(i) + 1;
			else return i > at + 1 && this.is(i, "=", "+=", "||=", "&&=", "??=");
		}
	}

	/** Whether `range` is a function written out here, and no text that would be run as code. */
	isFunction(range: Range, depth = 0): boolean {
		return this.choices(range).every(([from, to]) => {
			if (this.is(from, "function") || (this.is(from, "async") && !this.is(from + 1, "."))) return true;
			for (let i = from; i < to; i++) {
				if (this.is(i, "=>")) return true;
				if (this.is(i, "(", "[", "{")) i = this.mate(i);
			}
			const name = to === from + 1 ? this.nameAt(from) : undefined;
			if (name === undefined || depth > DEPTH) return false;
			if (this.#functions.has(name)) return true;
			const { whole, part, isOpen } = this.sourcesOf(name);
			return whole.length > 0 && part.length === 0 && !isOpen && whole.every((each) => this.isFunction(each, depth + 1));
		});
	}

	/** Whether what stands at `at` may run more than once: in a loop or in a function. */
	isRepeated(at: number): boolean {
		for (let i = this.#around[at] ?? -1, from = at; ; from = i, i = this.#around[i]!) {
			for (let j = from - 1; j > i && !this.is(j, ";", "}"); j--) {
				if (this.is(j, "=>", "for", "while", "do")) return true;
				if (this.is(j, ")", "]")) j = this.mate(j);
			}
			if (i < 0) return false;
			// A function's body, a loop's; not that of an `if`.
			if (this.is(i, "{") && (this.is(i - 1, "=>", "do") || (this.is(i - 1, ")") && !this.is(this.mate(i - 1) - 1, "if")))) return true;
		}
	}

	/** What a function is kept as: `go = …`, `go: …`. */
	#nameFor(from: number): string | undefined {
		const at = this.is(from - 1, "async") ? from - 2 : from - 1;
		return this.is(at, "=", ":") ? this.nameAt(at - 1) : undefined;
	}

	#function(from: number): void {
		const named = this.#nameFor(from);
		if (named !== undefined) return this.#parameters(from, named);
		// Given to a call: `list.forEach((x) => …)`, `page.evaluate((x) => …, value)`.
		const start = this.is(from - 1, "async") ? from - 1 : from;
		const open = this.is(start - 1, "(") ? start - 1 : -1;
		const method = open > 0 ? this.nameAt(open - 1) : undefined;
		const receiver: Range | undefined = method !== undefined && this.is(open - 2, ".", "?.") ? [this.chainStart(open - 2), open - 2] : undefined;
		const [, given] = open > 0 ? this.parts(open) : [];
		if (/^(?:forEach|map|flatMap|filter|find|some|every)$/.test(method ?? "") && receiver) this.#parameters(from, undefined, { kind: "part", range: receiver });
		// `page.evaluate((value) => …, value)`, `button.evaluate((itself) => …)`.
		else if (/^evaluate(?:Handle)?$/.test(method ?? "") && receiver) this.#parameters(from, undefined, { kind: "value", range: given ?? receiver });
		else this.#parameters(from, undefined);
	}

	/** Notes where a function's parameters get their values; `at` is their bracket, or the only one. */
	#parameters(at: number, name: string | undefined, first: Source = { kind: "open" }): void {
		const list: readonly Range[] = this.is(at, "(") ? this.parts(at) : [[at, at + 1]];
		list.forEach(([from], place) => {
			const source: Source = name !== undefined ? { kind: "argument", of: name, at: place } : place === 0 ? first : { kind: "open" };
			if (this.is(from, "[", "{")) this.#bind(from, source.kind === "value" ? { kind: "part", range: source.range } : source.kind === "part" ? source : { kind: "open" });
			else if (this.nameAt(from) !== undefined) this.#add(this.nameAt(from)!, source);
			else if (this.is(from, "...")) this.#add(this.nameAt(from + 1) ?? "", { kind: "open" });
		});
	}

	/** Where the chain that ends just before `end` starts: `page.locator("a")` before `.click`. */
	chainStart(end: number): number {
		let i = end - 1;
		while (i >= 0) {
			if (this.is(i, ")", "]")) {
				const open = this.mate(i);
				if (open > i) return i;
				const isCalled = ENDS_VALUE(this.tokens[open - 1] ?? { kind: "mark", value: ";", at: 0, isFirst: false }) && !this.is(open - 1, "}");
				if (!isCalled) return this.is(open - 1, "?.") ? this.chainStart(open - 1) : open;
				i = open - 1;
				if (this.is(i, ")", "]")) continue;
			}
			if (!this.is(i - 1, ".", "?.")) return i;
			i -= 2;
		}
		return 0;
	}

	/** `range` without what changes nothing: `await`, `new`-less brackets around it. */
	bare([from, to]: Range): Range {
		if (this.is(from, "await")) return this.bare([from + 1, to]);
		if (this.is(from, "(") && this.mate(from) === to - 1) return this.bare([from + 1, to - 1]);
		return [from, to];
	}

	/** The expressions `range` may come to: both sides of `a || b`, of `c ? a : b`. */
	choices(range: Range): Range[] {
		const [from, to] = this.bare(range);
		const cuts: number[] = [];
		let question = -1;
		for (let i = from; i < to; i++) {
			if (this.is(i, "||", "??", "&&")) cuts.push(i);
			else if (this.is(i, "?")) question = i;
			else if (this.is(i, ":") && question >= 0) cuts.push(i);
			else if (this.is(i, "=>")) return [[from, to]];
			else if (this.is(i, "(", "[", "{")) i = this.mate(i);
		}
		if (cuts.length === 0 && question < 0) return [[from, to]];
		const starts = [question >= 0 ? question + 1 : from, ...cuts.map((cut) => cut + 1)].filter((start) => start > question);
		return [...new Set(starts)].map((start) => this.bare([start, cuts.find((cut) => cut > start) ?? to]));
	}

	/** `range` as a chain of calls and properties; undefined when it is something else. */
	chain(given: Range): Chain | undefined {
		const [from, to] = this.bare(given);
		const isGroup = this.is(from, "(", "[", "{");
		let i = isGroup ? this.mate(from) + 1 : from + 1;
		const root: Range = [from, i];
		const steps: Step[] = [];
		if (from >= to || (this.tokens[from]!.kind === "mark" && !isGroup) || this.is(from, "new", "async", "function")) return undefined;
		while (i < to) {
			if (this.is(i, ".", "?.") && this.nameAt(i + 1) !== undefined) {
				const name = this.nameAt(i + 1)!;
				i += 2;
				const open = this.is(i, "?.") && this.is(i + 1, "(") ? i + 1 : i;
				if (this.is(open, "(")) {
					steps.push({ name, args: this.parts(open) });
					i = this.mate(open) + 1;
				} else steps.push({ name });
			} else if (this.is(i, "[") || (this.is(i, "?.") && this.is(i + 1, "["))) {
				const open = this.is(i, "[") ? i : i + 1;
				steps.push({ index: [open + 1, this.mate(open)] });
				i = this.mate(open) + 1;
			} else if (this.is(i, "(")) {
				steps.push({ name: "", args: this.parts(i) });
				i = this.mate(i) + 1;
			} else return undefined;
		}
		return { root, steps };
	}

	/** Where `name` gets its value: ranges, or `isOpen` when some of it can't be told. */
	sourcesOf(name: string): { readonly whole: readonly Range[]; readonly part: readonly Range[]; readonly isOpen: boolean } {
		const whole: Range[] = [];
		const part: Range[] = [];
		let isOpen = !this.#sources.has(name);
		for (const source of this.#sources.get(name) ?? []) {
			if (source.kind === "open") isOpen = true;
			else if (source.kind === "value") whole.push(source.range);
			else if (source.kind === "part") part.push(source.range);
			else if (source.kind === "argument") {
				const calls = this.#calls.get(source.of) ?? [];
				// Handed on, `list.map(go)`, something else calls it too.
				if (calls.length === 0 || calls.length >= VALUES_MAX || this.#handedOn.has(source.of)) isOpen = true;
				for (const args of calls) {
					if (args.some(([from]) => this.is(from, "..."))) isOpen = true;
					const given = args[source.at];
					if (given !== undefined) whole.push(given);
				}
			}
		}
		return { whole, part, isOpen };
	}

	/** One more step of work; false once a call took too much. */
	spend = (): boolean => ++this.#work < WORK;

	/** The texts `range` may stand for. */
	valuesOf(range: Range, depth = 0): Values {
		if (depth > DEPTH || !this.spend()) return OPEN;
		const all = this.choices(range).map((each) => this.#sum(each, depth));
		const values = [...new Set(all.flatMap(({ values }) => values))];
		return values.length > VALUES_MAX ? OPEN : { values, isOpen: all.some(({ isOpen }) => isOpen) };
	}

	#sum([from, to]: Range, depth: number): Values {
		const cuts: number[] = [];
		for (let i = from; i < to; i++) {
			if (this.is(i, "+") && i > from) cuts.push(i);
			else if (this.is(i, "(", "[", "{")) i = this.mate(i);
		}
		if (cuts.length === 0) return this.#single([from, to], depth);
		let values = [""];
		let isOpen = false;
		[from, ...cuts.map((cut) => cut + 1)].forEach((start, at) => {
			const next = this.valuesOf([start, cuts[at] ?? to], depth + 1);
			isOpen ||= next.isOpen;
			// What is known of it stays: the host of `"https://a.b/" + id`.
			values = values.flatMap((each) => (next.values.length === 0 ? [""] : next.values).map((more) => each + more)).slice(0, VALUES_MAX + 1);
		});
		return { values, isOpen: isOpen || values.length > VALUES_MAX };
	}

	#single(range: Range, depth: number): Values {
		const [from, to] = range;
		const token = this.tokens[from];
		if (to === from + 1 && token !== undefined) {
			if (token.kind === "text" || token.kind === "number") return { values: [token.value], isOpen: false };
			if (token.kind === "name") return this.#named(token.value, depth);
			return OPEN;
		}
		const chain = this.chain(range);
		// `row.label`, `list[2]`: some part of what it is in.
		if (chain === undefined || chain.steps.some(({ args, name }) => args !== undefined || name === "length")) return OPEN;
		return this.#partsOf(chain.root, depth + 1);
	}

	#named(name: string, depth: number): Values {
		const { whole, part, isOpen } = this.sourcesOf(name);
		const all = [...whole.map((each) => this.valuesOf(each, depth + 1)), ...part.map((each) => this.#partsOf(each, depth + 1))];
		return { values: all.flatMap(({ values }) => values), isOpen: isOpen || all.some((each) => each.isOpen) };
	}

	/** Every text in a list or an object that is written out, however deep, with its keys. */
	#partsOf(given: Range, depth: number): Values {
		if (depth > DEPTH || !this.spend()) return OPEN;
		const [from, to] = this.bare(given);
		if (this.is(from, "[", "{") && this.mate(from) === to - 1) {
			const all: Values[] = [];
			for (let i = from + 1; i < to - 1; i++) {
				const name = this.nameAt(i);
				if (this.tokens[i]!.kind === "text" || this.tokens[i]!.kind === "number") all.push({ values: [this.tokens[i]!.value], isOpen: false });
				else if (name !== undefined) all.push(this.is(i + 1, ":") ? { values: [name], isOpen: false } : /^(?:true|false|null|undefined)$/.test(name) ? { values: [], isOpen: false } : this.#named(name, depth + 1));
				else if (this.is(i, "(", "=>", "...") || this.tokens[i]!.kind === "pattern") return OPEN;
			}
			return { values: all.flatMap(({ values }) => values), isOpen: all.some(({ isOpen }) => isOpen) };
		}
		const chain = this.chain([from, to]);
		if (chain === undefined) return OPEN;
		const [step] = chain.steps;
		if (this.is(chain.root[0], "Object") && chain.steps.length === 1 && /^(?:entries|keys|values)$/.test(step!.name ?? "") && step!.args?.length === 1) return this.#partsOf(step!.args[0]!, depth + 1);
		if (chain.steps.some(({ args, name }) => args !== undefined && !/^(?:entries|slice|reverse|values)$/.test(name ?? ""))) return OPEN;
		if (chain.steps.length > 0) return this.#partsOf(chain.root, depth + 1);
		const name = this.nameAt(from);
		if (name === undefined || to !== from + 1 || this.isChanged(name)) return OPEN;
		const { whole, part, isOpen } = this.sourcesOf(name);
		const all = [...whole, ...part].map((each) => this.#partsOf(each, depth + 1));
		return { values: all.flatMap(({ values }) => values), isOpen: isOpen || all.some((each) => each.isOpen) };
	}
}
