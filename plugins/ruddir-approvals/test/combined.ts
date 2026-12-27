// Calls made by combining buttons' names, pages and ways to press, for the comparison in `known.test.ts`. The frozen verdicts
// go by their order: after a change here, build the fixture anew with the gate of 25 December (`known-calls.mts`).

const NAMES =
	"Send|Post|Publish|Tweet|Reply|Comment|Invite|Pay|Buy|Order|Checkout|Subscribe|Donate|Share|Approve|Connect|Follow|RSVP|Book|Join|Submit|Next|Continue|Save|Files|Preview|New work item|Allow|Confirm|OK|Proceed|Turn off|Gate|Decline|Edit|Review|Upload|Yes|Close|Edit and send|Save and share|New post|Post next".split("|");
const PAGES = [
	"https://pi.example.com/w/abc/123",
	"https://pi.example.com/settings",
	"http://localhost:3000/app",
	"http://127.0.0.1:9000/",
	"https://primary-host.example-tailnet.ts.net/x",
	"http://100.64.0.1:8791/",
	"http://100.64.0.1:3000/",
	"https://foo.ts.net/",
	"https://example.org/",
	"https://github.com/a/b/issues/1",
	"https://www.linkedin.com/feed/",
	"https://mail.google.com/mail/u/0/",
	"https://x.com/home",
	"https://jobs.lever.co/a/b/apply",
	"https://boards.greenhouse.io/a/jobs/1",
	"https://acme.com/careers/x",
	"",
];
const WAYS: Readonly<Record<string, (name: string, page: string) => string>> = {
	button: (name) => `await page.getByRole("button", { name: "${name}" }).click()`,
	exact: (name) => `const b = page.getByRole("button", { name: "${name}", exact: true }); await b.click()`,
	text: (name) => `await page.getByText("${name}").click()`,
	label: (name) => `await page.getByLabel("${name}").click()`,
	link: (name) => `await page.getByRole("link", { name: "${name}" }).click()`,
	"has-text": (name) => `await page.click('button:has-text("${name}")')`,
	attribute: (name) => `await page.locator('[aria-label="${name}"]').click()`,
	id: (name) => `await page.locator("#${name.toLowerCase().replaceAll(" ", "-")}").click()`,
	menu: (name) => `await page.getByRole("menuitem", { name: "${name}" }).click()`,
	tick: (name) => `await page.getByRole("checkbox", { name: "${name}" }).check()`,
	enter: (name) => `await page.getByRole("textbox", { name: "${name}" }).press("Enter")`,
	field: (name) => `await page.getByRole("textbox", { name: "${name}" }).click()`,
	shortcut: (name) => `await page.getByPlaceholder("${name}").press("Control+Enter")`,
	"after a move": (name, page) => `await openTab("https://example.org/"); await page.goto("${page || "https://a.example"}"); await page.getByText("${name}").click()`,
	request: (name) => `await page.evaluate(() => fetch("/api/${name.replaceAll(" ", "")}", { method: "POST", body: "x" }))`,
};

export const COMBINED: readonly { readonly name: string; readonly page: string; readonly way: string; readonly code: string }[] = PAGES.flatMap((page) =>
	NAMES.flatMap((name) => Object.entries(WAYS).map(([way, code]) => ({ name, page, way, code: code(name, page) }))),
);
