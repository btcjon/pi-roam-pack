// No call that the gate held before job applications were known (25 December) may pass now, unless it is listed here with
// its reason. `fixtures/held-before.json` keeps every known call that gate held: of these tests, of the reviewer's
// attacks, and of 211 real ones. It is that gate's own judgement, frozen: never take a call out to make this test pass.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { sendsOf } from "../sends.ts";
import { COMBINED } from "./combined.ts";

type Known = [from: string, tool: string, args: Record<string, unknown>, page?: Parameters<typeof sendsOf>[2]];
const { held, combined } = JSON.parse(readFileSync(new URL("fixtures/held-before.json", import.meta.url), "utf8"), (_key, value) => (value?.$map ? new Map(value.$map) : value)) as { held: Known[]; combined: string };

/** Every known call that may pass now: why, a piece of its code, and how many of the known ones have it. */
const FREED: readonly { readonly why: string; readonly calls: Readonly<Record<string, number>> }[] = [
	{
		why: "An address of LinkedIn, X or GitHub is typed into a field: that posts nothing there. The page it is typed on decides.",
		calls: {
			'getByLabel("LinkedIn Profile").fill("https://www.linkedin.com/in/example-not-real"); await page.getByRole("button", { name: "Next" })': 1,
			'getByLabel("X").pressSequentially("https://x.com/owner")': 1,
			'querySelector("#url").value = v }, "https://www.linkedin.com/in/example-not-real"': 1,
			// Fields and choices of a form's copy on this machine; its last button still asks.
			"['LinkedIn Profile','https://www.linkedin.com/in/example-not-real']": 2,
			// Two calls after the one above: that gate still took the typed address for the open page.
			"const w=tabG; const pk=async(id,typed,want)=>": 1,
		},
	},
	{
		why: 'On our own pages "New work item", a priority and "File" write to this Pi\'s own board, also when the priority\'s name stands in a table.',
		calls: { "const [t,pr]=demo[i]": 3, "const [t,w,p,o,pr]=demo[i]": 1, "const [title, name] = rows[i]": 1 },
	},
	{ why: "A text that is only printed presses nothing, whatever it says.", calls: { "console.log('after btn.click():'": 1 } },
	{ why: "Per Owner's ruling narrowing the Aside gate, routine Meta+Enter on general non-high-stakes sites (example.com) passes.", calls: { 'openTab("https://example.com"); await page.keyboard.press("Meta+Enter")': 1 } },
];

const passes = ([, tool, args, page]: Known) => {
	try {
		return sendsOf(tool, args, page ?? {}).length === 0;
	} catch {
		// Code that can't be read is stopped.
		return false;
	}
};

it("holds every known call the gate held before, but those listed", () => {
	assert.ok(held.length > 800);
	const listed = FREED.flatMap(({ calls }) => Object.entries(calls));
	const found = new Map(listed.map(([piece]) => [piece, 0]));
	const unlisted: string[] = [];
	for (const [from, tool, args, page] of held.filter(passes)) {
		const call = String(args.code ?? args.command ?? JSON.stringify(args));
		const piece = listed.find(([each]) => call.includes(each))?.[0];
		if (piece === undefined) unlisted.push(`${from}: ${tool} on ${page?.open?.join(" ")}: ${call}`);
		else found.set(piece, found.get(piece)! + 1);
	}
	assert.deepEqual(unlisted, [], "held before, passes now");
	assert.deepEqual([...found], listed, "the list is out of date");
});

/** Of the combined calls, those that may pass now. */
const FREED_COMBINED: readonly { readonly why: string; readonly count: number; readonly isIt: (call: (typeof COMBINED)[number]) => boolean }[] = [
	{
		why: "A button known to be harmless on a Pi's pages, now also when found as `button:has-text(…)`: by its role it passed before too.",
		count: 36,
		isIt: ({ way, name, page }) => way === "has-text" && /^(?:Next|Save|Files|Preview|New work item|Close)$/.test(name) && /pi\.ruddir|\.ts\.net|\/\/100\./.test(page),
	},
	{ why: "Putting the cursor in a text field, or ticking a box, sends no application.", count: 144, isIt: ({ way, page }) => /^(?:field|tick)$/.test(way) && /lever|greenhouse|careers/.test(page) },
	{ why: "Putting the cursor in a text field of a page of this machine writes nothing.", count: 26, isIt: ({ way, page }) => way === "field" && /localhost|127\.0/.test(page) },
	{ why: "Per Owner's ruling narrowing the Aside gate, non-high-stakes browsing clicks and shortcuts on general sites (example.org, a.example) pass.", count: 229, isIt: ({ page, code }) => /^https:\/\/example\.org\//.test(page) || (page === "" && /goto\("https:\/\/a\.example"\)/.test(code)) },
];

it("holds every combination of name, page and press that the gate held before, but those listed", () => {
	const bits = Buffer.from(combined, "base64");
	assert.equal(bits.length, Math.ceil(COMBINED.length / 8), "build the fixture anew");
	const counts = FREED_COMBINED.map(() => 0);
	const unlisted: string[] = [];
	COMBINED.forEach((call, i) => {
		if (((bits[i >> 3]! >> (i & 7)) & 1) === 0 || !passes(["", "mcp__aside__repl", { code: call.code }, { open: [call.page] }])) return;
		const at = FREED_COMBINED.findIndex(({ isIt }) => isIt(call));
		if (at < 0) unlisted.push(`${call.page}: ${call.code}`);
		else counts[at]!++;
	});
	assert.deepEqual(unlisted, [], "held before, passes now");
	assert.deepEqual(counts, FREED_COMBINED.map(({ count }) => count), "the list is out of date");
});
