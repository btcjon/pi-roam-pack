// The components: each prop in the order OpenUI Lang takes it. Validation, the parser and the agents' guide all read
// this one list, so they can't disagree.

/**
 * What a prop holds: text, number, flag, list, a child's id, children's ids (or an A2UI template), a list of lists of
 * ids, an action, or anything. `!` marks a required one.
 */
type Type = "text" | "number" | "flag" | "list" | "child" | "children" | "childLists" | "action" | "any";
export type Prop = {
	readonly name: string;
	readonly type: Type;
	readonly required: boolean;
	readonly oneOf?: readonly string[];
};
export type Spec = {
	readonly props: readonly Prop[];
	/** How the guide explains it; none for a name read only for compatibility. */
	readonly about?: string;
	/** Whether its `value` is what a reader fills in. */
	readonly input?: true;
};

const TONES = "info|success|warning|danger|muted";

function spec(props: string, about?: string, input?: true): Spec {
	return {
		props: props.split(" ").map((written) => {
			const [, name, required, type, values] = /^([\w@]+)(!?):(\w+)(?:=(.+))?$/.exec(written)!;
			return {
				name: name!,
				type: type as Type,
				required: required === "!",
				...(values === undefined ? {} : { oneOf: values.split("|") }),
			};
		}),
		...(about === undefined ? {} : { about }),
		...(input === undefined ? {} : { input }),
	};
}

export const CATALOG: Readonly<Record<string, Spec>> = {
	Column: spec("children!:children gap:number align:text justify:text", "stacked; the usual root"),
	Row: spec("children!:children justify:text align:text gap:number wrap:flag", "side by side, wrapping"),
	Grid: spec("children!:children cols:number", "equal columns, one on a phone"),
	Card: spec(
		`children:children title:text tone:text=${TONES} eyebrow:text child:child`,
		"a border around what belongs together",
	),
	Tabs: spec("tabs!:list", "[Tab(title, [parts])]"),
	Accordion: spec("items!:list", "[Fold(title, [parts], open)]"),
	Text: spec(
		`text!:text variant:text=h1|h2|h3|body|caption|muted|display|h4|h5 tone:text=${TONES} align:text=left|center|right mono:flag`,
		"Markdown",
	),
	Badge: spec("label!:text tone:text=info|success|warning|danger|muted|accent icon:text", "a short state"),
	Stat: spec("label!:text value!:text delta:text spark:list size:text", "a key figure; spark is numbers"),
	Callout: spec(`content!:text tone:text=${TONES}|error title:text`, "the one warning or conclusion"),
	Table: spec(
		"columns!:list rows!:list types:list filter:any total:flag wrap:flag details:childLists sort:text export:flag filterColumn:number",
		'headings sort; types per column: text num delta bar badge spark; filter true: a search field; a cell may be Badge("ok", "success"); details: per row [parts] or null',
	),
	KeyValue: spec("pairs!:list", "[[name, value]]"),
	List: spec(
		"items:list ordered:flag filter:any children:children direction:text align:text",
		'"text" or {title, desc}',
	),
	Steps: spec("steps!:list current:number", '"title" or {title, desc}; current from 0'),
	Timeline: spec("items!:list", "[{time, title, desc}]"),
	Progress: spec("value!:number label:text target:number variant:text=bar|ring valueLabel:text", "0 to 100"),
	Chart: spec(
		"kind!:text=bars|line|donut data:list series:list horizontal:flag stacked:flag title:text filter:any palette:list",
		"data [{label, value}] or series [{label, data}]",
	),
	Mermaid: spec("code!:text title:text"),
	Diff: spec("path:text oldText:text newText:text diffs:list", "whole texts; only changes show"),
	Code: spec("code!:text lang:text"),
	Choices: spec(
		"items!:list prompt:text action:action mode:text=single|multi max:number value:any submit:text title:text",
		'the reader decides; "label" or {label, hint, recommended, disabled, reason}',
	),
	Button: spec(
		"label:text action:action variant:text=default|primary|danger|success|borderless submit:flag requires:list child:child @checks:list icon:text",
	),
	TextField: spec(
		"value!:any label:text placeholder:text variant:text=shortText|longText|number|email|obscured|color rows:number @checks:list",
		"value is a $name, here and below",
		true,
	),
	Select: spec("value!:any options!:list label:text placeholder:text", undefined, true),
	CheckBox: spec("value!:any label!:text variant:text=checkbox|switch @checks:list", undefined, true),
	Slider: spec("value!:any min:number max:number label:text step:number steps:number @checks:list", undefined, true),
	DateTimeInput: spec(
		"value!:any label:text enableDate:flag enableTime:flag min:text max:text @checks:list",
		undefined,
		true,
	),
	ChoicePicker: spec(
		"value!:any options!:list label:text variant:text=mutuallyExclusive|multipleSelection displayStyle:text filterable:flag @checks:list",
		undefined,
		true,
	),
	Link: spec("label!:text url:text"),
	Divider: spec("label:text axis:text"),
	Copy: spec("text!:text label:text"),
	Image: spec(
		"url!:text description:text caption:text fit:text variant:text",
		"inline image with click-to-zoom lightbox; accepts local paths under configured allowed roots, data:image/…, or https:// URLs (.png, .jpg, .jpeg, .webp, .gif)",
	),
	Icon: spec("name!:any label:text tone:text size:number"),
	Video: spec("url!:text description:text posterUrl:text"),
	AudioPlayer: spec("url!:text description:text"),
	Modal: spec("trigger!:child content!:child"),
	Spacer: spec("size:number"),
	// A component of an older message this plugin doesn't draw: its words, and what was inside it.
	Fallback: spec("name!:text lines:list children:children"),
};

/** Names OpenUI's own library and habit use for the same component. */
export const ALIASES: Readonly<Record<string, string>> = {
	Stack: "Column",
	Col: "Column",
	TextContent: "Text",
	Markdown: "Text",
	Input: "TextField",
	Checkbox: "CheckBox",
	Metric: "Stat",
};

/** Written as components in OpenUI Lang, but only the entries of `Tabs` and `Accordion`. */
export const ENTRIES: Readonly<Record<string, readonly string[]>> = {
	Tab: ["title", "children"],
	Fold: ["title", "children", "open"],
	AccordionItem: ["title", "children", "open"],
};

/** Props every component takes. */
export const COMMON = new Set([
	"id",
	"component",
	"weight",
	"span",
	"when",
	"enableWhen",
	"disabledReason",
	"@catalogId",
	"@accessibility",
	"@metadata",
]);

export const specOf = (name: string): Spec | undefined => (Object.hasOwn(CATALOG, name) ? CATALOG[name] : undefined);
