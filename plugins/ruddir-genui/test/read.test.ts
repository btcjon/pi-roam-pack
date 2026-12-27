// The three formats as one surface: what reads, what is refused and why.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { boundPath, type Component, type Json } from "../core/model.ts";
import { formatOf, readSurface, readUi, surfaceRef } from "../core/read.ts";
import { resolved } from "../core/values.ts";
import { GUIDE } from "../guide.ts";
import { judge } from "../web/fences.ts";

const byId = (components: readonly Component[] | undefined) =>
	Object.fromEntries((components ?? []).map((component) => [component.id, component]));
const create = (components: Json, more: object = {}) => ({
	version: "1.0",
	createSurface: { surfaceId: "main", components, ...more },
});

describe("A2UI v1.0", () => {
	it("reads createSurface, then updates to it, as an object, a list, a text and JSON lines", () => {
		const messages = [
			create([{ id: "root", component: "Column", children: ["t"] }], { dataModel: { title: "Hi", rows: [1] } }),
			{
				version: "1.0",
				updateComponents: {
					surfaceId: "main",
					components: [{ id: "t", component: "Text", text: { "@path": "/title" } }],
				},
			},
			{ version: "1.0", updateDataModel: { surfaceId: "main", path: "/title", value: "Hello" } },
		];
		for (const written of [
			messages,
			JSON.stringify(messages),
			messages.map((each) => JSON.stringify(each)).join("\n"),
		]) {
			const { format, surface, errors } = readUi(written);
			assert.deepEqual([format, errors], ["a2ui", []]);
			assert.deepEqual(surface?.data, { title: "Hello", rows: [1] });
			assert.equal(boundPath(byId(surface?.components).t?.text), "/title");
		}
	});

	it("says what is wrong: version, root, unknown component, missing prop, missing child, unknown function", () => {
		const errors = (written: unknown) => readUi(written).errors.join("\n");
		assert.match(
			errors({ version: "0.9", createSurface: { components: [{ id: "root", component: "Divider" }] } }),
			/version/,
		);
		assert.match(errors(create([{ id: "a", component: "Divider" }])), /id "root"/);
		assert.match(errors(create([{ id: "root", component: "Script" }])), /no component Script/);
		assert.match(errors(create([{ id: "root", component: "Stat", label: "x" }])), /value is missing/);
		assert.match(errors(create([{ id: "root", component: "Column", children: ["gone"] }])), /no component "gone"/);
		assert.match(
			errors(create([{ id: "root", component: "Text", text: { "@call": "eval", args: { value: "1" } } }])),
			/no function eval/,
		);
	});

	it("refuses what could never finish drawing: a part inside itself, and parts that multiply", () => {
		const loop = readUi(
			create([
				{ id: "root", component: "Column", children: ["a"] },
				{ id: "a", component: "Card", child: "root" },
			]),
		);
		assert.equal(loop.surface, undefined);
		assert.match(loop.errors.join(), /contains itself/);
		const doubling = [...Array(20).keys()].map((n) => ({
			id: n === 0 ? "root" : `n${n}`,
			component: "Column",
			children: n === 19 ? [] : [`n${n + 1}`, `n${n + 1}`],
		}));
		assert.match(readUi(create(doubling)).errors.join(), /more than 5000 parts/);
	});

	it("keeps a surface whole on its way to the server", () => {
		const { surface } = readUi(create([{ id: "root", component: "Text", text: "x" }], { sendDataModel: true }));
		assert.deepEqual(readSurface(structuredClone(surface)).surface, surface);
	});
});

describe("OpenUI Lang", () => {
	it("becomes flat components bound to its $data", () => {
		const { format, surface, errors } = readUi(`$rows = [["API", 128, "ok"]]
$env = "staging"
root = Column([title, table, form])
title = Text("Deploy to " + $env, "h2")
table = Table(["Service", "ms", "State"], $rows, ["text", "num", "badge"], true)
form = Row([Select($env, ["staging", "production"], "Where"), Button("Deploy", "deploy", "primary")])`);
		assert.deepEqual([format, errors], ["openui", []]);
		const at = byId(surface?.components);
		assert.deepEqual(surface?.data, { rows: [["API", 128, "ok"]], env: "staging" });
		assert.deepEqual(at.root?.children, ["title", "table", "form"]);
		assert.deepEqual(at.table?.rows, { "@path": "/rows" });
		assert.equal(resolved(at.title?.text, { data: surface!.data, scope: "" }), "Deploy to staging");
		const button = surface!.components.find(({ component }) => component === "Button");
		assert.deepEqual(
			[button?.action, button?.submit],
			[{ event: { name: "deploy" } }, true],
			"it sends the field too",
		);
	});

	it("repeats a part per item, folds tabs, and takes the assistant's and link actions", () => {
		const { surface, errors } = readUi(`$people = [{name: "Ann"}, {name: "Bo"}]
root = Column([list, tabs, Button("More", @ToAssistant("Tell me more")), Button("Docs", @OpenUrl("https://a.b"))])
list = Column(@Each($people, "p", Badge(p.name)))
tabs = Tabs([Tab("One", [Text("1")]), Tab("Two", [Text("2")])])`);
		assert.deepEqual(errors, []);
		const at = byId(surface?.components);
		const { componentId, path } = at.list?.children as { componentId: string; path: string };
		assert.equal(path, "/people");
		assert.equal(resolved(at[componentId]?.label, { data: surface!.data, scope: "/people/1" }), "Bo");
		assert.equal((at.tabs?.tabs as Json[]).length, 2);
	});

	it("names the line of what it can't read, and keeps drawing the rest", () => {
		const { surface, errors } = readUi('root = Column([a, b])\na = Text("fine")\nb = Text(x > 1)');
		assert.match(errors[0]!, /line 3: ">": no comparisons/);
		assert.equal(byId(surface?.components).a?.text, "fine");
		assert.match(readUi('root = Column([Txt("x")])').errors[0]!, /line 1: there is no component Txt/);
	});

	it("reads every half of a program without throwing, and draws from the half that can", () => {
		const whole = '$n = 3\nroot = Column([a, b])\na = Text("One\\"")\nb = Table(["A"], [["x", $n]])';
		for (let end = 0; end <= whole.length; end += 1) readUi(whole.slice(0, end));
		assert.equal(byId(readUi(whole.slice(0, -12)).surface?.components).a?.text, 'One"');
	});

	it("costs a third of A2UI's JSON or less", () => {
		const lang = `root = Column([kpis, t, pick])
kpis = Grid([Stat("Revenue", "$1.2M", "+12%"), Stat("Churn", "2.1%", "-0.4%")], 2)
t = Table(["Service", "P95", "State"], [["API", 128, "ok"], ["Search", 190, "slow"]], ["text", "num", "badge"])
pick = Choices(["Fix billing", "Fix search"], "What first?", "first")`;
		const { surface } = readUi(lang);
		const json = JSON.stringify(create(surface!.components as unknown as Json), null, 2);
		assert.ok(lang.length < json.length * 0.34, `${lang.length} of ${json.length}`);
	});

	it("reads the guide's own example", () => {
		assert.deepEqual(readUi(/```\n([\s\S]*?)```/.exec(GUIDE)![1]!).errors, []);
	});
});

describe("dsh-ui", () => {
	it("keeps every kind older messages use, with its fields and choices bound", () => {
		const { format, surface, errors } = readUi({
			title: "Old",
			panel: true,
			items: [
				{ type: "text", content: "Hi", size: "h2" },
				{
					type: "table",
					columns: ["A", "B"],
					rows: [["x", { type: "badge", label: "ok", tone: "success" }]],
					details: [[{ type: "text", content: "more" }]],
				},
				{
					type: "choices",
					title: "Pick",
					group: "g",
					items: [{ label: "One", recommended: true }],
					submit: "Send",
					action: "pick",
				},
				{ type: "input", id: "note", label: "Note", value: "n" },
				{ type: "list", items: ["a", { title: "b", desc: "c" }] },
				{
					type: "accordion",
					items: [{ title: "More", items: [{ type: "callout", tone: "warning", content: "!" }] }],
				},
				{ type: "mermaid", code: "graph TD; A-->B" },
				{ type: "steps", steps: ["a", "b"], current: 1 },
				{ type: "submit", label: "Go", action: "go", groups: ["g"] },
			],
		});
		assert.deepEqual([format, errors], ["dsh-ui", []]);
		assert.deepEqual(surface?.data, { fields: { note: "n" }, answers: { g: null } });
		assert.ok(!surface!.components.some(({ component }) => component === "Fallback"));
	});

	it("keeps the words and the inside of a kind it doesn't draw", () => {
		const { surface } = readUi({
			items: [{ type: "quote-card", quote: "Ship it", items: [{ type: "text", content: "in" }] }],
		});
		const fallback = surface!.components.find(({ component }) => component === "Fallback");
		assert.deepEqual([fallback?.lines, (fallback?.children as Json[]).length], [["Ship it"], 1]);
	});

	it("mends a line break inside a text and a comma too many", () => {
		assert.deepEqual(readUi('{"items":[{"type":"text","content":"a\nb"},]}').errors, []);
	});
});

describe("a block on the page", () => {
	it("is told by its own words, and ordinary code is left alone", () => {
		assert.equal(formatOf('root = Column([Text("x")])'), "openui");
		assert.equal(formatOf(JSON.stringify(create([{ id: "root", component: "Divider" }]))), "a2ui");
		assert.equal(formatOf('{"items":[{"type":"text","content":"x"}]}'), "dsh-ui");
		for (const code of [
			'{"items":[1,2]}',
			"root = tk.Tk()",
			"const root = Column()",
			'{"components":[]}',
			"root = Path(x)",
		])
			assert.equal(formatOf(code), undefined, code);
		assert.equal(surfaceRef('{"surface":"ui_abcd1"}'), "ui_abcd1");
	});

	it("waits while it grows, keeps what it drew, and says why at the end", () => {
		const waiting = judge('{"items":[{"type":"te', false, undefined);
		assert.equal(waiting?.kind, "waiting");
		const drawn = judge('root = Column([Text("x")])', false, waiting);
		assert.equal(drawn?.kind, "drawn");
		const broken = judge('{"items":[{"type":"text"', true, undefined);
		assert.ok(broken?.kind === "code" && broken.why !== "");
	});
});
