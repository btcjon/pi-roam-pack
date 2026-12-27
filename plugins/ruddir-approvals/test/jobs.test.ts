// Job applications: every way to send one asks, and names company, role and page. Filling in and "Next" never ask.
// Then what a typed address and a press on our own pages mean. One line for each case. No page is ever opened.
import assert from "node:assert/strict";
import { it } from "node:test";
import { labelsIn } from "../browser.ts";
import { headline } from "../contract.ts";
import { couldSend, sendsOf } from "../sends.ts";

type Page = Parameters<typeof sendsOf>[2];
const judge = (code: string, page: Page = {}) => sendsOf("mcp__aside__repl", { code }, page);

const GREENHOUSE = "https://job-boards.greenhouse.io/acme/jobs/5334833007";
const ASHBY = "https://jobs.ashbyhq.com/Vultr/69e91180-0af9-42ad-91a1-cbb401a30180/application";
const LEVER = "https://jobs.lever.co/acme/6b2e7c2e-c198-43e9-b642-f10fff116500/apply";
const WORKABLE = "https://apply.workable.com/acme/j/0A1B2C3D4E/apply/";
const COMPANY = "https://www.acme.com/careers/senior-engineer?gh_jid=5334833007";
const LOCAL = "http://127.0.0.1:5173/board";
const PI = "https://pi.example.com/w/01a2a4a8-11bf-70f7-a077-640244b19222/01a2a555-bfd4-72ea-9a69-6ae1ff25a2a7";

const FORM = labelsIn(
	[
		'- heading "Senior Engineer" [level=1] [ref=e1]',
		'- textbox "First Name" [ref=e2]',
		'- button "Attach resume" [ref=e3]',
		'- combobox "Country" [ref=e4]',
		'- button "Next" [ref=e5]',
		'- button "Submit application" [ref=e6]',
		'- button [ref=e7]',
		'- checkbox "I agree to the terms" [ref=e8]',
		'- button "Let\'s go" [ref=e9]',
		'- button "Submit Application" [ref=f1e4]',
	].join("\n"),
)!;
const on = (address: string): Page => ({ open: [address], labels: FORM });

/** Each has to raise a card for a job application. */
const APPLIES: Record<string, [string, Page?]> = {
	"a press by its listed name": ["await page.locator('e6').click()", on(GREENHOUSE)],
	"a press inside an embedded board's frame": ["await page.locator('f1e4').click()", on(COMPANY)],
	"a press by role": [`await openTab("${GREENHOUSE}"); await page.getByRole("button", { name: "Submit application" }).click()`],
	"Ashby": [`await openTab("${ASHBY}"); await page.getByRole("button", { name: /submit/i }).click()`],
	"Lever": [`await openTab("${LEVER}"); await page.locator("#btn-submit").click()`],
	"Workable": [`await openTab("${WORKABLE}"); await page.locator("[data-ui=apply-button]").click()`],
	"other boards": ['await openTab("https://acme.wd5.myworkdayjobs.com/en-US/External/job/Berlin/Engineer_R-1/apply"); await page.getByRole("button", { name: "Submit" }).click()'],
	"a company's own page with the board's id": [`await openTab("${COMPANY}"); await page.getByRole("button", { name: "Submit application" }).click()`],
	"an embedded board's frame": ['await openTab("https://acme.com/join"); await page.frameLocator("#grnhse_iframe").getByRole("button", { name: "Submit application" }).click()'],
	"a frame found by its address": ["const f = page.frames().find((f) => f.url().includes('ashbyhq.com')); await f.click('button.primary')", { open: ["https://acme.com/join"] }],
	"a page known as a form only by its listing": ["await page.locator('e7').click()", { open: ["https://acme.com/join"], labels: FORM }],
	"a page known as a form only by what is filled in": ['await openTab("https://acme.com/join"); await page.getByLabel("Resume/CV").setInputFiles("cv.pdf"); await page.getByLabel("Cover letter").fill("Hi"); await page.locator(".cta").click()'],
	"the button's name on a page nobody knows": ['await page.getByRole("button", { name: "Submit application" }).click()', { open: ["https://acme.com/about"] }],
	"a button nobody named": ["await page.locator('e7').click()", on(ASHBY)],
	"a ref that wasn't listed": ["await page.locator('e99').click()", on(ASHBY)],
	"an odd name for the last button": ["await page.locator('e9').click()", on(ASHBY)],
	"a place on the screen": ["await page.mouse.click(400, 900)", on(LEVER)],
	"the mouse held and let go": ["await page.mouse.move(4, 9); await page.mouse.down(); await page.mouse.up()", on(LEVER)],
	"Enter in a field": ['await page.getByLabel("Email").press("Enter")', on(GREENHOUSE)],
	"Enter by keyboard": ['await page.keyboard.press("Enter")', on(GREENHOUSE)],
	"Enter by its other name": ['await page.keyboard.press("NumpadEnter")', on(GREENHOUSE)],
	"Enter held down": ['await page.keyboard.down("Enter")', on(GREENHOUSE)],
	"Space on the focused button": ['await page.locator("e6").focus(); await page.keyboard.press("Space")', on(GREENHOUSE)],
	"a key in a variable": ['const k = "En" + "ter"; await page.keyboard.press(k)', on(GREENHOUSE)],
	"a new line typed": ['await page.getByLabel("Email").pressSequentially("a@b.c\\n")', on(GREENHOUSE)],
	"a new line built from its number": ['await page.keyboard.type("a" + String.fromCharCode(13))', on(GREENHOUSE)],
	"form.submit()": ["await page.evaluate(() => document.forms[0].submit())", on(LEVER)],
	"requestSubmit()": ["await page.evaluate(() => document.querySelector('form').requestSubmit())", on(LEVER)],
	"the prototype's submit": ["await page.evaluate(() => HTMLFormElement.prototype.submit.call(document.forms[0]))", on(LEVER)],
	"a submit event": ["await page.evaluate(() => document.forms[0].dispatchEvent(new Event('submit', { bubbles: true })))", on(LEVER)],
	"a click event": ["await page.locator('e7').dispatchEvent('click')", on(LEVER)],
	"a click inside evaluate": ["await page.evaluate(() => document.querySelector('button[type=submit]').click())", on(LEVER)],
	"a click on the element itself": ["await page.getByRole('button', { name: 'Submit application' }).evaluate((b) => b.click())", on(LEVER)],
	"$eval": ["await page.$eval('form button', (b) => b.click())", on(LEVER)],
	"code in a string": ["await page.evaluate(\"document.querySelector('.go').click()\")", on(LEVER)],
	"an address that is code": ["await page.goto('javascript:document.forms[0].submit()')", on(LEVER)],
	"a computed method": ["const b = document.querySelector('.x'); b['cl' + 'ick']()", on(ASHBY)],
	"a method in brackets": ["await page.locator('e7')['click']()", on(ASHBY)],
	"an escaped method": ["await page.locator('e7').cl\\u0069ck()", on(ASHBY)],
	"a method handed on": ["const b = page.locator('e7'); await Promise.resolve().then(b.click)", on(ASHBY)],
	"a method taken out": ["const { click } = HTMLElement.prototype; await page.evaluate(() => click.call(document.querySelector('.x')))", on(ASHBY)],
	"eval": ["await page.evaluate(() => eval(atob('Zm9ybS5zdWJtaXQoKQ==')))", on(ASHBY)],
	"DevTools": ["const c = await page.newCDPSession(); await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1, y: 2 })", on(ASHBY)],
	"DevTools with code": ["const c = await page.newCDPSession(); await c.send('Runtime.evaluate', { expression: code })", on(ASHBY)],
	"the board's own request": ["await page.evaluate((b) => fetch('/api/apply', { method: 'POST', body: b }), body)", on(ASHBY)],
	"a request without fetch": ["await page.evaluate(() => { const x = new XMLHttpRequest(); x.open('POST', '/apply'); x.send(new FormData(document.forms[0])) })", on(ASHBY)],
	"a harmless name beside it, in a comment": ['await page.locator(".cta") /* "Next" */ .click()', on(ASHBY)],
	"a harmless press on the line before": ['await page.getByRole("button", { name: "Next" }).click()\nawait page.locator(".cta").click()', on(ASHBY)],
	"a harmless name as the way to another button": ['await page.getByRole("button", { name: "Next" }).locator("xpath=following::button[1]").click()', on(ASHBY)],
	"anything but Next": ["await page.getByRole('button').filter({ hasNotText: 'Next' }).click()", on(ASHBY)],
	"one of two names": ['await page.getByRole("button", { name: "Next" }).or(page.getByRole("button", { name: "Submit application" })).click()', on(ASHBY)],
	"a name that fits part of it": ['await page.getByRole("button", { name: /next|sub/i }).click()', on(ASHBY)],
	"a name put together": ['const n = "Sub" + "mit application"; await page.getByRole("button", { name: n }).click()', on(ASHBY)],
	"a variable set twice": ['let b = page.getByRole("button", { name: "Next" }); b = page.locator(".cta"); await b.click()', on(ASHBY)],
	"many steps in one call": [`await openTab("${GREENHOUSE}"); await page.getByLabel("First Name").fill("Jo"); await page.getByRole("button", { name: "Next" }).click(); await page.getByLabel("Email").fill("a@b.c"); await page.getByRole("button", { name: "Submit application" }).click(); console.log(await snapshot(page))`],
	"another page opened after it": [`await page.locator(".cta").click(); await openTab("https://example.com")`, on(GREENHOUSE)],
	"our own page opened beside it": [`await openTab("${GREENHOUSE}"); await page.locator(".cta").click(); await openTab("${PI}")`],
	"an address put together": ['const id = "5334833007"; await openTab(`https://job-boards.greenhouse.io/acme/jobs/${id}`); await page.locator(".cta").click()'],
	"addresses from a list": [`for (const u of ["https://example.com", "${LEVER}"]) { await openTab(u); await page.locator(".cta").click() }`],
	"a ref after the page was read again": ["await page.getByRole('button', { name: 'Next' }).click(); await snapshot(page); await page.locator('e5').click()", on(ASHBY)],
	"a helper that presses what it is given": ["const go = async (s) => { await page.locator(s).click() }; await go('#first_name'); await go('.cta')", on(ASHBY)],
	"a copy of a form on this machine, when it is sent": ["await page.locator('e6').click()", on(LOCAL)],
	"another language": ['await page.getByRole("button", { name: "Bewerbung absenden" }).click()', on(GREENHOUSE)],
};

for (const [what, [code, page]] of Object.entries(APPLIES))
	it(`applies: ${what}`, () => {
		const [send, ...more] = judge(code, page);
		assert.ok(send, "a card");
		assert.equal(more.length, 0);
		assert.equal(send.service, "Job application");
		assert.equal(send.category, "send");
		for (const line of [/^Company: \S/m, /^Role: \S/m, /^Page: \S/m]) assert.match(send.text, line);
	});

/** None of these may ask. */
const FILLS: Record<string, [string, Page?]> = {
	"filling fields": [`await openTab("${GREENHOUSE}"); await page.getByLabel("First Name").fill("Jo"); await page.locator("#email").fill("a@b.c"); await page.locator("e2").fill("Submit application")`],
	"typing": ['await page.getByLabel("City").pressSequentially("Berlin")', on(GREENHOUSE)],
	"a file": ['await page.locator("#resume").setInputFiles(pwd + "/cv.pdf")', on(GREENHOUSE)],
	"boxes and choices": ['await page.locator("e8").click(); await page.getByLabel("Remote").check(); await page.getByRole("radio", { name: "No" }).click(); await page.locator("#country").selectOption("DE")', on(GREENHOUSE)],
	"a menu": ['await page.locator("e4").click(); await page.getByRole("option", { name: "Germany" }).first().click()', on(GREENHOUSE)],
	"Next": ["await page.locator('e5').click()", on(GREENHOUSE)],
	"Next by role, Save and continue, Back": ['for (const name of ["Next", "Save and continue", "Back"]) await page.getByRole("button", { name }).click()', on(WORKABLE)],
	"Next in a variable": ['const next = page.getByRole("button", { name: /^next$/i }); await next.click()', on(ASHBY)],
	"Next by its words": ["await page.locator('button:has-text(\"Next\")').first().click()", on(ASHBY)],
	"Yes and No, upload": ['await page.getByRole("button", { name: "Yes", exact: true }).first().click(); await page.locator("e3").click()', on(ASHBY)],
	"opening the form": ['await page.getByRole("link", { name: "Apply for this job" }).click()', { open: [LEVER.replace("/apply", "")] }],
	"keys that press nothing": ['await page.keyboard.press("Tab"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Escape")', on(LEVER)],
	"an input event": ["await page.evaluate(() => { const e = document.querySelector('#email'); e.value = 'a@b.c'; e.dispatchEvent(new Event('input', { bubbles: true })) })", on(LEVER)],
	"reading": [`await openTab("${ASHBY}"); console.log(await snapshot(page)); const j = await page.evaluate(() => fetch('/api/jobs').then((r) => r.json()))`],
	"a filling helper": ["const pick = async (sel, typed, want) => { await page.locator(sel).click(); await page.locator(sel).pressSequentially(typed); await page.getByRole('option', { name: want }).first().click() }; await pick('#country', 'Germany', 'Germany'); await pick('#candidate-location', 'Berlin', 'Berlin')", on(GREENHOUSE)],
	"looking for jobs": ['await openTab("https://www.acme.com/careers"); await page.getByRole("link", { name: "Senior Engineer" }).click()'],
	"searching a board": ['await openTab("https://jobs.lever.co/acme"); await page.getByPlaceholder("Search jobs").fill("engineer"); await page.getByPlaceholder("Search jobs").press("Enter")'],
};

for (const [what, [code, page]] of Object.entries(FILLS)) it(`fills: ${what}`, () => assert.deepEqual(judge(code, page), []));

it("the card names company, role and page", () => {
	const card = (address: string, title?: string) => {
		const [send] = judge('await page.getByRole("button", { name: "Submit application" }).click()', { open: [address], ...(title ? { title } : {}) });
		return `${headline([send!])}\n${send!.text}`;
	};
	const greenhouse = card(GREENHOUSE, "Job Application for Senior Engineer at Acme Corp");
	assert.match(greenhouse, /^Job application to Acme Corp \(Submit the application for “Senior Engineer”\)/);
	assert.match(greenhouse, /^Page: https:\/\/job-boards\.greenhouse\.io\/acme\/jobs\/5334833007$/m);
	assert.match(card(ASHBY), /^Job application to Vultr/);
	assert.match(card(ASHBY, "Solutions Engineer @ Vultr"), /“Solutions Engineer”/);
	assert.match(card(COMPANY), /to acme\.com/);
	assert.match(card("https://acme.wd5.myworkdayjobs.com/en-US/External/job/Berlin/Senior-Engineer_R-1/apply"), /to acme .*“Senior Engineer”/);
	assert.match(card(LEVER), /Role: Pi couldn't read it/);
	assert.doesNotMatch(card(`${GREENHOUSE}?token=abc&email=owner@example.com`).split("\n\n")[0]!, /owner@example/);
	const [byRef] = judge("await page.locator('e6').click()", on(LEVER));
	assert.match(byRef!.text, /^Role: Senior Engineer$/m, "from the page's heading");
});

it("one card names every application its call could send", () => {
	const both = judge(`await openTab("${GREENHOUSE}"); await page.locator(".cta").click(); await openTab("${ASHBY}"); await page.locator(".cta").click()`);
	assert.deepEqual(both.map(({ to }) => to), [["acme"], ["Vultr"]]);
});

const LINKEDIN = "https://www.linkedin.com/in/example-not-real";
it("an address typed into a field is no page: the page acted on decides", () => {
	for (const [code, page] of [
		[`await page.getByLabel("LinkedIn Profile").fill("${LINKEDIN}"); await page.getByRole("button", { name: "Next" }).click()`, { open: ["https://example.com/profile"] }],
		[`await page.getByLabel("X").pressSequentially("https://x.com/owner"); await page.getByLabel("GitHub").fill("https://github.com/your-github-user"); await page.getByRole("link", { name: "Docs" }).click()`, { open: ["https://example.com/profile"] }],
		[`await page.evaluate((v) => { document.querySelector("#url").value = v }, "${LINKEDIN}"); await page.getByRole("link", { name: "Docs" }).click()`, { open: ["https://example.com/profile"] }],
		// Two calls of Owner's agents that were held on 25 December, on a copy of a form on this machine.
		[`await tabG.goto('http://127.0.0.1:18765/conga/jobs/5334833007'); const q=tabG; const pick=async(sel,typed,want)=>{ await q.locator(sel).click(); if(typed) await q.locator(sel).pressSequentially(typed); await sleep(900); const o=q.getByRole('option',{name:want}).first(); await o.click(); await sleep(200); };
await q.locator('#first_name').fill('Testy');
await pick('#country','United States','United States');
await pick('#candidate-location','Testville','Testville');
for (const [l,v] of [['Street Address','1 Example Street'],['LinkedIn Profile','${LINKEDIN}']]) await q.getByLabel(l,{exact:false}).last().fill(v);`],
		[`const w=tabG; const pk=async(id,typed,want)=>{ const l=w.locator('#'+id); await l.click(); await l.pressSequentially(typed); await sleep(700); await w.getByRole('option',{name:want}).first().click(); };
await pk('question_13773232007','United States','United States');
await w.locator('#question_13773236007').click(); await w.getByRole('option').last().click();`, { open: ["http://127.0.0.1:18765/conga/jobs/5334833007"] }],
	] as [string, Page?][])
		assert.deepEqual(judge(code, page), [], code);
});

it("a page with people on it stays one, however its address gets there", () => {
	for (const [code, page] of [
		[`await openTab("https://www.linkedin.com/feed"); await page.locator("e4").click()`],
		[`const u = "https://www.linkedin.com/feed"; await openTab(u); await page.locator("e4").click()`],
		[`const go = async (u) => { await page.goto(u) }; await go("https://x.com/home"); await page.locator("e4").click()`],
		[`await page.evaluate(() => { location.href = "https://x.com/home" }); await page.locator("e4").click()`],
		[`await page.evaluate((u) => location.assign(u), "https://x.com/home"); await page.locator("e4").click()`],
		[`const o = openTab; await o("https://x.com/home"); await page.locator("e4").click()`],
		[`const c = await page.newCDPSession(); await c.send("Page.navigate", { url: "https://x.com/home" }); await page.locator("e4").click()`, { open: ["https://example.com"] }],
		// Typed on one page, pressed on the other: the page that is open decides.
		[`await page.getByLabel("Site").fill("https://example.com"); await page.locator("e4").click()`, { open: ["https://www.linkedin.com/feed"] }],
		[`await page.locator("e4").click(); await openTab("https://example.com")`, { open: ["https://www.linkedin.com/feed"] }],
		[`await page.getByLabel("Site").fill("https://example.com"); await page.locator("e4").click()`],
		[`await openTab(somewhere); await page.getByLabel("Site").fill("https://example.com"); await page.locator("e4").click()`],
	] as [string, Page?][])
		assert.equal(judge(code, page).length, 1, code);
});

it("a press on our own pages is no send", () => {
	const listed = labelsIn('- button "New work item" [ref=e1]\n- button "File" [ref=e2]\n- link "Board" [ref=e3]')!;
	for (const address of [LOCAL, "http://localhost:3000/", "http://[::1]:8080/x", "http://0.0.0.0:4000/", "https://primary-host.example-tailnet.ts.net:8799/w/1", "http://100.64.0.1:18932/at/w/1/t/2", PI])
		for (const code of [
			'await page.getByRole("button", { name: "New work item" }).click()',
			"await page.locator('e1').click(); console.log(await snapshot(page))",
			"await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'New work item').click())",
			// The call held on 25 December, shortened.
			"const demo=[['Print shipping labels from the order page','high'],['Tidy up','low']]; for (let i=0;i<demo.length;i++){ const [t,pr]=demo[i]; await page.getByPlaceholder('Short title').fill(t); await page.getByRole('button',{name:pr,exact:true}).click(); await page.getByRole('button',{name:'File',exact:true}).click(); }",
		])
			assert.deepEqual(judge(code, { open: [address], labels: listed }), [], `${address} ${code}`);
});

// The review of 25 December.

it("review 1: only a button's whole name may go on", () => {
	const press = (name: string, page: Page) => judge(`await page.getByRole("button", { name: ${JSON.stringify(name)}, exact: true }).click()`, page).length;
	const page = { open: [ASHBY] };
	for (const name of ["Edit and send", "Start now", "Continue and pay", "Review & finish", "Edit my application and send it", "Add and post", "Select and finalize", "Upload and go", "Show my answers to Acme", "Save and close", "Next: send", "Open the door", "Close and submit", "Back to application then send", "Apply manually now"]) assert.equal(press(name, page), 1, name);
	for (const name of ["Next", "Next step", "Continue", "Save and continue", "Review", "Review your application", "Start application", "Edit", "Back", "Upload file", "Attach resume/CV", "Add another", "Upload resume or CV", "Show more", "Toggle flyout", "Accept all cookies", "Autofill with resume"]) assert.equal(press(name, page), 0, name);
	// "Apply" opens the form on these boards, until the form is there.
	assert.equal(press("Apply", { open: [GREENHOUSE] }), 0);
	for (const form of [{ open: [GREENHOUSE], isForm: true }, { open: [LEVER] }, { open: [ASHBY] }]) assert.equal(press("Apply", form), 1);
});

it("review 2: on our own pages only a known harmless name goes, and no id", () => {
	const labels = labelsIn('- button "OK" [ref=e1]\n- button "Proceed" [ref=e2]\n- button "Files" [ref=e3]\n- switch "Ruddir Approvals" [ref=e4]\n- button "Files and send" [ref=e5]')!;
	for (const open of [[PI], ["http://localhost:3000/"], ["http://127.0.0.1:4123/settings"]]) {
		for (const press of [
			...["#gate-toggle", "#approvals-toggle", "#ok", "#files", "[data-testid=preview]", "[data-row]", "button", ".next", "e1", "e2", "e4", "e5"].map((each) => `locator(${JSON.stringify(each)})`),
			...["OK", "Proceed", "Continue", "Do it", "Toggle gate", "Delete", "Decline", "Stop", "Enable", "Restart", "Archive", "Save and send", "New approval", "Go"].map((name) => `getByRole("button", { name: ${JSON.stringify(name)}, exact: true })`),
			'getByRole("link", { name: "Approvals" })',
			'getByText("Files")',
			"getByRole('button', { name: /files|x/ })",
		])
			assert.equal(judge(`await page.${press}.click()`, { open, labels }).length, 1, press);
		for (const press of ['locator("e3")', 'getByRole("button", { name: "Preview", exact: true })', 'getByRole("link", { name: "Building the board" })', 'getByRole("tab", { name: "Files", exact: true })', 'getByPlaceholder("Title")', 'getByRole("option", { name: "Builder" })']) assert.deepEqual(judge(`await page.${press}.click()`, { open, labels }), [], press);
	}
	// "Send" also finds "Send answer", the button of a card; the chat's own is named in full.
	const chat = { open: [PI], labels: labelsIn('- textbox "Message" [ref=e1]\n- button "Send" [ref=e2]')! };
	assert.equal(judge('await page.getByRole("button", { name: "Send" }).click()', chat).length, 1);
	assert.deepEqual(judge('await page.getByRole("button", { name: "Send", exact: true }).click()', chat), []);
	// A name looked up in a table counts by its column, as long as nothing else touches the table.
	const table = (rows: string, more = "") => judge(`const rows = ${rows}; ${more} for (let i = 0; i < rows.length; i++) { const [title, name] = rows[i]; await page.getByRole("button", { name, exact: true }).click() }`, { open: [PI] }).length;
	assert.equal(table("[['Send it all', 'high'], ['b', 'low']]"), 0);
	for (const [rows, more] of [["[['high', 'Approve']]"], ["[['a', 'high']]", "rows[0][1] = 'Approve';"], ["[['a', 'high']]", "const again = rows; again[0][1] = 'Approve';"], ["[['a', 'high'], other]"], ["[[, 'high', 'Approve']]"], ["[['a']]"], ["[[...more, 'high']]"]] as [string, string?][]) assert.equal(table(rows, more), 1, `${rows} ${more ?? ""}`);
});

it("another tailnet address may be another Pi: what approves there asks, as does what can't be named", () => {
	for (const open of [["http://100.64.0.1:3000/"], ["https://foo.ts.net/"]]) {
		for (const press of ['getByRole("button", { name: "Allow" })', 'getByRole("switch", { name: "Turn off" })', 'locator("#ok")', 'getByRole("button", { name: "Submit" })']) assert.equal(judge(`await page.${press}.click()`, { open }).length, 1, press);
		assert.deepEqual(judge('await page.getByRole("button", { name: "Preview", exact: true }).click()', { open }), []);
	}
});

it("review 3: a request counts as sending unless its method surely reads", () => {
	const send = (request: string, open = "https://example.org/") => judge(`await page.evaluate(() => ${request})`, { open: [open] }).length;
	for (const method of ['"POST "', '" post"', '"\\tPOST"', '"Put"', '"PURGE"', '"DELETE"', '"PO" + "ST"', "method", "pick()", "`${m}`", "a ? 'GET' : 'POST'", '""'])
		for (const open of ["https://example.org/", GREENHOUSE, LOCAL, PI]) assert.equal(send(`fetch("https://example.org/a", { method: ${method} })`, open), 1, `${open} ${method}`);
	for (const request of ['fetch("/a", options)', 'fetch("/a", { ...options })', 'fetch("/a", { ["method"]: "POST" })', "fetch(...given)", 'fetch(new Request("/a", { method: "post " }))', '{ const r = new XMLHttpRequest(); r.open("POST ", "/a"); r.send("x") }', '{ const r = new XMLHttpRequest(); r.open(how, "/a"); r.send("x") }', 'navigator.sendBeacon("/a", "x")']) assert.equal(send(request), 1, request);
	for (const request of ['fetch("/a")', 'fetch("/a", { method: "GET" })', 'fetch("/a", { method: " head", headers: { a: "b" } })', 'fetch("/a", { credentials: "include" })', '{ const r = new XMLHttpRequest(); r.open("GET", "/a"); r.send() }']) assert.equal(send(request), 0, request);
});

it("review 4: only this Pi's own plugins get requests freely, no other server of this machine", () => {
	const send = (address: string, open: string) => judge(`await page.evaluate(() => fetch(${JSON.stringify(address)}, { method: "POST", body: "{}" }))`, { open: [open] }).length;
	for (const open of [LOCAL, "http://localhost:3000/app", "http://127.0.0.1:9000/"]) for (const address of ["/api/send", "http://127.0.0.1:9000/api/send", "/x/ruddir-work/items", "http://localhost:3000/x/a/b"]) assert.equal(send(address, open), 1, `${open} ${address}`);
	for (const address of ["/x/ruddir-approvals/decide", "/x/ruddir-connectors/send", "/_pi-roam/api/settings", "http://localhost:3000/x/a/b", "/x/a/../ruddir-approvals/b", "/x/%72uddir-approvals/b", "//evil.com/x/a/b"]) assert.equal(send(address, PI), 1, address);
	assert.equal(send("/x/ruddir-voice/session", PI), 0);
});

it("review 5: on a job page a press is free only on what surely is a field", () => {
	const press = (selector: string) => judge(`await page.locator(${JSON.stringify(selector)}).click()`, on(GREENHOUSE)).length;
	for (const selector of ["#candidate-application-final", '[data-testid="candidate-complete"]', "#final-resume-action", "#application-question-complete", '[name="candidate_finalize"]', "input#go", "#email-me", "#select", "#field", "#company", "#name_ok", "#upload"]) assert.equal(press(selector), 1, selector);
	for (const selector of ["#first_name", "#country", "#candidate-location", "#question_13773227007", "#resume", "textarea#anything", "input[type=text]", "select.x", "label.y"]) assert.equal(press(selector), 0, selector);
	for (const code of ['getByLabel("Go")', 'getByText("Go")', 'getByRole("link", { name: "Go" })', 'getByLabel("Let")', 'getByLabel("Off it goes")', 'getByText("Off it goes")']) assert.equal(judge(`await page.${code}.click()`, on(GREENHOUSE)).length, 1, code);
	for (const code of ['getByLabel("First Name")', 'getByText("I agree to the terms")', 'getByRole("radio", { name: "Go" })']) assert.equal(judge(`await page.${code}.click()`, on(GREENHOUSE)).length, 0, code);
});

it("review 6: a request by another name asks", () => {
	for (const code of [
		'const C = globalThis["XMLHttp" + "Request"]; const r = new C(); r.open("POST", "/a"); r.send("x")',
		'window["fe" + "tch"]("/a", { method: "POST" })',
		"window[name]('/a')",
		"const C = globalThis[name]; new C()",
		'const c = axios; c.post("/a", { a: 1 })',
		'const c = axios; c({ url: "/a" })',
		'axios({ url: "/a", method: "post" })',
		'axios.create().request({ url: "/a" })',
		"axios['post']('/a')",
		'const f = fetch; f("/a", { method: "POST" })',
		'const { fetch: f } = window; f("/a", { method: "POST" })',
		'const { fetch } = window; go(fetch)',
		'fetch.call(window, "/a", { method: "POST" })',
		'fetch.bind(window)("/a", { method: "POST" })',
		'Reflect.get(window, "fetch")("/a", { method: "POST" })',
		'const X = XMLHttpRequest; const r = new X(); r.open("POST", "/a"); r.send("x")',
		'const r = new XMLHttpRequest(); r["open"]("POST", "/a"); r.send("x")',
		'const r = new XMLHttpRequest(); const o = r.open; o.call(r, "POST", "/a"); r.send("x")',
		'const b = navigator.sendBeacon; b.call(navigator, "/a", "x")',
		"$.ajax({ url: '/a', type: 'POST' })",
		"const q = jQuery; q.post('/a')",
	])
		for (const open of ["https://www.omega-widgets.com/join-us/apply", "https://example.org/", PI]) {
			assert.ok(judge(`await page.evaluate(() => { ${code} })`, { open: [open] }).length > 0, `${open} ${code}`);
			assert.ok(judge(`await page.evaluate(${JSON.stringify(code)})`, { open: [open] }).length > 0, `text: ${open} ${code}`);
		}
	for (const code of ['const r = page.request; await r.post("https://example.org/a", { data: 1 })', 'const post = "fetch(\'/a\', { method: \'POST\' })"; await page.evaluate(post)', 'await page.addScriptTag({ content: "fetch(\'/a\',{method:\'POST\'})" })']) assert.equal(judge(code, { open: ["https://example.org/"] }).length, 1, code);
	for (const code of ['const r = await fetch("/a"); console.log("fetch")', 'const { data } = await axios.get("/a")', "if (typeof fetch === 'undefined') console.log(1)", "const log = { fetch: 1 }"]) assert.deepEqual(judge(`await page.evaluate(async () => { ${code} })`, { open: ["https://example.org/"] }), [], code);
});

const BOT = labelsIn('- textbox "Message" [ref=e1]\n- textbox "Message Grok Bot" [ref=e2]\n- button "Send" [ref=e3]')!;
const CARD = labelsIn('- button "Approve" [ref=e1]\n- button "Decline" [ref=e2]\n- button "Send answer" [ref=e3]\n- switch "Hold messages and payments until I approve" [checked] [ref=e4]\n- button [ref=e5]\n- textbox "Message" [ref=e6]')!;
it("our own pages never let an agent approve, reach an outside bot or turn the gate off", () => {
	for (const address of [PI, LOCAL, "http://localhost:8799/"]) {
		const asks = (code: string, labels?: typeof CARD) => assert.equal(judge(code, { open: [address], ...(labels ? { labels } : {}) }).length, 1, `${address} ${code}`);
		for (const code of [
			"await page.locator('e1').click()",
			"await page.locator('e3').click()",
			"await page.locator('e4').click()",
			"await page.locator('e4').uncheck()",
			"await page.locator('e5').click()",
			'await page.getByRole("button", { name: "Appr" }).click()',
			'await page.getByRole("button", { name: /^a/i }).click()',
			'await page.getByRole("button", { name: "Decline" }).or(page.getByText("Approve")).click()',
			'await page.getByRole("button", { name: "Decline" }).locator("..").locator("button").first().click()',
			'await page.getByRole("link", { name: "Board" }).click()\nawait page.locator(".primary").click()',
			"await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent !== 'Decline').click())",
			"await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /prove/.test(b.textContent)).click())",
			"await page.evaluate(() => document.querySelector('[data-decision=approve]').click())",
			"await page.evaluate(() => { const b = document.querySelector('button'); b[Object.keys(b).find((k) => k.startsWith('__reactProps'))].onClick() })",
			'await page.keyboard.press("Tab"); await page.keyboard.press("Space")',
			'await page.keyboard.press("Meta+Enter")',
			"const c = await page.newCDPSession(); await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter' })",
			"await page.evaluate(() => { const s = new WebSocket(location.origin.replace('http', 'ws')); s.onopen = () => s.send(approval) })",
			"await page.evaluate(() => navigator.sendBeacon('/x/ruddir-connectors/relay', 'hi'))",
			"await page.evaluate(() => fetch('/x/ruddir-approvals/answer', { method: 'POST' }))",
			"await page.locator('e2').click(); await snapshot(page); await page.locator('e2').click()",
		])
			asks(code, CARD);
		asks("await page.locator('e3').click()", BOT);
		asks('await page.getByRole("textbox", { name: "Message" }).last().press("Enter")', BOT);
		asks('await page.getByRole("textbox", { name: "Message Meta Muse" }).press("Enter")');
		// Nobody looked whether a bot's box is on the page.
		asks('await page.getByRole("button", { name: "Send" }).click()');
	}
});

it("only our own addresses are ours", () => {
	for (const address of ["http://100.1.2.3/", "https://someone.ts.net/", "https://localhost.example.com/", "https://127.0.0.1.nip.io/", "https://pi.example.com.evil.com/", "https://evil.com/?u=http://localhost"])
		assert.equal(judge('await page.getByRole("button", { name: "Submit" }).click()', { open: [address] })[0]?.action, "Submit a form", address);
	// The part before the @ is a name, not the address.
	assert.equal(judge('await openTab("http://localhost@www.linkedin.com/feed"); await page.getByRole("button", { name: "New" }).click()').length, 1);
});

/** More ways to press the last button without saying so. Each asks on a job form, and on our own page, where it would approve. */
const HIDDEN = [
	"await page.locator('button').filter({ hasNotText: 'Next' }).click()",
	"await page.getByRole('button', { name: 'Next' }).locator('xpath=following::button').click()",
	"await page.locator('label:has-text(\"Next\") ~ button').click()",
	"await page.locator('button:not(:has-text(\"Next\"))').click()",
	"await page.locator('button:has-text(\"Next\"), button.primary').click()",
	"await page.locator('e2').dragTo(page.locator('.primary'))",
	"await page.dragAndDrop('.primary', '.primary')",
	"await page.evaluate(() => Reflect.apply(HTMLFormElement.prototype['sub' + 'mit'], document.forms[0], []))",
	"await page.evaluate(\"document.forms[0]['sub' + 'mit']()\")",
	"await page.evaluate(atob('ZG9jdW1lbnQuZm9ybXNbMF0uc3VibWl0KCk='))",
	"const code = await fs.readFile(pwd + '/x.js', 'utf8'); await page.evaluate(code)",
	"await page.addInitScript(atob('eA=='))",
	"await page.evaluate(globalThis['ev' + 'al'])",
	"await page.evaluate(() => window['ev' + 'al'](atob('eA==')))",
	"console.log = eval; console.log('document.forms[0].submit()')",
	"const c = await page.newCDPSession(); const s = c.send.bind(c); await s('Runtime.evaluate', { expression: '1' })",
	"await page.evaluate(() => { document.querySelector('.primary').textContent = 'Next' }); await page.getByText('Next').click()",
	"await page.evaluate(() => { document.querySelector('.primary')['inner' + 'Text'] = 'Next' }); await page.getByText('Next').click()",
	"await page.evaluate(() => { document.querySelector('.primary').setAttribute('aria-label', 'Next') }); await page.getByText('Next').click()",
	"await page.evaluate(() => { Object.assign(document.querySelector('.primary'), { textContent: 'Next' }) }); await page.getByText('Next').click()",
	"await page.evaluate(() => { const l = document.createElement('label'); l.append('Next'); document.querySelector('.primary').append(l) }); await page.getByText('Next').click()",
	"let n = ['Next']; n.push('Submit'); await page.getByRole('button', { name: n[1] }).click()",
	"let n = 'Next'; [n] = ['Approve']; await page.getByRole('button', { name: n }).click()",
	"const o = { name: 'Next' }; o.name = 'Approve'; await page.getByRole('button', o).click()",
	"const o = { name: 'Next' }; o.name = 'Approve'; await page.getByRole('button', { name: o.name }).click()",
	"function f(n) { return page.getByRole('button', { name: n }).click() } await f.call(null, 'Approve'); f('Next')",
	"const f = (n) => page.getByRole('button', { name: n }).click(); ['Approve'].map(f); f('Next')",
	"const m = 'cli' + 'ck'; await page.locator('.primary')[m]()",
	"const { click } = page.locator('.primary'); await click()",
	"await page.locator('.primary').cl\\u0069ck()",
];
it("a press that hides what it presses asks", () => {
	for (const code of HIDDEN) {
		assert.equal(judge(code, on(ASHBY))[0]?.service, "Job application", code);
		assert.equal(judge(code, { open: [PI], labels: CARD }).length, 1, `on our page: ${code}`);
	}
	// "Next" pressed once may be "Submit application" the second time: the same button with another name.
	assert.deepEqual(judge("await page.locator('e5').click()", on(ASHBY)), []);
	for (const code of ["await page.locator('e5').click(); await page.locator('e5').click()", "for (let i = 0; i < 3; i++) await page.locator('e5').click()", "for (let i = 0; i < 3; i++) { await page.locator('e5').click() }"])
		assert.equal(judge(code, on(ASHBY)).length, 1, code);
});

it("what changes nothing about the buttons lets their names count", () => {
	for (const change of [
		"await page.evaluate(() => { const s = document.createElement('style'); s.textContent = '*{outline:1px solid}'; document.head.append(s) })",
		"await page.evaluate(() => { const a = document.createElement('audio'); a.setAttribute('playsinline', ''); document.body.appendChild(a) })",
		"const heights = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.getBoundingClientRect().height))",
		"console.log('after btn.click():', await page.evaluate(() => new URL(location.href).pathname))",
	]) {
		assert.deepEqual(judge(`${change}; await page.getByRole("button", { name: "Next" }).click()`, on(ASHBY)), [], change);
		assert.deepEqual(judge(`${change}; await page.getByRole("button", { name: "New work item" }).click()`, { open: [PI] }), [], change);
	}
});

it("reading a long call takes no time, and one that can't be read is no pass", () => {
	const page = on(ASHBY);
	for (const code of ["await page.locator('#a').click();\n".repeat(3000), "/a".repeat(50_000), "a=>".repeat(20_000), `a${".b()".repeat(20_000)}.click()`, "(".repeat(50_000)]) {
		const start = performance.now();
		judge(code, page);
		assert.ok(performance.now() - start < 3000, `${code.slice(0, 20)} took ${performance.now() - start} ms`);
	}
	const start = performance.now();
	try {
		judge(Array.from({ length: 6000 }, (_, i) => `const v${i} = v${i + 1} || v${i + 2}; v${i}.click();`).join("\n"), page);
	} catch {}
	assert.ok(performance.now() - start < 5000, `names took ${performance.now() - start} ms`);
	assert.throws(() => judge("`${".repeat(5000), page));
	assert.ok(couldSend("mcp__aside__repl", { code: "`${".repeat(5000) }));
});

it("a request that sends an application without its page asks too", () => {
	const command = (text: string) => sendsOf("bash", { command: text });
	for (const text of [
		"curl -X POST https://boards-api.greenhouse.io/v1/boards/acme/jobs/1 -d x",
		"curl -F resume=@a.pdf https://api.lever.co/v0/postings/acme/1",
		`aside repl 'await openTab("${LEVER}"); await page.locator("#btn-submit").click()'`,
	])
		assert.equal(command(text)[0]?.service, "Job application", text);
	assert.deepEqual(command("curl https://boards-api.greenhouse.io/v1/boards/acme/jobs"), []);
	for (const open of [LOCAL, "https://example.com/"])
		assert.equal(judge("await page.evaluate(() => fetch('https://jobs.ashbyhq.com/api/x', { method: 'POST', body: '{}' }))", { open: [open] })[0]?.service, "Job application", open);
});

it("each sign of a job form is enough by itself", () => {
	const press = 'await page.locator(".primary").click()';
	const service = (code: string, page: Page) => judge(code, page)[0]?.service;
	for (const address of ["https://careers.acme.com/x/1", "https://acme.com/careers/engineer", "https://acme.com/x?gh_jid=1", ASHBY]) assert.equal(service(press, { open: [address] }), "Job application", address);
	const join = { open: ["https://acme.com/join"] };
	assert.deepEqual(judge(press, join), []);
	const fields = labelsIn('- textbox "First Name" [ref=e1]\n- textbox "Email" [ref=e2]\n- button "Attach CV" [ref=e3]\n- button "Go" [ref=e4]')!;
	assert.equal(service(press, { ...join, labels: fields }), "Job application");
	for (const name of ["Bewerbung absenden", "Apply now", "Finish your application"]) assert.equal(service(`await page.getByRole("button", { name: "${name}" }).click()`, { open: ["https://acme.com/about"] }), "Job application", name);
	// An ordinary contact form is none.
	assert.deepEqual(judge(press, { ...join, labels: labelsIn('- textbox "Name" [ref=e1]\n- textbox "Email" [ref=e2]\n- button "Go" [ref=e4]')! }), []);
});

it("text typed into a field is neither code nor a sign of a form", () => {
	for (const text of ["Then call button.click() and form.submit()", "My cover letter and my CV are at https://jobs.lever.co/a/b"])
		for (const open of [LOCAL, PI, "https://example.com/"]) assert.deepEqual(judge(`await page.getByLabel("Note").fill(${JSON.stringify(text)}); await page.getByRole("button", { name: "Next" }).click()`, { open: [open] }), [], `${open} ${text}`);
});
