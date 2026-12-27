// What the gate remembers of Owner's browser between calls, judged as the gate does it: a call, then what it left behind.
import assert from "node:assert/strict";
import { it } from "node:test";
import { headline } from "../contract.ts";
import { sendsOf } from "../sends.ts";
import { Tabs } from "../tabs.ts";

const JOB = "https://jobs.ashbyhq.com/Vultr/69e91180-0af9-42ad-91a1-cbb401a30180/application";
const PLAIN = "https://example.com/";
const LISTED = '- textbox "Email" [ref=e1]\n- button "Next" [ref=e2]\n- button "Submit Application" [ref=e3]';

/** Runs `calls` one after the other, each a code or a code with what it printed; what the last one would send. */
function after(...calls: (string | readonly [code: string, output: string, failed?: true])[]) {
	const tabs = new Tabs();
	const all = calls.map((each) => (typeof each === "string" ? ([each, ""] as const) : each));
	const [last] = all.pop()!;
	all.forEach(([code, output, failed], at) => {
		tabs.start(String(at), "main", code);
		tabs.end(String(at), "main", output, failed !== true);
	});
	return sendsOf("mcp__aside__repl", { code: last }, tabs.seenBy("main"));
}
const PRESS = 'await page.locator(".primary").click()';

it("a form stays one from call to call, with the names its listing gave", () => {
	const listed = [`await openTab("${JOB}"); console.log(await snapshot(page))`, LISTED] as const;
	assert.deepEqual(after(listed, "await page.locator('e2').click()"), []);
	assert.equal(after(listed, "await page.locator('e3').click()")[0]?.service, "Job application");
	// After a press the numbers may stand for something else.
	assert.equal(after(listed, "await page.locator('e2').click()", "await page.locator('e2').click()").length, 1);
	const join = ['await openTab("https://acme.com/join"); await page.getByLabel("Resume/CV").setInputFiles("a.pdf"); await page.getByLabel("Cover letter").fill("Hi")', ""] as const;
	assert.equal(after(join, PRESS)[0]?.service, "Job application");
	assert.deepEqual(after(join, `await openTab("${PLAIN}"); ${PRESS}`), []);
});

it("the card names the role from the page's title, also one read in an earlier call", () => {
	const title = `[system] \`page\` navigated to: [Senior Engineer @ Vultr](${JOB}?email=me%40example.com)`;
	const [send] = after([`await openTab("${JOB}")`, title], PRESS);
	assert.match(headline([send!]), /Senior Engineer/);
	assert.match(send!.text, /^Company: Vultr\nRole: Senior Engineer\nPage: https:\/\/jobs\.ashbyhq\.com\/Vultr\/[\w-]+\/application\n/);
});

it("what is open is every page that may be: a redirect, a second tab, a move that may not have run", () => {
	for (const calls of [
		[["await openTab('https://bit.ly/x')", `[system] \`page\` navigated to: [Apply](${JOB})`]],
		[["await page.getByText('Open role').click()", `- title: "Apply" [url=${JOB}]`]],
		[`await openTab("${JOB}")`, `if (0) await page.goto("${PLAIN}")`],
		[`await openTab("${JOB}")`, [`await page.goto("${PLAIN}")`, "net::ERR_FAILED", true]],
		// A page may write what it likes: it adds a page and takes none away.
		[[`await openTab("${JOB}")`, `navigated to: [Home](http://localhost:3000/)`]],
	] as Parameters<typeof after>[0][][])
		assert.equal(after(...calls, PRESS)[0]?.service, "Job application", JSON.stringify(calls));
	assert.deepEqual(after(`await openTab("${JOB}")`, `await openTab("${PLAIN}")`, PRESS), []);
});

it("a move that may not run doesn't hide the open page from a press in the same call", () => {
	const open = `await openTab("${JOB}")`;
	for (const move of [
		`if (0) await page.goto("${PLAIN}");`,
		`if (0)\n await page.goto("${PLAIN}")\n`,
		`false && await page.goto("${PLAIN}");`,
		`try { await page.goto("${PLAIN}") } catch {}`,
		`const go = async () => { await page.goto("${PLAIN}") };`,
		`for (const u of []) { await page.goto("${PLAIN}") }`,
	])
		assert.equal(after(open, `${move} ${PRESS}`)[0]?.service, "Job application", move);
	for (const move of [`await page.goto("${PLAIN}");`, `await openTab("${PLAIN}")\n`, `{ await page.goto("${PLAIN}") }`]) assert.deepEqual(after(open, `${move} ${PRESS}`), [], move);
	assert.deepEqual(after(open, `for (const u of ["${PLAIN}"]) { await page.goto(u); ${PRESS} }`), []);
});

it("a tab, a button and a helper kept in a variable are what they were", () => {
	const kept = [`globalThis.a = await openTab("${JOB}"); const b = await openTab("${PLAIN}")`, ""] as const;
	assert.equal(after(kept, 'await a.locator(".primary").click()')[0]?.service, "Job application");
	assert.deepEqual(after(kept, 'await b.locator(".primary").click()'), []);
	assert.equal(after(kept, 'const c = a; await c.locator(".primary").click()')[0]?.service, "Job application");
	assert.equal(after(kept, 'globalThis.page = a', PRESS)[0]?.service, "Job application");
	// The same name, set anew in this call.
	assert.deepEqual(after(kept, `const a = page.getByRole("button", { name: "More" }); await a.click()`), []);
	assert.equal(after(`await openTab("${JOB}"); const go = page.getByRole("button", { name: "Submit Application" })`, "await go.click()").length, 1);
	assert.equal(after(`await openTab("${JOB}"); globalThis.go = async () => { await page.locator(".primary").click() }`, "await go()").length, 1);
	assert.equal(after(`await openTab("${PLAIN}")`, 'await nobodySetThis.locator(".primary").click()').length, 1);
	// A button set anew by code that may not have run is still the old one.
	assert.equal(after(`await openTab("${JOB}"); globalThis.b = page.getByText("Submit Application")`, 'if (0) b = page.getByText("Next")', "await b.click()").length, 1);
});

it("what a yes was for changes with the page and with the variables the call uses", () => {
	const tabs = new Tabs();
	const run = (code: string) => {
		tabs.start(code, "main", code);
		tabs.end(code, "main", "");
	};
	run(`await openTab("${JOB}"); globalThis.b = page.getByText("Next")`);
	const place = tabs.placeFor("await b.click()", "main");
	assert.equal(tabs.placeFor("await b.click()", "main"), place);
	run("const unrelated = 1");
	assert.equal(tabs.placeFor("await b.click()", "main"), place);
	run('globalThis.b = page.getByText("Submit Application")');
	assert.notEqual(tabs.placeFor("await b.click()", "main"), place);
	assert.equal(tabs.placeFor(`await openTab("${JOB}"); await page.getByText("Submit").click()`, "main"), null);
});

it("\"Next\" asks where the listing shows that nothing comes after it", () => {
	const listed = (more: string) => [`await openTab("${JOB}"); console.log(await snapshot(page))`, `${more}\n- textbox "Email" [ref=e1]\n- button "Next" [ref=e2]\n- button "Continue" [ref=e3]\n- button "Back" [ref=e4]`] as const;
	const presses = ["await page.locator('e2').click()", 'await page.getByRole("button", { name: "Continue" }).click()'];
	for (const last of ['- heading "Review" [ref=e9]', '- heading "4. Review your application" [level=2] [ref=e9]', '- heading "Summary" [ref=e9]', '- heading "Check your answers" [ref=e9]', "- text: Step 4 of 4", '- generic [ref=e9]: "Page 3/3"', '- listitem [ref=e7]: step 1 of 3\n- listitem [ref=e8]: step 2 of 3\n- listitem [ref=e9]: current step 3 of 3'])
		for (const press of presses) assert.equal(after(listed(last), press)[0]?.service, "Job application", `${last} ${press}`);
	for (const more of ['- heading "Senior Engineer" [ref=e9]', "- text: Step 2 of 4", '- heading "Reviews of our office" [ref=e9]', '- heading "My information" [ref=e9]', "- listitem [ref=e7]: current step 1 of 3\n- listitem [ref=e8]: step 3 of 3", "- listitem: step 1 of 2\n- listitem: step 2 of 2"])
		for (const press of presses) assert.deepEqual(after(listed(more), press), [], `${more} ${press}`);
	// Going back is never the last step.
	assert.deepEqual(after(listed("- text: Step 4 of 4"), "await page.locator('e4').click()"), []);
	// The next page's listing counts anew.
	assert.deepEqual(after(listed("- text: Step 4 of 4"), listed("- text: Step 1 of 4"), presses[0]!), []);
});
