// The agents' guide: how to write a UI, and every component on a line. The lines come from the catalog, so a prop
// can't be in one and not in the other.

import { CATALOG, type Prop } from "./core/catalog.ts";

const SHORT: Readonly<Record<Prop["type"], string>> = {
	text: "",
	number: "#",
	flag: "?",
	list: "[]",
	child: "",
	children: "[]",
	childLists: "[]",
	action: "",
	any: "",
};

/** A component as its call: what comes after the last prop shown is for older messages and A2UI only. */
export function lineOf(name: string): string {
	const { props, about } = CATALOG[name]!;
	const shown = props.slice(0, SHOWN[name] ?? props.length).map(({ name: prop, required, type, oneOf }) => {
		const values = oneOf === undefined || prop === "tone" ? "" : `=${oneOf.slice(0, 6).join("|")}`;
		return `${prop}${required ? "*" : ""}${SHORT[type]}${values}`;
	});
	return `${name}(${shown.join(", ")})${about === undefined ? "" : `: ${about}`}`;
}

/** How many props the guide shows, where not all: always the first, as arguments go by position. */
const SHOWN: Readonly<Record<string, number>> = {
	Row: 2,
	Column: 1,
	Card: 3,
	Badge: 2,
	Text: 3,
	Stat: 4,
	Table: 7,
	List: 2,
	Progress: 4,
	Chart: 6,
	Diff: 3,
	Choices: 6,
	Button: 3,
	Slider: 5,
	DateTimeInput: 4,
	Divider: 1,
	TextField: 5,
	CheckBox: 3,
	Image: 3,
};

const LISTED = [
	"Column",
	"Row",
	"Grid",
	"Card",
	"Tabs",
	"Accordion",
	"Text",
	"Badge",
	"Stat",
	"Callout",
	"Table",
	"KeyValue",
	"List",
	"Steps",
	"Timeline",
	"Progress",
	"Chart",
	"Mermaid",
	"Diff",
	"Code",
	"Choices",
	"Button",
	"TextField",
	"Select",
	"CheckBox",
	"Slider",
	"DateTimeInput",
	"Image",
	"Link",
	"Divider",
];

export const GUIDE = `# Ruddir GenUI
Write OpenUI Lang (shortest). One \`name = expression\` per line; arguments by position; \`null\` skips one. \`root\` is what shows.

\`\`\`
$rows = [["API", 128, "ok"], ["Search", 190, "slow"]]
$env = "staging"
root = Column([kpis, table, form])
kpis = Grid([Stat("P95", "190 ms", "+4%"), Stat("Errors", "0.1%", "-3%")], 2)
table = Table(["Service", "ms", "State"], $rows, ["text", "num", "badge"], true)
form = Row([Select($env, ["staging", "production"], "Where"), Button("Deploy", "deploy", "primary")])
\`\`\`

- \`$name\` is the data model: \`$user.name\` reads it, an input bound to it writes it, \`update_ui\` changes it at \`/name\`. Put what will change there.
- Text joins with \`+\`: \`"Hi " + $user.name\`. No comparisons or arithmetic: compute first.
- Repeat: \`Column(@Each($people, "p", Text(p.name)))\`.
- Actions: a plain name, \`@ToAssistant("text")\` or \`@OpenUrl("https://…")\`. A press comes back as \`[genui-action] <name>\` with what was filled in.

## Two ways to show it
1. **It won't change:** a fenced block in your answer, language \`openui\` (or \`a2ui\`, \`dsh-ui\`). No tool call.
2. **It will change, or is long:** \`render_ui({ ui })\` keeps it on the server and answers \`{ surface, block }\`; put \`block\` in your answer as it is. Then \`update_ui({ surface, patches: [{ op: "set", path: "/rows/1/2", value: "ok" }] })\`: ops \`set\`, \`append\`, \`remove\`; all or none; it updates in place, so don't send the block again.
\`ok: false\` lists what to fix; nothing was shown.

## Components (\`*\` required, \`[]\` list, \`#\` number, \`?\` true/false; tone: info, success, warning, danger, muted)
${LISTED.map(lineOf).join("\n")}

A2UI v1.0 JSON takes the same names as props: \`{"version":"1.0","createSurface":{"surfaceId":"main","components":[{"id":"root","component":"Text","text":{"@path":"/title"}}],"dataModel":{"title":"Hi"}}}\`.

One main component per answer, the conclusion first; plain prose where a UI adds nothing.`;
