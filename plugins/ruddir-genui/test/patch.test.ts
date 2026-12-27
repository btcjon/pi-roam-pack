// `update_ui`'s patches, and the reader's own changes over them.
import assert from "node:assert/strict";
import { it } from "node:test";
import { patched } from "../core/pointer.ts";
import { edited, sharedAs, withEdits } from "../web/edits.ts";

const DATA = {
	rows: [
		["API", "ok"],
		["Search", "slow"],
	],
	user: { "a/b": 1 },
	log: "one",
};

it("sets, appends and removes at a path, and leaves its input as it was", () => {
	const before = structuredClone(DATA);
	const after = patched(DATA, [
		{ op: "set", path: "/rows/1/1", value: "ok" },
		{ op: "append", path: "/rows", value: ["Billing", "down"] },
		{ op: "remove", path: "/rows/0" },
		{ op: "append", path: "/log", value: ", two" },
		{ op: "set", path: "/user/a~1b", value: 2 },
		{ op: "append", path: "/fresh/list", value: 1 },
	]);
	assert.deepEqual(after, {
		rows: [
			["Search", "ok"],
			["Billing", "down"],
		],
		user: { "a/b": 2 },
		log: "one, two",
		fresh: { list: [1] },
	});
	assert.deepEqual(DATA, before);
});

it("makes none when one can't be made, and names it", () => {
	const wrong = (op: "set" | "append" | "remove", path: string) => () =>
		patched(DATA, [
			{ op: "set", path: "/log", value: "x" },
			{ op, path, value: 1 },
		]);
	assert.throws(wrong("set", "/rows/9/0"), /patch 2 \(set \/rows\/9\/0\): the list has 2 items/);
	assert.throws(wrong("remove", "/nope"), /nothing is there/);
	assert.throws(wrong("append", "/user"), /append needs a list/);
	assert.throws(wrong("set", "rows"), /starts with "\/"/);
	assert.throws(wrong("set", "/__proto__/x"), /not allowed/);
	assert.throws(wrong("set", "/"), /must stay an object/);
});

it("keeps what a reader typed until the agent writes there, also while it is on its way to the server", () => {
	const base = { name: "", other: 1 };
	let edits = edited({}, base, { "/name": "A" });
	edits = sharedAs(edits, [{ op: "set", path: "/name", value: "A" }]);
	edits = edited(edits, base, { "/name": "An" });
	assert.equal(withEdits({ name: "A", other: 2 }, edits).name, "An", "its own echo takes nothing back");
	assert.equal(withEdits({ name: "Agent", other: 2 }, edits).name, "Agent");
});
