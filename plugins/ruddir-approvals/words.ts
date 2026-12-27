// A shell command as the programs it runs, each with its words and what it reads on its standard input, as far as the
// text says: quotes, here-documents, pipes, redirections, `$(…)`, and variables set in the command itself. Pure, and it
// runs nothing. A variable set elsewhere stays as `$NAME`, a command's output as `$(…)`: `isOpen` finds both.

export type Simple = {
	readonly words: readonly string[];
	/** What it reads on standard input, when the command gives it; else undefined. */
	readonly input: string | undefined;
	/** Whether it reads a pipe, a file or a text, also when `input` can't say what. */
	readonly fed: boolean;
	/** Whether what it prints goes on into a command, a pipe or a file. */
	readonly taken: boolean;
	/** The variables set by then, and `cd` once it changed the folder. */
	readonly vars: Vars;
	readonly moved: boolean;
};

export type Vars = ReadonlyMap<string, readonly string[]>;

/** What an outer command hands to the one it runs. */
export type Around = { readonly vars?: Vars; readonly moved?: boolean; readonly input?: string | undefined; readonly fed?: boolean; readonly taken?: boolean };

/** Whether part of `text` is only known when it runs. */
export const isOpen = (text: string): boolean => /\$[\w({@*]/.test(text);

/** A here-document's start: `<<E`, `<<-'E'`. */
const DOCUMENT = /^<<-?\s*(["'\\]?)([\w.-]+)\1?/;

/** Where the text of a here-document ending in `mark` stops in `text`, and where the line after it starts. */
function documentEnd(text: string, mark: string): { readonly stop: number; readonly next: number } {
	const close = new RegExp(`^[\\t ]*${mark.replaceAll(".", "\\.")}[ \\t]*$`, "m").exec(text);
	return close ? { stop: close.index, next: close.index + close[0].length } : { stop: text.length, next: text.length };
}

/** The place of the `'` that ends the text starting at `at`, -1 without one. In `$'…'` (`escapes`) a `\'` doesn't end it. */
function singleEnd(text: string, at: number, escapes: boolean): number {
	let i = text.indexOf("'", at);
	if (escapes) for (i = at; i < text.length && text[i] !== "'"; i++) if (text[i] === "\\") i++;
	return i < text.length ? i : -1;
}

/** The place of the `"` that ends the text starting at `at`. */
function doubleEnd(text: string, at: number): number {
	let i = at;
	while (i < text.length && text[i] !== '"') {
		if (text[i] === "\\") i += 2;
		else if (text.startsWith("$(", i)) i = closeAt(text, i + 2);
		else i++;
	}
	return i;
}

/** The place after the `)` that closes the bracket opened just before `at`. */
function closeAt(text: string, at: number): number {
	let depth = 1;
	// In a sum, `$((1 << 3))`, `<<` starts no here-document.
	const isSum = text.startsWith("$((", at - 2);
	for (let i = at; i < text.length; i++) {
		const char = text[i];
		if (char === "\\") i++;
		else if (text.startsWith("$((", i)) i = closeAt(text, i + 2) - 1;
		else if (char === "$" && text[i + 1] === "'") i = Math.max(i + 1, singleEnd(text, i + 2, true));
		else if (char === "'") i = Math.max(i, singleEnd(text, i + 1, false));
		else if (char === '"') i = doubleEnd(text, i + 1);
		else if (!isSum && char === "<" && text[i + 1] === "<" && text[i + 2] !== "<") {
			const mark = DOCUMENT.exec(text.slice(i, i + 100));
			const line = text.indexOf("\n", i);
			if (mark && line >= 0) i = line + documentEnd(text.slice(line + 1), mark[2]!).next;
		} else if (char === "(") depth++;
		else if (char === ")" && --depth === 0) return i + 1;
	}
	return text.length;
}

/** The value of the variable that `text` names at `at` (a `$`): its words, or undefined when it isn't known. */
function variableAt(text: string, at: number, vars: Vars): { readonly end: number; readonly values?: readonly string[] } | undefined {
	const plain = /^\$([A-Za-z_]\w*)/.exec(text.slice(at, at + 200));
	if (plain) return { end: at + plain[0].length, ...known(vars.get(plain[1]!)) };
	const braced = /^\$\{([A-Za-z_]\w*)(\[[@*]\])?([^{}]*)\}/.exec(text.slice(at, at + 2000));
	if (!braced) return undefined;
	const [whole, name = "", all, change = ""] = braced;
	const end = at + whole.length;
	const values = vars.get(name);
	if (change === "") return { end, ...known(values && (all ? values : values.slice(0, 1))) };
	const fallback = /^:?[-=]([\s\S]*)$/.exec(change);
	if (fallback) return { end, values: values ?? [unquoted(fallback[1]!)] };
	const cut = /^(%%?|##?)([^*?[\]]+)$/.exec(change);
	if (!cut || values === undefined) return { end };
	const [value = ""] = values;
	const part = unquoted(cut[2]!);
	if (cut[1]!.startsWith("%")) return { end, values: [value.endsWith(part) ? value.slice(0, value.length - part.length) : value] };
	return { end, values: [value.startsWith(part) ? value.slice(part.length) : value] };
}

const known = (values: readonly string[] | undefined) => (values === undefined ? {} : { values });
const unquoted = (text: string) => text.replace(/^(["'])([\s\S]*)\1$/, "$2");

/** `text` with the variables that are known put in; what stands in `$(…)` and backticks is handed to `run`. */
function filled(text: string, vars: Vars, run: (inner: string) => readonly Simple[]): string {
	let out = "";
	for (let i = 0; i < text.length; i++) {
		if (text.startsWith("$((", i)) {
			const end = closeAt(text, i + 2);
			out += "$(…)";
			i = end - 1;
		} else if (text.startsWith("$(", i)) {
			const end = closeAt(text, i + 2);
			const [only, ...others] = run(text.slice(i + 2, end - 1));
			// `$(cat <<E …)` is the here-document's text.
			const isText = others.length === 0 && only?.words.join(" ") === "cat";
			out += (isText ? only?.input?.replace(/\n+$/, "") : undefined) ?? "$(…)";
			i = end - 1;
		} else if (text[i] === "`") {
			const close = text.indexOf("`", i + 1);
			const end = close < 0 ? text.length : close;
			run(text.slice(i + 1, end));
			out += "$(…)";
			i = end;
		} else if (text[i] === "\\" && '"\\$`\n'.includes(text[i + 1] ?? "")) {
			out += text[++i] === "\n" ? "" : text[i];
		} else {
			const found = text[i] === "$" ? variableAt(text, i, vars) : undefined;
			out += found === undefined ? text[i] : (found.values?.join(" ") ?? text.slice(i, found.end));
			if (found) i = found.end - 1;
		}
	}
	return out;
}

type Draft = { words: string[]; input: string | undefined; fed: boolean; taken: boolean };

/** What `simple` prints, when it only passes text on. */
function printed({ words, input }: Pick<Draft, "words" | "input">): string | undefined {
	const [name = "", ...rest] = words;
	if (name === "echo" || name === "printf") return rest.filter((word) => !/^-[neE]+$/.test(word)).join(" ").replaceAll("\\n", "\n");
	return /^(?:cat|tee|sed|tr|envsubst|head|tail|grep|jq)$/.test(name) ? input : undefined;
}

/** The programs `command` runs, in order. */
export function programsOf(command: string, around: Around = {}): Simple[] {
	const found: Simple[] = [];
	const vars = new Map(around.vars ?? []);
	let moved = around.moved ?? false;
	let word: string | undefined;
	/** What the next word is for: a program's words, nothing (a redirection's file), or its input (`<<<`). */
	let next: "word" | "file" | "input" = "word";
	let list: { readonly name: string; readonly values: string[] } | undefined;
	const waiting: { readonly mark: string; readonly raw: boolean; readonly to: Draft }[] = [];
	const late: Draft[] = [];
	const draft = (input: string | undefined, fed = false): Draft => ({ words: [], input, fed, taken: around.taken ?? false });
	let current = draft(around.input, around.fed);
	const run = (inner: string) => {
		const ran = programsOf(inner, { vars, moved, taken: true });
		found.push(...ran);
		return ran;
	};
	const assign = (text: string): boolean => {
		// `X[0]=…` changes `$X` too, to something this doesn't follow.
		const [, entry] = /^([A-Za-z_]\w*)\[[^=]*\]\+?=/.exec(text) ?? [];
		if (entry !== undefined) return vars.delete(entry) || true;
		const [, name, more, value = ""] = /^([A-Za-z_]\w*)(\+?)=([\s\S]*)$/.exec(text) ?? [];
		if (name === undefined) return false;
		vars.set(name, [(more ? (vars.get(name)?.join(" ") ?? "") : "") + value]);
		return true;
	};
	const add = (text: string) => {
		if (next === "file") next = "word";
		else if (next === "input") {
			current.input = text;
			next = "word";
		} else if (list) list.values.push(text);
		else if (!(current.words.length === 0 && assign(text))) current.words.push(text);
	};
	const endWord = () => {
		if (word !== undefined) add(word);
		word = undefined;
	};
	const finish = (one: Draft) => {
		const [name, ...rest] = one.words;
		if (name === undefined) return;
		if (/^(?:export|local|declare|readonly|typeset)$/.test(name)) rest.forEach(assign);
		// What these set isn't written here.
		if (name === "unset" || name === "read" || name === "for" || name === "mapfile" || name === "readarray" || name === "select")
			for (const each of name === "for" || name === "select" ? rest.slice(0, 1) : rest) vars.delete(each);
		if (name === "printf") for (const [at, each] of rest.entries()) if (/^-v/.test(each)) vars.delete((each.slice(2) || rest[at + 1]) ?? "");
		// Every one it may have: whether and when an `alias` line runs isn't followed.
		if (name === "alias")
			for (const each of rest) {
				const [, short, text = ""] = /^([^=]+)=([\s\S]*)$/.exec(each) ?? [];
				const others = vars.get(`alias ${short}`) ?? [];
				if (short !== undefined && !others.includes(text)) vars.set(`alias ${short}`, [...others, text]);
			}
		if (name === "cd" || name === "pushd") moved = true;
		found.push({ words: one.words, input: one.input, fed: one.fed || one.input !== undefined, taken: one.taken, vars: new Map(vars), moved });
	};
	const end = (pipe = false) => {
		endWord();
		next = "word";
		const one = current;
		if (pipe) one.taken = true;
		// The text of a here-document comes after this line: what the line runs is finished then.
		if (waiting.length > 0) late.push(one);
		else finish(one);
		current = pipe ? draft(printed(one), true) : draft(around.input, around.fed);
		if (pipe && late.at(-1) === one) feeds.set(one, current);
	};
	/** Which program reads what the first prints, once its here-document is read. */
	const feeds = new Map<Draft, Draft>();
	const readDocuments = (from: number): number => {
		let at = from;
		for (const { mark, raw, to } of waiting.splice(0)) {
			const rest = command.slice(at + 1);
			const { stop, next: after } = documentEnd(rest, mark);
			const text = rest.slice(0, stop);
			to.input = raw ? text : filled(text, vars, run);
			at += after;
		}
		for (const one of late.splice(0)) {
			const reader = feeds.get(one);
			if (reader) reader.input ??= printed(one);
			feeds.delete(one);
			finish(one);
		}
		return at;
	};

	for (let i = 0; i < command.length; i++) {
		const char = command[i]!;
		if (char === "\\") {
			if (command[i + 1] !== "\n") word = (word ?? "") + (command[i + 1] ?? "");
			i++;
		} else if (char === "'" || (char === "$" && command[i + 1] === "'")) {
			const from = char === "$" ? i + 2 : i + 1;
			const close = singleEnd(command, from, char === "$");
			const stop = close < 0 ? command.length : close;
			word = (word ?? "") + command.slice(from, stop);
			i = stop;
		} else if (char === '"') {
			const stop = doubleEnd(command, i + 1);
			const inside = command.slice(i + 1, stop);
			i = stop;
			// `"${list[@]}"` is one word for each entry.
			const whole = /^\$\{\w+\[@\]\}$/.test(inside) && word === undefined ? variableAt(inside, 0, vars)?.values : undefined;
			if (whole) for (const each of whole) add(each);
			else word = (word ?? "") + filled(inside, vars, run);
		} else if (command.startsWith("<<<", i)) {
			endWord();
			next = "input";
			i += 2;
		} else if (command.startsWith("<<", i)) {
			const mark = DOCUMENT.exec(command.slice(i, i + 100));
			if (!mark) continue;
			endWord();
			waiting.push({ mark: mark[2]!, raw: mark[1] !== "", to: current });
			i += mark[0].length - 1;
		} else if ((char === "<" || char === ">") && command[i + 1] === "(") {
			const stop = closeAt(command, i + 2);
			run(command.slice(i + 2, stop - 1));
			word = `${word ?? ""}/dev/fd/63`;
			i = stop - 1;
		} else if (char === "<" || char === ">") {
			const from = word !== undefined && /^\d+$/.test(word) ? word : "";
			if (from !== "") word = undefined;
			endWord();
			const sign = /^(?:<>|>>|>\||[<>]&(?:\d+-?|-)?|[<>])/.exec(command.slice(i, i + 12))![0];
			next = /[\d-]$/.test(sign) ? "word" : "file";
			if (char === "<") current.fed = true;
			else if (!sign.includes("&") && /^1?$/.test(from)) current.taken = true;
			i += sign.length - 1;
		} else if (char === "&" && command[i + 1] === ">") endWord();
		else if (char === "\n") {
			end();
			i = readDocuments(i);
		} else if (char === "#" && word === undefined) {
			const line = command.indexOf("\n", i);
			i = (line < 0 ? command.length : line) - 1;
		} else if (char === "$" || char === "`") {
			const paren = command.startsWith("$(", i);
			const close = command.indexOf("`", i + 1);
			const variable = char === "$" && !paren ? variableAt(command, i, vars) : undefined;
			const stop = paren ? closeAt(command, i + 2) : char === "`" ? (close < 0 ? command.length : close + 1) : (variable?.end ?? i + 1);
			const text = filled(command.slice(i, stop), vars, run);
			i = stop - 1;
			// A known value outside quotes falls apart into words.
			const parts = variable?.values && list === undefined && !/^\w+\+?=/.test(word ?? "") ? text.split(/\s+/) : [text];
			parts.forEach((part, at) => {
				if (at > 0) endWord();
				if (part !== "") word = (word ?? "") + part;
			});
		} else if (char === "(" && word !== undefined && /^[A-Za-z_]\w*\+?=$/.test(word)) {
			list = { name: word.replace(/\+?=$/, ""), values: word.endsWith("+=") ? [...(vars.get(word.slice(0, -2)) ?? [])] : [] };
			word = undefined;
		} else if (char === ")" && list) {
			endWord();
			vars.set(list.name, list.values);
			list = undefined;
		} else if (";|&()".includes(char) || ((char === "{" || char === "}") && word === undefined && /^$|[\s;&|)]/.test(command[i + 1] ?? ""))) {
			if (list) continue;
			const pipe = char === "|" && command[i + 1] !== "|" && command[i - 1] !== "|";
			end(pipe);
			if (pipe && command[i + 1] === "&") i++;
		} else if (/\s/.test(char)) endWord();
		else word = (word ?? "") + char;
	}
	end();
	readDocuments(command.length);
	return found;
}
