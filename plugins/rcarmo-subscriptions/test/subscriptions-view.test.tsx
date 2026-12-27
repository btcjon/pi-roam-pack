import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as context,
	type KindName,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
} from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { PageRoot } from "@earendil-works/pi-roam/v1/web/kit";
import { waitFor } from "@testing-library/dom";
import { type SubscriptionAccount, Subscriptions } from "../contract.ts";
import { PlanChoicePreference, UsageHistoryReader } from "../usage-contract.ts";
import { summarize } from "../usage-ledger.ts";
import subscriptionsWeb from "../web.tsx";

const pi = ids.workspace("pi");
const ownerPerson = ids.person("owner");

const claudeId = ids.thing("claude", ModelProvider);
const openaiId = ids.thing("openai", ModelProvider);

const CLAUDE: SubscriptionAccount = {
	providerId: claudeId,
	thingKind: "pi.providers.anthropic" as KindName,
	accountName: "Anthropic",
	provider: "anthropic",
	stale: false,
	error: null,
	usage: {
		plan: null,
		checkedAt: "2026-12-26T15:00:00Z",
		allowed: null,
		limitReached: null,
		windows: [
			{
				limitName: "Claude",
				meteredFeature: null,
				kind: "primary",
				usedPercent: 35,
				durationSeconds: 18_000,
				resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
			},
		],
	},
};

const OPENAI: SubscriptionAccount = {
	providerId: openaiId,
	accountName: "OpenAI",
	provider: "openai",
	usage: null,
	stale: false,
	error: "OpenAI rejected the credentials. Reconnect OpenAI Codex.",
};

const HISTORY = summarize(
	[
		{
			day: new Date().toISOString().slice(0, 10),
			session: "a",
			provider: "anthropic",
			model: "claude-opus-5-6",
			batches: 1,
			cache_batches: 1,
			input: 10,
			output: 10,
			cache_read: 80,
			cache_write: 0,
			total: 100,
			cost: 110,
		},
	],
	new Date().toISOString().slice(0, 10),
	30,
	Date.now(),
);

function Root() {
	const Page = useRegistry(PageRoot);
	return Page === undefined ? null : <Page />;
}

let page: PageStandIns | undefined;
let servedAccounts: SubscriptionAccount[] = [];
let periods: number[] = [];

async function startPage(
	accounts: SubscriptionAccount[],
	address = "/?modal=pi.chrome.me/subscriptions",
) {
	servedAccounts = accounts;
	periods = [];
	page = await pageStandIns(
		{
			as: { person: ownerPerson, name: "Alex", owner: true },
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
			},
			serve: [
				{
					serve: (host) => {
						host.serve(
							Subscriptions,
							() => ({
								list: async ({ providerId }) => {
									const filtered =
										providerId !== undefined
											? servedAccounts.filter(
													(a) => a.providerId === providerId,
												)
											: servedAccounts;
									return { accounts: filtered };
								},
							}),
							{ admit: () => constant(allow({})) },
						);
						host.serve(
							UsageHistoryReader,
							() => ({
								read: async ({ days }) => {
									periods.push(days);
									return HISTORY;
								},
							}),
							{ admit: () => constant(allow({})) },
						);
					},
				},
			],
			preferences: [
				[
					PlanChoicePreference,
					{ gemini: "none", claude: "max-5x", chatgpt: "none", grok: "none" },
				],
			],
			builtIns: [
				"things",
				"chrome",
				"commands",
				"preferences",
				"providers",
				"sessions",
				"transcript",
				"mentions",
				"layout",
				"coding",
			],
			facets: [{ name: "rcarmo.subscriptions", facet: subscriptionsWeb }],
			address,
		},
		context,
	);
	page.render(<Root />);
	return page;
}

beforeEach(() => {
	page = undefined;
});

afterEach(async () => {
	if (page !== undefined) {
		await page.close(context);
		page = undefined;
	}
});

it("draws the savings, the limits and the way back in, and follows the plan and the period", async () => {
	const activePage = await startPage([CLAUDE, OPENAI]);
	const text = (selector: string) =>
		document.querySelector(selector)?.textContent ?? "";
	await waitFor(() => {
		// 110 dollars of tokens, less one day of a 100 dollar month.
		assert.equal(text("[data-usage-saved]"), "$106.67");
		assert.match(
			text(`[data-subscription-account="${claudeId}"]`),
			/5-hour65% left/u,
		);
		assert.match(
			text("[data-usage-alert=sign-in]"),
			/OpenAI needs a new sign-in/u,
		);
	});
	assert.match(
		text("[data-usage-family=claude]"),
		/\$110\.00.*100\.0% of cost/u,
	);
	assert.match(text("[data-usage-family=grok]"), /\$0\.00/u);

	const plan = document.querySelector<HTMLSelectElement>(
		"[data-usage-plan=claude] select",
	);
	assert.ok(plan !== null);
	await activePage.user.selectOptions(plan, "max-20x");
	await waitFor(() => assert.equal(text("[data-usage-saved]"), "$103.33"));

	const week = document.querySelector<HTMLElement>('[data-usage-period="7"]');
	assert.ok(week !== null);
	await activePage.user.click(week);
	await waitFor(() => assert.equal(periods.at(-1), 7));

	// The sidebar switch other plugins read stays where it was.
	const rail =
		"[data-subscriptions-settings] [data-subscriptions-rail-checkbox]";
	const box = document.querySelector<HTMLElement>(
		`${rail}[role=checkbox], ${rail} [role=checkbox]`,
	);
	assert.ok(box !== null);
	assert.equal(box.getAttribute("aria-checked"), "true");
	await activePage.user.click(box);
	await waitFor(() => assert.equal(box.getAttribute("aria-checked"), "false"));
	assert.deepEqual(activePage.errors, []);
});
