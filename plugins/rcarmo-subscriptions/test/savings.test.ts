import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it } from "node:test";
import { rateOf } from "../rates.ts";
import { plansOf, savingsOf } from "../savings.ts";
import type { UsageHistory } from "../usage-contract.ts";
import {
	type LedgerRow,
	readUsageHistory,
	summarize,
} from "../usage-ledger.ts";

const NOW = Date.parse("2026-12-26T15:00:00Z");
const NOTHING = {
	batches: 1,
	cache_batches: 1,
	input: 0,
	output: 0,
	cache_read: 0,
	cache_write: 0,
	total: 0,
	cost: 0,
};
const row = (
	more: Partial<LedgerRow> & Pick<LedgerRow, "provider" | "model">,
): LedgerRow => ({
	...NOTHING,
	day: "2026-12-26",
	session: "a",
	...more,
});
const family = (history: UsageHistory, name: string) => {
	const found = history.families.find((each) => each.family === name);
	assert.ok(found, name);
	return found;
};

it("prices tokens at list rates only where Pi has no price of its own", () => {
	const history = summarize(
		[
			// A million of each at Helium's rate: 1.5 + 7.5 + 0.075.
			row({
				provider: "compatible",
				model: "gemini-helium-high",
				input: 1e6,
				output: 1e6,
				cache_read: 1e6,
				total: 3e6,
			}),
			row({
				provider: "anthropic",
				model: "claude-opus-5-6",
				input: 1e6,
				total: 1e6,
				cost: 3.21,
			}),
			row({ provider: "xai", model: "grok-99", input: 5, total: 5 }),
			row({
				provider: "openrouter",
				model: "claude-opus-5-6",
				session: "b",
				input: 1e6,
				total: 1e6,
			}),
		],
		"2026-12-26",
		7,
		NOW,
	);
	assert.equal(family(history, "gemini").cost.toFixed(6), "9.075000");
	assert.equal(family(history, "claude").cost, 3.21);
	assert.deepEqual(
		[family(history, "grok").cost, family(history, "grok").unpricedTokens],
		[0, 5],
	);
	assert.deepEqual(
		[family(history, "chatgpt").cost, family(history, "chatgpt").tokens],
		[0, 0],
	);
	// Billed by the token, so shown but never saved.
	assert.equal(family(history, "other").cost, 4);
	assert.equal(savingsOf(history, plansOf({}, [])).api.toFixed(3), "12.285");
	assert.equal(history.sessions, 2);
	assert.equal(rateOf("constructor"), undefined);
});

it("charges the plans for the measured days alone and finds the day they paid off", () => {
	const spend = (day: string, cost: number) =>
		row({
			provider: "anthropic",
			model: "claude-opus-5-6",
			day,
			cost,
			total: 1,
		});
	const history = summarize(
		[spend("2026-12-24", 100), spend("2026-12-25", 200)],
		"2026-12-24",
		30,
		NOW,
	);
	assert.deepEqual(
		[history.measuredDays, history.since, history.days.length],
		[3, "2026-12-24", 30],
	);
	const plans = plansOf(
		{ gemini: "none", claude: "max-20x", chatgpt: "none", grok: "none" },
		[],
	);
	const savings = savingsOf(history, plans);
	assert.deepEqual([savings.api, savings.plan, savings.saved], [300, 20, 280]);
	assert.equal(savings.valuePerDollar, 15);
	assert.deepEqual(savings.paidOff, { day: "2026-12-25", nth: 2 });
	assert.equal(savings.perYear.toFixed(2), ((280 / 3) * 365).toFixed(2));

	// An idle start of a period the ledger covers still costs the plan.
	assert.equal(summarize([], "2026-12-01", 7, NOW).measuredDays, 7);
	const empty = savingsOf(summarize([], null, 7, NOW), plansOf({}, []));
	assert.deepEqual(
		[empty.api, empty.plan, empty.saved, empty.valuePerDollar],
		[0, 0, 0, undefined],
	);
	const loss = savingsOf(summarize([], "2026-12-01", 30, NOW), plans);
	assert.deepEqual(
		[Number(loss.saved.toFixed(2)), loss.paidOff, loss.paidShare],
		[-173.33, undefined, 0],
	);
});

it("takes the picked plan before the one an account reports", () => {
	const account = (provider: "openai-codex" | "xai", plan: string) =>
		({ provider, usage: { plan } }) as unknown as Parameters<
			typeof plansOf
		>[1][number];
	const accounts = [
		account("openai-codex", "prolite"),
		account("xai", "SuperGrok Heavy"),
	];
	assert.deepEqual(
		[plansOf({}, accounts).chatgpt.monthly, plansOf({}, accounts).grok.monthly],
		[100, 300],
	);
	assert.equal(plansOf({ chatgpt: "plus" }, accounts).chatgpt.monthly, 20);
	assert.equal(plansOf({ chatgpt: "gone" }, []).chatgpt.id, "plus");
});

it("reads the ledger's file, and says so when there is none", () => {
	const dir = mkdtempSync(join(tmpdir(), "usage-"));
	try {
		assert.equal(readUsageHistory(dir, 7, NOW).available, false);
		mkdirSync(join(dir, "usage"));
		const db = new DatabaseSync(join(dir, "usage/ledger.sqlite"));
		db.exec(`CREATE TABLE daily_usage (day, session, provider, model, batches, cache_batches, input, output, cache_read, cache_write, total, cost);
			INSERT INTO daily_usage VALUES ('2026-12-10','a','anthropic','claude-opus-5-6',1,1,1,1,1,1,4,50), ('2026-12-26','a','anthropic','claude-opus-5-6',1,1,1,1,1,1,4,7)`);
		db.close();
		const week = readUsageHistory(dir, 7, NOW);
		assert.deepEqual(
			[week.since, week.measuredDays, family(week, "claude").cost],
			["2026-12-20", 7, 7],
		);
		assert.equal(family(readUsageHistory(dir, 30, NOW), "claude").cost, 57);
	} finally {
		rmSync(dir, { recursive: true });
	}
});
