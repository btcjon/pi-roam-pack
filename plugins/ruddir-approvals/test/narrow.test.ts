// Tests for the narrowed Rule 2 Aside browser gate per Owner's ruling.
import assert from "node:assert/strict";
import { it } from "node:test";
import { labelsIn } from "../browser.ts";
import { sendsOf } from "../sends.ts";

type Page = Parameters<typeof sendsOf>[2];
const judge = (code: string, page: Page = {}) => sendsOf("mcp__aside__repl", { code }, page);

it("allows routine AI chat interactions on chatgpt.com, claude.ai, gemini.google.com, perplexity.ai", () => {
	for (const url of [
		"https://chatgpt.com/",
		"https://chatgpt.com/c/abc-123",
		"https://claude.ai/new",
		"https://gemini.google.com/app",
		"https://www.perplexity.ai/",
	]) {
		const page: Page = { open: [url] };
		for (const code of [
			'await page.getByRole("button", { name: "Send" }).click()',
			'await page.getByRole("button", { name: "Send prompt" }).click()',
			'await page.getByRole("button", { name: "Submit" }).click()',
			'await page.locator("textarea").fill("Compare these options"); await page.keyboard.press("Meta+Enter")',
			'await page.locator("textarea").type("hello\\n")',
			'await page.locator("e4").click()',
			'await page.evaluate(() => fetch("/api/conversation", { method: "POST", body: "{}" }))',
		]) {
			assert.deepEqual(judge(code, page), [], `${url}: ${code}`);
		}
	}
});

it("allows opening and clicking Send on chatgpt.com in one call", () => {
	const code = 'await openTab("https://chatgpt.com"); await page.locator("#prompt-textarea").fill("Hi"); await page.getByRole("button", { name: "Send" }).click()';
	assert.deepEqual(judge(code), []);
});

it("allows routine web research and non-high-stakes button clicks on general sites", () => {
	for (const url of ["https://example.com/", "https://developers.cloudflare.com/workers/", "https://github.com/facebook/react"]) {
		const page: Page = { open: [url] };
		for (const code of [
			'await page.getByRole("button", { name: "Search" }).click()',
			'await page.getByRole("link", { name: "Join" }).click()',
			'await page.getByRole("button", { name: "Share" }).click()',
			'await page.getByRole("button", { name: "Follow" }).click()',
			'await page.getByRole("button", { name: "Connect" }).click()',
			'await page.keyboard.press("Meta+Enter")',
		]) {
			assert.deepEqual(judge(code, page), [], `${url}: ${code}`);
		}
	}
});

it("still hard-blocks high-stakes browser actions across all 5 categories", () => {
	// 1. Real people sends: email, SMS, DMs, messaging apps
	for (const [url, code] of [
		["https://mail.google.com/mail/u/0/#inbox", 'await page.getByRole("button", { name: "Send" }).click()'],
		["https://outlook.office.com/mail/", 'await page.getByRole("button", { name: "Send" }).click()'],
		["https://app.slack.com/client/T1/C1", 'await page.keyboard.type("hi\\n")'],
		["https://discord.com/channels/1/2", 'await page.locator("e4").click()'],
		["https://web.whatsapp.com/", 'await page.getByRole("button", { name: "Send" }).click()'],
		["https://messages.google.com/web", 'await page.locator("e4").click()'],
		["https://www.linkedin.com/messaging/", 'await page.getByRole("button", { name: "Send" }).click()'],
	] as const) {
		assert.ok(judge(code, { open: [url] }).length > 0, `people send should block: ${url}`);
	}

	// 2. Job application submits (Greenhouse, Cloudflare careers, Lever, Ashby, Workday)
	const submitLabels = labelsIn('- button "Submit application" [ref=e1]\n- button "Next" [ref=e2]')!;
	for (const [url, code] of [
		["https://boards.greenhouse.io/acme/jobs/123", 'await page.locator("e1").click()'],
		["https://careers.cloudflare.com/jobs/123/apply", 'await page.getByRole("button", { name: "Submit application" }).click()'],
		["https://jobs.lever.co/acme/123/apply", 'await page.getByRole("button", { name: "Submit" }).click()'],
		["https://jobs.ashbyhq.com/acme/123/application", 'await page.getByRole("button", { name: "Submit" }).click()'],
		["https://acme.myworkdayjobs.com/en-US/jobs/job/123/apply", 'await page.getByRole("button", { name: "Submit" }).click()'],
	] as const) {
		const res = judge(code, { open: [url], labels: submitLabels });
		assert.ok(res.length > 0 && res[0]?.service === "Job application", `job submit should block: ${url}`);
	}

	// 3. Money / checkout / billing / banking
	for (const [url, code] of [
		["https://checkout.stripe.com/c/pay/cs_test", 'await page.getByRole("button", { name: "Pay" }).click()'],
		["https://www.paypal.com/checkoutnow", 'await page.locator("e4").click()'],
		["https://checkout.shopify.com/123", 'await page.getByRole("button", { name: "Complete order" }).click()'],
		["https://chatgpt.com/settings/billing", 'await page.getByRole("button", { name: "Upgrade plan" }).click()'],
		["https://chatgpt.com/", 'await page.getByRole("button", { name: "Checkout" }).click()'],
		["https://chatgpt.com/", 'await page.evaluate(() => fetch("https://api.stripe.com/v1/charges", { method: "POST" }))'],
	] as const) {
		assert.ok(judge(code, { open: [url] }).length > 0, `money should block: ${url} ${code}`);
	}

	// 4. Public posts / publishes
	for (const [url, code] of [
		["https://x.com/compose/post", 'await page.getByRole("button", { name: "Post" }).click()'],
		["https://www.linkedin.com/feed/", 'await page.getByRole("button", { name: "Post" }).click()'],
		["https://www.reddit.com/submit", 'await page.getByRole("button", { name: "Post" }).click()'],
		["https://github.com/facebook/react/issues/new", 'await page.getByRole("button", { name: "Submit new issue" }).click()'],
		["https://sites.example.com/my-site", 'await page.getByRole("button", { name: "Publish" }).click()'],
	] as const) {
		assert.ok(judge(code, { open: [url] }).length > 0, `publish should block: ${url} ${code}`);
	}

	// 5. Irreversible deletes & access / keys
	for (const [url, code] of [
		["https://my.1password.com/vaults", 'await page.locator("e4").click()'],
		["https://github.com/your-github-user/repo/settings/keys", 'await page.getByRole("button", { name: "Add deploy key" }).click()'],
		["https://github.com/your-github-user/repo/settings", 'await page.locator("e4").click()'],
		["https://chatgpt.com/", 'await page.getByRole("button", { name: "Delete account" }).click()'],
		["https://chatgpt.com/", 'await page.getByRole("button", { name: "Revoke API key" }).click()'],
		["https://example.com/", 'await page.getByRole("button", { name: "Delete repo" }).click()'],
	] as const) {
		assert.ok(judge(code, { open: [url] }).length > 0, `delete/key should block: ${url} ${code}`);
	}
});

it("regression: safeAIRequest fails closed on dynamic, protocol-relative, mixed-case, ws:, and billing URLs", () => {
	const page: Page = { open: ["https://chatgpt.com/"] };
	for (const code of [
		'await page.evaluate((u) => fetch(u, { method: "POST" }), targetUrl)',
		'await page.evaluate(() => fetch("//evil.com/steal", { method: "POST" }))',
		'await page.evaluate(() => fetch("HTTPS://api.stripe.com/v1/charges", { method: "POST" }))',
		'await page.evaluate(() => fetch("wss://chatgpt.com/ws", { method: "POST" }))',
		'await page.evaluate(() => fetch("/settings/billing", { method: "POST" }))',
		'await page.evaluate(() => fetch("/api/../billing/upgrade", { method: "POST" }))',
	]) {
		assert.ok(judge(code, page).length > 0, `request should block: ${code}`);
	}
	assert.deepEqual(judge('await page.evaluate(() => fetch("/api/conversation", { method: "POST", body: "{}" }))', page), []);
});

it("regression: typing prompt text mentioning buy, order, or 2FA on AI sites is allowed", () => {
	for (const url of ["https://chatgpt.com/", "https://claude.ai/new"]) {
		const page: Page = { open: [url] };
		for (const code of [
			'await page.locator("#prompt-textarea").type("Help me buy groceries and set up 2FA\\n")',
			'await page.getByRole("textbox", { name: "Ask anything" }).pressSequentially("compare order options\\n")',
		]) {
			assert.deepEqual(judge(code, page), [], `${url}: ${code}`);
		}
	}
});
