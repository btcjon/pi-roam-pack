// The table's order and search, each column's place on a card, and the styles that make the cards.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { changesOf } from "../web/diff.ts";
import { numberIn, rolesOf, rowsShown, toneFor } from "../web/rows.ts";

const CSS = readFileSync(new URL("../web/ui.module.css", import.meta.url), "utf8");

it("sorts numbers by value and words as people do, empty last, and narrows by words", () => {
	const rows = [
		["b", "$1.2k"],
		["a10", "900"],
		["a2", ""],
		["c", "-5%"],
	];
	assert.deepEqual(rowsShown(rows, "", { column: 1, down: false }), [3, 1, 0, 2]);
	assert.deepEqual(rowsShown(rows, "", { column: 1, down: true }), [0, 1, 3, 2]);
	assert.deepEqual(rowsShown(rows, "", { column: 0, down: false }), [2, 1, 0, 3]);
	assert.deepEqual(rowsShown(rows, "A", undefined), [1, 2]);
	assert.equal(numberIn("Phase 2"), undefined);
});

it("puts title and badge on a card's first line and the one long text below", () => {
	const column = (longest: number, more: object = {}) => ({ badge: false, numeric: false, longest, ...more });
	assert.deepEqual(rolesOf([column(10), column(9, { badge: true }), column(80), column(4, { numeric: true })]), [
		"title",
		"badge",
		"about",
		"short",
	]);
	assert.deepEqual(rolesOf([column(2, { numeric: true }), column(40), column(80), column(90)]), [
		"short",
		"title",
		"long",
		"long",
	]);
});

it("colors verdicts only", () => {
	assert.deepEqual(["Best", "pass", "needs-mobile", "blocked", "web-first", "node", "Bonus"].map(toneFor), [
		"success",
		"success",
		"warning",
		"danger",
		undefined,
		undefined,
		undefined,
	]);
});

it("makes cards by the table's own width, one-line badges and 44px targets", () => {
	assert.match(CSS, /\.tableBox \{\s*container: genui-table \/ inline-size;/);
	assert.match(CSS, /@container genui-table \(inline-size < 560px\)/);
	assert.doesNotMatch(CSS, /@media[^{]*width/);
	assert.match(/\.badge \{[^}]*\}/.exec(CSS)![0], /flex-shrink: 0;[\s\S]*white-space: nowrap;/);
	assert.match(CSS, /--touch: 44px;/);
	for (const target of ["button", "option", "input", "tab", "summary"])
		assert.match(new RegExp(`\\n\\.${target} \\{[^}]*\\}`).exec(CSS)![0], /min-block-size: var\(--touch\)/, target);
});

it("shows changed lines with a few around them", () => {
	const before = [...Array(20).keys()].join("\n");
	const lines = changesOf(before, before.replace("\n10\n", "\nten\n"));
	assert.deepEqual(
		lines.filter(({ kind }) => kind !== "same").map(({ kind, text }) => `${kind} ${text}`.trim()),
		["gap", "cut 10", "add ten", "gap"],
	);
});
