// A `dsh-ui` block (the older Generative UI plugin's JSON) as an A2UI surface, so every message already written keeps
// drawing. Fields bind under `/fields`, answers under `/answers`; a component this plugin doesn't have becomes a
// `Fallback` with its words, so nothing said is lost.

import { type Component, isObject, type Json, type JsonObject, type Surface } from "./model.ts";
import { pointerOf } from "./pointer.ts";

const list = (value: Json | undefined): Json[] => (Array.isArray(value) ? value : []);
const text = (value: Json | undefined): string | undefined =>
	typeof value === "string" ? value : typeof value === "number" ? String(value) : undefined;

/** Only what is there: an A2UI component carries no empty prop. */
const props = (all: { readonly [key: string]: Json | undefined }): JsonObject =>
	Object.fromEntries(Object.entries(all).filter((entry): entry is [string, Json] => entry[1] !== undefined));

/** Whether `value` is a dsh-ui block's body. */
export const isDsh = (value: unknown): value is JsonObject =>
	isObject(value) &&
	Array.isArray(value.items) &&
	value.items.some((item) => isObject(item) && typeof item.type === "string");

export function fromDsh(spec: JsonObject): Surface {
	const from = new FromDsh();
	const children = from.all(spec.items);
	const title = text(spec.title);
	return {
		components: [
			props({
				id: "root",
				component: "Column",
				children,
				gap: typeof spec.gap === "number" ? spec.gap : undefined,
			}) as Component,
			...from.components,
		],
		data: from.data,
		...(title === undefined ? {} : { title }),
	};
}

class FromDsh {
	readonly components: Component[] = [];
	readonly #fields: JsonObject = {};
	readonly #answers: JsonObject = {};
	#count = 0;

	get data(): JsonObject {
		return { fields: this.#fields, answers: this.#answers };
	}

	all(nodes: Json | undefined): string[] {
		return list(nodes).flatMap((node) => {
			if (typeof node === "string") return [this.#add("Text", { text: node })];
			return isObject(node) ? [this.#node(node)] : [];
		});
	}

	#add(component: string, own: { readonly [key: string]: Json | undefined }, node: JsonObject = {}): string {
		this.#count += 1;
		const id = `c${this.#count}`;
		const { when, enableWhen, disabledReason, span } = node;
		this.components.push({ id, component, ...props({ ...own, when, enableWhen, disabledReason, span }) });
		return id;
	}

	/** The binding of field `id` (a name of its own when it has none), started with `value`. */
	#field(id: Json | undefined, value: Json): JsonObject {
		const name = text(id) ?? `field${this.#count + 1}`;
		if (!Object.hasOwn(this.#fields, name)) this.#fields[name] = value;
		return { "@path": pointerOf(["fields", name]) };
	}

	#answer(group: Json | undefined, value: Json): JsonObject {
		const name = text(group) ?? `choice${this.#count + 1}`;
		if (!Object.hasOwn(this.#answers, name)) this.#answers[name] = value;
		return { "@path": pointerOf(["answers", name]) };
	}

	/** What `filter: <field id>` narrows by: that field's binding. */
	#filter(filter: Json | undefined): Json | undefined {
		return typeof filter === "string" ? { "@path": pointerOf(["fields", filter]) } : undefined;
	}

	/** A cell that is a component of its own (a badge, a progress bar). */
	#cell(cell: Json): Json {
		return isObject(cell) && typeof cell.type === "string" ? { child: this.#node(cell) } : cell;
	}

	#node(node: JsonObject): string {
		const add = (component: string, own: { readonly [key: string]: Json | undefined }) =>
			this.#add(component, own, node);
		const { title, label, content, items, action, value } = node;
		switch (node.type) {
			case "text":
				return add("Text", {
					text: text(content) ?? "",
					variant: node.size,
					tone: node.tone,
					mono: node.mono,
					align: node.center === true ? "center" : node.align,
				});
			case "row":
				return add("Row", { children: this.all(items), justify: node.justify, wrap: node.wrap });
			case "col":
				return add("Column", { children: this.all(items), gap: node.gap, weight: node.width });
			case "grid":
				return add("Grid", { children: this.all(items), cols: node.cols });
			case "card":
				return add("Card", { children: this.all(items), title, eyebrow: node.eyebrow, tone: node.tone });
			case "carousel":
				return add("Column", {
					children: [
						...(text(title) === undefined ? [] : [this.#add("Text", { text: text(title), variant: "h3" })]),
						...this.all(items),
					],
				});
			case "divider":
				return add("Divider", { label });
			case "spacer":
				return add("Spacer", {});
			case "hero":
				return add("Card", {
					eyebrow: node.label,
					title,
					tone: node.tone === "accent" ? "info" : node.tone,
					children: [
						...(text(node.value) === undefined
							? []
							: [
									this.#add("Stat", {
										label: text(node.label) ?? "",
										value: node.value,
										delta: node.delta,
										spark: node.spark,
										size: "hero",
									}),
								]),
						...(text(node.subtitle) === undefined
							? []
							: [this.#add("Text", { text: node.subtitle, variant: "muted" })]),
					],
				});
			case "stat":
				return add("Stat", { label, value, delta: node.delta, spark: node.spark, size: node.size });
			case "badge":
				return add("Badge", { label, tone: node.tone === "warn" ? "warning" : node.tone, icon: node.icon });
			case "progress":
				return add("Progress", {
					value,
					label,
					valueLabel: node.valueLabel,
					target: node.target,
					variant: node.variant,
				});
			case "list": {
				const parts = list(items).filter((item) => isObject(item) && typeof item.type === "string");
				return parts.length > 0 && parts.length === list(items).length
					? add("List", { children: this.all(items) })
					: add("List", {
							items: list(items).map((item) =>
								isObject(item) && typeof item.type === "string" ? { child: this.#node(item) } : item,
							),
							filter: this.#filter(node.filter),
						});
			}
			case "table":
				return add("Table", {
					columns: list(node.columns),
					rows: list(node.rows).map((row) => (Array.isArray(row) ? row.map((cell) => this.#cell(cell)) : row)),
					types: node.types,
					total: node.total,
					wrap: node.wrap,
					export: node.export,
					filter: this.#filter(node.filter),
					filterColumn: node.filterColumn,
					sort: this.#filter(node.sortField),
					details: Array.isArray(node.details)
						? node.details.map((each) => (Array.isArray(each) && each.length > 0 ? this.all(each) : null))
						: undefined,
				});
			case "keyvalue":
				return add("KeyValue", { pairs: list(node.pairs) });
			case "callout":
				return add("Callout", { content: text(content) ?? text(node.text) ?? "", title, tone: node.tone });
			case "steps":
				return add("Steps", { steps: list(node.steps), current: node.current });
			case "timeline":
				return add("Timeline", { items: list(items) });
			case "tabs":
				return add("Tabs", {
					tabs: list(node.tabs)
						.filter(isObject)
						.map((tab) => ({ title: tab.label ?? "", children: this.all(tab.items) })),
				});
			case "accordion":
				return add("Accordion", {
					items: list(items)
						.filter(isObject)
						.map((item) => ({ title: item.title ?? "", children: this.all(item.items) })),
				});
			case "chart":
				return add("Chart", {
					kind: node.kind ?? "bars",
					data: node.data,
					series: node.series,
					horizontal: node.horizontal,
					stacked: node.stacked,
					filter: this.#filter(node.filter),
					palette: node.palette,
				});
			case "mermaid":
				return add("Mermaid", { code: node.code, title });
			case "diff":
				return add("Diff", { diffs: list(node.diffs) });
			case "code":
				return add("Code", { code: text(node.code) ?? "", lang: node.lang });
			case "json":
				return add("Code", { code: JSON.stringify(value ?? null, null, 2), lang: "json" });
			case "link":
				return add("Link", { label, url: node.href });
			case "copy":
				return add("Copy", { text: text(node.text) ?? "", label });
			case "image":
				return add("Image", { url: text(node.src) ?? "", description: node.alt, caption: node.caption });
			case "audio":
			case "video":
				return add(node.type === "audio" ? "AudioPlayer" : "Video", {
					url: text(node.src) ?? "",
					description: node.alt,
				});
			case "button":
				return add("Button", {
					label,
					action,
					icon: node.icon,
					variant: node.tone === "ghost" ? "borderless" : node.tone,
				});
			case "submit":
				return add("Button", { label, action, variant: "primary", submit: true, requires: node.groups });
			case "choices":
				return add("Choices", {
					items: list(items),
					title,
					prompt: node.prompt,
					mode: node.mode,
					max: node.max,
					submit: node.submit,
					action,
					value: this.#answer(node.group, node.mode === "multi" ? [] : null),
				});
			case "radio":
				return add("Choices", {
					items: list(node.options),
					prompt: label,
					action,
					value: this.#answer(node.group, optionAt(node)),
				});
			case "checkbox":
				// Boxes of one group are one answer: the list of the ticked labels.
				if (text(node.group) !== undefined) {
					const group = this.#answer(node.group, []);
					const ticked = this.#answers[text(node.group)!];
					if (node.checked === true && Array.isArray(ticked)) ticked.push(text(label) ?? "");
					return add("CheckBox", { label, value: group, option: text(label) ?? "" });
				}
				return add("CheckBox", { label, value: this.#field(undefined, node.checked === true), action });
			case "switch":
				return add("CheckBox", {
					label,
					value: this.#field(node.id, node.checked === true),
					variant: "switch",
					action,
				});
			case "input":
				return add("TextField", {
					label,
					value: this.#field(node.id, text(value) ?? ""),
					placeholder: node.placeholder,
					variant: inputVariant(node.inputType),
					action,
				});
			case "textarea":
			case "editor":
				return add("TextField", {
					label,
					value: this.#field(node.id, text(value) ?? ""),
					placeholder: node.placeholder,
					variant: "longText",
					rows: node.rows,
					action,
				});
			case "select":
				return add("Select", {
					label,
					options: list(node.options),
					value: this.#field(node.id, optionAt(node) ?? ""),
					action,
				});
			case "segmented-control":
				return add("Choices", {
					items: list(node.options),
					prompt: label,
					value: this.#field(node.id, value ?? null),
					action,
				});
			case "slider":
				return add("Slider", {
					label,
					min: node.min ?? 0,
					max: node.max ?? 100,
					step: node.step,
					value: this.#field(node.id, value ?? node.min ?? 0),
					action,
				});
			case "date-picker":
				return node.mode === "range"
					? add("TextField", {
							label,
							value: this.#field(node.id, text(value) ?? ""),
							placeholder: "YYYY-MM-DD/YYYY-MM-DD",
						})
					: add("DateTimeInput", {
							label,
							value: this.#field(node.id, text(value) ?? ""),
							enableDate: true,
							min: node.min,
							max: node.max,
						});
			case "popover":
				return add("Accordion", {
					items: [{ title: label ?? "", children: [this.#add("Text", { text: text(content) ?? "" })] }],
				});
			default: {
				const { type, items: inside, ...rest } = node;
				const parts = list(inside).every((item) => isObject(item) && typeof item.type === "string");
				return add("Fallback", {
					name: text(type) ?? "component",
					lines: wordsOf(parts ? rest : node),
					children: parts ? this.all(inside) : [],
				});
			}
		}
	}
}

function optionAt(node: JsonObject): Json {
	const option = typeof node.selected === "number" ? list(node.options)[node.selected] : undefined;
	return text(option) ?? null;
}

const inputVariant = (type: Json | undefined): string =>
	type === "number" || type === "email" || type === "color" ? type : type === "password" ? "obscured" : "shortText";

const NO_WORDS = new Set([
	"type",
	"id",
	"action",
	"color",
	"tone",
	"icon",
	"code",
	"src",
	"variant",
	"size",
	"when",
	"enableWhen",
	"kind",
]);

/** The words a reader would have read in `node`, in order. */
function wordsOf(node: Json, into: string[] = []): string[] {
	if (into.length >= 60) return into;
	if (typeof node === "string" && node.trim() !== "") into.push(node);
	else if (Array.isArray(node)) for (const item of node) wordsOf(item, into);
	else if (isObject(node))
		for (const [key, value] of Object.entries(node)) if (!NO_WORDS.has(key)) wordsOf(value, into);
	return into;
}
