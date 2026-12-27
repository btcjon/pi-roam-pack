// OpenUI Lang to an A2UI surface. A program is a list of `name = expression` lines; `$name` lines are the data model.
//
//   $rows = [["API", "ok"]]
//   root = Column([title, Table(["Service", "State"], $rows)])
//   title = Text("Services", "h2")
//
// A parser of its own, not `@openuidev/lang-core` (README, "Why no OpenUI package"): it takes what A2UI can say
// (calls, literals, references, `$bindings`, text joined with `+`, `@Each`) and names whatever it can't.

import { ALIASES, ENTRIES, specOf } from "./catalog.ts";
import { type Component, isObject, type Json, type JsonObject, type Surface } from "./model.ts";
import { pointerOf } from "./pointer.ts";

type Token = {
	readonly kind: "text" | "number" | "name" | "data" | "at" | "mark";
	readonly text: string;
	readonly at: number;
	readonly line: boolean;
};

type Node =
	| { readonly kind: "value"; readonly value: null | boolean | number | string }
	| { readonly kind: "list"; readonly items: readonly Node[] }
	| { readonly kind: "object"; readonly entries: readonly (readonly [string, Node])[] }
	| { readonly kind: "call"; readonly name: string; readonly args: readonly Node[]; readonly at: number }
	| {
			readonly kind: "name";
			readonly name: string;
			readonly path: readonly string[];
			readonly data: boolean;
			readonly at: number;
	  }
	| { readonly kind: "join"; readonly parts: readonly Node[] };

export type Parsed = { readonly surface: Surface | undefined; readonly errors: readonly string[] };

class SyntaxProblem extends Error {
	readonly at: number;
	constructor(message: string, at: number) {
		super(message);
		this.at = at;
	}
}

const TOKEN =
	/(\s+|\/\/[^\n]*|#[^\n]*)|("(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*')|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(\$[A-Za-z_]\w*)|(@[A-Za-z]\w*)|([A-Za-z_]\w*)|(==|!=|<=|>=|&&|\|\||[=()[\]{},:.+?<>!*/%-])/y;

function tokensOf(source: string): Token[] {
	const tokens: Token[] = [];
	let line = true;
	TOKEN.lastIndex = 0;
	while (TOKEN.lastIndex < source.length) {
		const at = TOKEN.lastIndex;
		const found = TOKEN.exec(source);
		if (found === null) {
			throw new SyntaxProblem(
				/["']/.test(source[at]!) ? "a text is never closed" : `"${source[at]}" is not OpenUI Lang`,
				at,
			);
		}
		const [text, space, string, number, data, call, name] = found;
		if (space !== undefined) {
			line ||= space.includes("\n");
			continue;
		}
		const kind =
			string !== undefined
				? "text"
				: number !== undefined
					? "number"
					: data !== undefined
						? "data"
						: call !== undefined
							? "at"
							: name !== undefined
								? "name"
								: "mark";
		tokens.push({ kind, text, at, line });
		line = false;
	}
	return tokens;
}

/** The statements of `tokens`: a new one starts where a line starts with `name =`. */
function statementsOf(tokens: readonly Token[]): Token[][] {
	const statements: Token[][] = [];
	for (const [index, token] of tokens.entries()) {
		const starts = token.line && (token.kind === "name" || token.kind === "data") && tokens[index + 1]?.text === "=";
		if (starts || statements.length === 0) statements.push([]);
		statements.at(-1)!.push(token);
	}
	return statements;
}

/** Reads one expression of a statement's tokens. */
class Reader {
	readonly #tokens: readonly Token[];
	readonly #end: number;
	#next = 0;

	constructor(tokens: readonly Token[], end: number) {
		this.#tokens = tokens;
		this.#end = end;
	}

	whole(): Node {
		const node = this.#joined();
		const left = this.#tokens[this.#next];
		if (left !== undefined) throw new SyntaxProblem(unexpected(left.text), left.at);
		return node;
	}

	#joined(): Node {
		const parts = [this.#one()];
		while (this.#take("+")) parts.push(this.#one());
		return parts.length === 1 ? parts[0]! : { kind: "join", parts };
	}

	#one(): Node {
		const token = this.#tokens[this.#next++];
		if (token === undefined) throw new SyntaxProblem("the statement stops too early", this.#end);
		if (token.kind === "text") return { kind: "value", value: textOf(token) };
		if (token.kind === "number") return { kind: "value", value: Number(token.text) };
		if (token.kind === "data")
			return { kind: "name", name: token.text.slice(1), path: this.#path(), data: true, at: token.at };
		if (token.text === "[") return { kind: "list", items: this.#until("]", () => this.#joined()) };
		if (token.text === "{") return { kind: "object", entries: this.#until("}", () => this.#entry()) };
		if (token.text === "(") {
			const inner = this.#joined();
			this.#expect(")");
			return inner;
		}
		if (token.kind === "at" || token.kind === "name") {
			if (this.#take("("))
				return { kind: "call", name: token.text, args: this.#until(")", () => this.#joined()), at: token.at };
			if (token.text === "true" || token.text === "false") return { kind: "value", value: token.text === "true" };
			if (token.text === "null") return { kind: "value", value: null };
			if (token.kind === "name")
				return { kind: "name", name: token.text, path: this.#path(), data: false, at: token.at };
		}
		throw new SyntaxProblem(unexpected(token.text), token.at);
	}

	#path(): string[] {
		const path: string[] = [];
		while (true) {
			if (this.#take(".")) {
				path.push(this.#key());
			} else if (this.#tokens[this.#next]?.text === "[" && this.#tokens[this.#next + 1]?.kind === "number") {
				path.push(this.#tokens[this.#next + 1]!.text);
				this.#next += 2;
				this.#expect("]");
			} else return path;
		}
	}

	#key(): string {
		const token = this.#tokens[this.#next++];
		if (token?.kind === "name" || token?.kind === "number") return token.text;
		if (token?.kind === "text") return textOf(token);
		throw new SyntaxProblem("a name is missing here", token?.at ?? this.#end);
	}

	#entry(): readonly [string, Node] {
		const key = this.#key();
		this.#expect(":");
		return [key, this.#joined()];
	}

	#until<T>(close: string, read: () => T): T[] {
		const items: T[] = [];
		while (!this.#take(close)) {
			items.push(read());
			if (this.#take(close)) break;
			this.#expect(",");
		}
		return items;
	}

	#take(text: string): boolean {
		const token = this.#tokens[this.#next];
		if (token?.kind !== "mark" || token.text !== text) return false;
		this.#next += 1;
		return true;
	}

	#expect(text: string): void {
		if (this.#take(text)) return;
		const token = this.#tokens[this.#next];
		throw new SyntaxProblem(
			token === undefined ? `"${text}" is missing at the end` : unexpected(token.text, text),
			token?.at ?? this.#end,
		);
	}
}

function unexpected(text: string, wanted?: string): string {
	if (/^(==|!=|<=|>=|&&|\|\||[?<>!*/%-])$/.test(text))
		return `"${text}": no comparisons, conditions or arithmetic; work it out first and write the result`;
	return wanted === undefined ? `"${text}" doesn't belong here` : `"${wanted}" is missing before "${text}"`;
}

function textOf({ text, at }: Token): string {
	const inner = text.slice(1, -1);
	const json = text.startsWith("'") ? inner.replaceAll("\\'", "'").replace(/(?<!\\)"/g, '\\"') : inner;
	try {
		return JSON.parse(`"${json.replaceAll("\n", "\\n").replaceAll("\r", "").replaceAll("\t", "\\t")}"`) as string;
	} catch {
		throw new SyntaxProblem("a text has a wrong escape", at);
	}
}

/** Reads `source`: what of it can be drawn, and everything wrong with it. */
export function parseOpenUi(source: string): Parsed {
	const errors: string[] = [];
	const lineOf = (at: number) => source.slice(0, at).split("\n").length;
	const nodes = new Map<string, Node>();
	const data = new Map<string, Node>();
	const wrong = (error: unknown) => {
		if (!(error instanceof SyntaxProblem)) throw error;
		errors.push(`line ${lineOf(error.at)}: ${error.message}`);
	};
	let tokens: Token[];
	try {
		tokens = tokensOf(source);
	} catch (error) {
		// Written up to an open text: what came before it still reads.
		wrong(error);
		tokens = tokensOf(source.slice(0, Math.max(0, source.lastIndexOf("\n", (error as SyntaxProblem).at) + 1)));
	}
	for (const statement of statementsOf(tokens)) {
		const [name, mark, ...expression] = statement;
		try {
			if (mark?.text !== "=" || (name!.kind !== "name" && name!.kind !== "data"))
				throw new SyntaxProblem("a statement is `name = Component(…)` or `$name = data`", name!.at);
			const last = statement.at(-1)!;
			const node = new Reader(expression, last.at + last.text.length).whole();
			if (name!.kind === "data") data.set(name!.text.slice(1), node);
			else nodes.set(name!.text, node);
		} catch (error) {
			wrong(error);
		}
	}
	const lowering = new Lowering(nodes, (message, at) =>
		errors.push(at === undefined ? message : `line ${lineOf(at)}: ${message}`),
	);
	const surface = lowering.surface(data);
	if (surface === undefined && errors.length === 0) errors.push("no `root = Column([…])` statement");
	return { surface, errors };
}

type Scope = { readonly name: string } | undefined;

/** Turns the statements into A2UI's flat components, each named after its statement. */
class Lowering {
	readonly #nodes: ReadonlyMap<string, Node>;
	readonly #wrong: (message: string, at?: number) => void;
	readonly #components: Component[] = [];
	readonly #done = new Map<string, string | undefined>();
	readonly #taken: Set<string>;
	#inputs = false;

	constructor(nodes: ReadonlyMap<string, Node>, wrong: (message: string, at?: number) => void) {
		this.#nodes = nodes;
		this.#wrong = wrong;
		this.#taken = new Set(nodes.keys());
	}

	surface(data: ReadonlyMap<string, Node>): Surface | undefined {
		const model: JsonObject = {};
		for (const [name, node] of data) model[name] = this.#value(node, name, undefined) ?? null;
		if (!this.#nodes.has("root")) return undefined;
		if (this.#statement("root", undefined) === undefined) return undefined;
		// A button beside fields sends what was filled in, as OpenUI's own runtime does.
		if (this.#inputs) for (const each of this.#components) if (each.component === "Button") each.submit ??= true;
		return { components: this.#components, data: model };
	}

	/** The id of statement `name`'s component; `undefined`: it isn't one (yet). */
	#statement(name: string, scope: Scope): string | undefined {
		if (this.#done.has(name)) return this.#done.get(name);
		this.#done.set(name, undefined);
		const node = this.#nodes.get(name);
		const id = node?.kind === "call" ? this.#component(node, name, scope) : undefined;
		if (id === undefined && node?.kind !== "call") this.#wrong(`${name} is no component`);
		this.#done.set(name, id);
		return id;
	}

	#component(node: Extract<Node, { kind: "call" }>, id: string, scope: Scope): string | undefined {
		const name = Object.hasOwn(ALIASES, node.name) ? ALIASES[node.name]! : node.name;
		const spec = specOf(name);
		if (spec === undefined || name === "Fallback") {
			this.#wrong(`there is no component ${node.name}`, node.at);
			return undefined;
		}
		if (spec.input) this.#inputs = true;
		const component: Component = { id, component: name };
		this.#components.push(component);
		if (node.args.length > spec.props.length)
			this.#wrong(
				`${name} takes at most ${spec.props.length} arguments (${spec.props.map((prop) => prop.name).join(", ")})`,
				node.at,
			);
		for (const [index, arg] of node.args.slice(0, spec.props.length).entries()) {
			const prop = spec.props[index]!;
			const value =
				prop.type === "children"
					? this.#children(arg, id, scope)
					: prop.type === "childLists"
						? this.#childLists(arg, id, scope)
						: prop.type === "child"
							? this.#child(arg, id, scope)
							: prop.type === "action"
								? this.#action(arg, id, scope)
								: this.#value(arg, id, scope);
			if (value !== undefined && value !== null) component[prop.name] = value;
		}
		// `List([Row(…), Row(…)])`: parts, not lines of text.
		if (
			name === "List" &&
			Array.isArray(component.items) &&
			component.items.length > 0 &&
			component.items.every((item) => isObject(item) && typeof item.child === "string")
		) {
			component.children = component.items.map((item) => (item as { child: string }).child);
			delete component.items;
		}
		if (name === "List" && isObject(component.items) && "componentId" in component.items) {
			component.children = component.items;
			delete component.items;
		}
		return id;
	}

	#child(node: Node, owner: string, scope: Scope): string | undefined {
		if (node.kind === "call" && !node.name.startsWith("@")) return this.#component(node, this.#idFor(owner), scope);
		if (node.kind === "value" && typeof node.value === "string") {
			const id = this.#idFor(owner);
			this.#components.push({ id, component: "Text", text: node.value });
			return id;
		}
		if (node.kind === "name" && !node.data && node.path.length === 0) {
			if (this.#nodes.has(node.name)) return this.#statement(node.name, scope);
			this.#wrong(`${node.name} is used but never written`, node.at);
			return undefined;
		}
		if (node.kind === "value" && node.value === null) return undefined;
		this.#wrong(`${owner}: a component belongs here`, "at" in node ? node.at : undefined);
		return undefined;
	}

	#children(node: Node, owner: string, scope: Scope): Json | undefined {
		if (node.kind === "call" && node.name === "@Each") return this.#each(node, owner);
		if (node.kind === "name" && !node.data && this.#nodes.get(node.name)?.kind === "list")
			return this.#children(this.#nodes.get(node.name)!, owner, scope);
		const items = node.kind === "list" ? node.items : [node];
		return items.flatMap((item) => this.#child(item, owner, scope) ?? []);
	}

	#childLists(node: Node, owner: string, scope: Scope): Json | undefined {
		if (node.kind !== "list") return this.#value(node, owner, scope);
		return node.items.map((item) => (item.kind === "value" ? null : (this.#children(item, owner, scope) ?? null)));
	}

	/** `@Each($rows, "row", Part(row.name))`: A2UI's template, drawn once per item. */
	#each(node: Extract<Node, { kind: "call" }>, owner: string): Json | undefined {
		const [list, name, part] = node.args;
		if (
			list?.kind !== "name" ||
			!list.data ||
			name?.kind !== "value" ||
			typeof name.value !== "string" ||
			part === undefined
		) {
			this.#wrong('@Each takes ($list, "name", Component(name.field))', node.at);
			return undefined;
		}
		const componentId = this.#child(part, owner, { name: name.value });
		return componentId === undefined ? undefined : { componentId, path: pointerOf([list.name, ...list.path]) };
	}

	#action(node: Node, owner: string, scope: Scope): Json | undefined {
		if (node.kind === "call" && node.name === "Action") {
			const steps = node.args[0]?.kind === "list" ? node.args[0].items : node.args;
			if (steps.length === 1) return this.#action(steps[0]!, owner, scope);
			this.#wrong("Action takes one step here", node.at);
			return undefined;
		}
		if (node.kind === "call" && (node.name === "@ToAssistant" || node.name === "@OpenUrl") && node.args.length > 0) {
			const said = this.#value(node.args[0]!, owner, scope) ?? "";
			return node.name === "@OpenUrl"
				? { functionCall: { "@call": "openUrl", args: { url: said } } }
				: { event: { name: "message", userMessage: said } };
		}
		if (node.kind === "call") {
			this.#wrong(
				`${node.name} is no action here; write the action's name, @ToAssistant("…") or @OpenUrl("…")`,
				node.at,
			);
			return undefined;
		}
		const name = this.#value(node, owner, scope);
		return typeof name === "string" ? { event: { name } } : (name ?? undefined);
	}

	#value(node: Node, owner: string, scope: Scope): Json | undefined {
		switch (node.kind) {
			case "value":
				return node.value;
			case "list":
				return node.items.map((item) => this.#value(item, owner, scope) ?? null);
			case "object":
				return Object.fromEntries(
					node.entries.map(([key, value]) => [
						key,
						(key === "children" ? this.#children(value, owner, scope) : this.#value(value, owner, scope)) ?? null,
					]),
				);
			case "join":
				return this.#text(node.parts, owner, scope);
			case "name":
				return this.#named(node, owner, scope);
			case "call": {
				const fields = Object.hasOwn(ENTRIES, node.name) ? ENTRIES[node.name] : undefined;
				if (fields !== undefined)
					return Object.fromEntries(
						node.args
							.slice(0, fields.length)
							.map((arg, index) => [
								fields[index]!,
								(fields[index] === "children"
									? this.#children(arg, owner, scope)
									: this.#value(arg, owner, scope)) ?? null,
							]),
					);
				if (node.name === "@Each") return this.#each(node, owner);
				if (node.name.startsWith("@")) {
					this.#wrong(`${node.name} is not supported`, node.at);
					return undefined;
				}
				const child = this.#child(node, owner, scope);
				return child === undefined ? undefined : { child };
			}
		}
	}

	#named(node: Extract<Node, { kind: "name" }>, owner: string, scope: Scope): Json | undefined {
		if (node.data) return { "@path": pointerOf([node.name, ...node.path]) };
		if (scope?.name === node.name) return { "@path": node.path.length === 0 ? "." : pointerOf(node.path).slice(1) };
		const written = this.#nodes.get(node.name);
		if (written === undefined || node.path.length > 0) {
			this.#wrong(`${[node.name, ...node.path].join(".")} is used but never written`, node.at);
			return undefined;
		}
		if (written.kind === "call" && !Object.hasOwn(ENTRIES, written.name)) {
			const child = this.#statement(node.name, scope);
			return child === undefined ? undefined : { child };
		}
		if (this.#inlining.has(node.name)) {
			this.#wrong(`${node.name} contains itself`, node.at);
			return undefined;
		}
		this.#inlining.add(node.name);
		try {
			return this.#value(written, owner, scope);
		} finally {
			this.#inlining.delete(node.name);
		}
	}
	readonly #inlining = new Set<string>();

	/** Joined text: plain where all of it is known, else A2UI's `formatString`. */
	#text(parts: readonly Node[], owner: string, scope: Scope): Json {
		let bound = false;
		const text = parts
			.map((part) => {
				const value = this.#value(part, owner, scope);
				const path = isObject(value) ? value["@path"] : undefined;
				if (typeof path === "string") {
					bound = true;
					return `\${${path}}`;
				}
				return String(value ?? "").replaceAll("${", "\\${");
			})
			.join("");
		return bound ? { "@call": "formatString", args: { value: text } } : text.replaceAll("\\${", "${");
	}

	/** A free id for a component written inside `owner`'s statement. */
	#idFor(owner: string): string {
		const base = owner.replace(/_\d+$/, "");
		for (let n = 1; ; n += 1) {
			const id = `${base}_${n}`;
			if (this.#taken.has(id)) continue;
			this.#taken.add(id);
			return id;
		}
	}
}
