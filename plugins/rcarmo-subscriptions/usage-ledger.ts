// Reads `rcarmo.usage`'s ledger (`<data>/usage/ledger.sqlite`), read-only, beside its writer. Straight from the file:
// that plugin's own report has no cost per provider and day, and no sessions.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { rateOf } from "./rates.ts";
import {
	type FamilyUsage,
	PLAN_FAMILIES,
	type UsageFamily,
	type UsageHistory,
	type UsagePeriod,
} from "./usage-contract.ts";

const DAY_MS = 86_400_000;

/** One session's use of one model on one UTC day. `input` leaves the cached tokens out, `output` has the reasoning in. */
export type LedgerRow = {
	readonly day: string;
	readonly session: string;
	readonly provider: string;
	readonly model: string;
	readonly batches: number;
	readonly cache_batches: number;
	readonly input: number;
	readonly output: number;
	readonly cache_read: number;
	readonly cache_write: number;
	readonly total: number;
	readonly cost: number;
};

/** The routes a plan pays for; `compatible` is the gateway that signs in with the plans. Every other route bills. */
const PLAN_ROUTES = new Set([
	"anthropic",
	"openai",
	"openai-codex",
	"xai",
	"google-ai-ultra",
	"compatible",
]);

function familyOf({ provider, model }: LedgerRow): UsageFamily {
	if (!PLAN_ROUTES.has(provider)) return "other";
	if (model.startsWith("gemini")) return "gemini";
	if (model.startsWith("claude")) return "claude";
	if (model.startsWith("gpt") || model.startsWith("codex")) return "chatgpt";
	if (model.startsWith("grok")) return "grok";
	return "other";
}

/** A row at API list prices: Pi's own price of each call where it has one, else its tokens times the model's rate. */
function costOf(row: LedgerRow): number | undefined {
	if (row.cost > 0) return row.cost;
	const rate = rateOf(row.model);
	if (rate === undefined) return undefined;
	const [input, output, cacheRead, cacheWrite] = rate;
	return (
		(row.input * input +
			row.output * output +
			row.cache_read * cacheRead +
			row.cache_write * cacheWrite) /
		1_000_000
	);
}

export function summarize(
	rows: readonly LedgerRow[],
	first: string | null,
	period: UsagePeriod,
	now: number,
): UsageHistory {
	const today = Math.floor(now / DAY_MS) * DAY_MS;
	const days = Array.from({ length: period }, (_, index) =>
		new Date(today - (period - 1 - index) * DAY_MS).toISOString().slice(0, 10),
	);
	const start = days[0] ?? "";
	const since = first === null ? null : first > start ? first : start;
	const measuredDays =
		since === null ? 0 : days.filter((day) => day >= since).length;

	const familyUsage = (family: UsageFamily): FamilyUsage => {
		const own = rows.filter((row) => familyOf(row) === family);
		const sum = (pick: (row: LedgerRow) => number) =>
			own.reduce((all, row) => all + pick(row), 0);
		const calls = sum((row) => row.batches);
		const prompt = sum((row) => row.input + row.cache_read + row.cache_write);
		const dailyCost = days.map(() => 0);
		let unpricedTokens = 0;
		for (const row of own) {
			const cost = costOf(row);
			const index = days.indexOf(row.day);
			if (cost === undefined) unpricedTokens += row.total;
			else dailyCost[index] = (dailyCost[index] ?? 0) + cost;
		}
		return {
			family,
			sessions: new Set(own.map((row) => row.session)).size,
			calls,
			tokens: sum((row) => row.total),
			cacheHitPercent:
				prompt > 0 && sum((row) => row.cache_batches) === calls
					? (sum((row) => row.cache_read) / prompt) * 100
					: null,
			cost: dailyCost.reduce((all, cost) => all + cost, 0),
			unpricedTokens,
			dailyCost,
		};
	};
	const other = familyUsage("other");
	return {
		available: true,
		days,
		since,
		measuredDays,
		sessions: new Set(rows.map((row) => row.session)).size,
		families: [
			...PLAN_FAMILIES.map(familyUsage),
			...(other.tokens > 0 ? [other] : []),
		],
	};
}

export function readUsageHistory(
	dataDir: string,
	period: UsagePeriod,
	now = Date.now(),
): UsageHistory {
	const path = join(dataDir, "usage", "ledger.sqlite");
	if (!existsSync(path))
		return { ...summarize([], null, period, now), available: false };
	const db = new DatabaseSync(path, { readOnly: true });
	try {
		db.exec("PRAGMA busy_timeout = 1000");
		const until = new Date(now).toISOString().slice(0, 10);
		const from = new Date(now - (period - 1) * DAY_MS)
			.toISOString()
			.slice(0, 10);
		const { first } = db
			.prepare("SELECT min(day) AS first FROM daily_usage")
			.get() as { first: string | null };
		const rows = db
			.prepare(
				`SELECT day, session, provider, model, batches, cache_batches, input, output, cache_read, cache_write, total, cost
				FROM daily_usage WHERE day BETWEEN ? AND ?`,
			)
			.all(from, until) as LedgerRow[];
		return summarize(rows, first, period, now);
	} finally {
		db.close();
	}
}
