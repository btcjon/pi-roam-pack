import { existsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface BurnEntryInput {
	readonly provider: string;
	readonly inputTokens: number;
	readonly outputTokens: number;
	readonly cacheReadTokens: number;
	readonly cost: number;
	readonly modelCalls: number;
}

export interface BurnSummaryRecord {
	readonly provider: string;
	readonly totalCost: number;
	readonly totalInput: number;
	readonly totalOutput: number;
	readonly totalCacheRead: number;
	readonly totalCalls: number;
	readonly entryCount: number;
}

function safeNonNegInt(value: unknown): number {
	const n = Number(value);
	if (!Number.isFinite(n) || n <= 0) return 0;
	return Math.round(n);
}

function safeNonNegNum(value: unknown): number {
	const n = Number(value);
	if (!Number.isFinite(n) || n <= 0) return 0;
	return n;
}

function normalizeProviderKey(provider: string): string {
	const trimmed = provider.trim().toLowerCase();
	return trimmed.length > 0 ? trimmed : "unknown";
}

interface DailyUsageAggRow {
	provider: string;
	entry_count: number | bigint;
	total_calls: number | bigint | null;
	total_input: number | null;
	total_output: number | null;
	total_cache_read: number | null;
	total_cost: number | null;
}

/**
 * Reads per-provider aggregated token & cost usage directly from a `rcarmo.usage`
 * SQLite WAL ledger in read-only mode so it never locks active session writers.
 */
export function readLiveUsageSummariesFromDb(dbPath: string): BurnSummaryRecord[] {
	if (!dbPath || !existsSync(dbPath)) return [];
	let db: DatabaseSync | undefined;
	try {
		db = new DatabaseSync(dbPath, { readOnly: true });
		db.exec("PRAGMA busy_timeout = 1000");

		const hasTable = db
			.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'daily_usage'")
			.get() as { ok?: number } | undefined;
		if (hasTable?.ok !== 1) return [];

		const rows = db
			.prepare(
				`SELECT
					provider,
					COUNT(*) AS entry_count,
					SUM(batches) AS total_calls,
					SUM(input) AS total_input,
					SUM(output) AS total_output,
					SUM(cache_read) AS total_cache_read,
					SUM(cost) AS total_cost
				FROM daily_usage
				GROUP BY provider`,
			)
			.all() as unknown as DailyUsageAggRow[];

		const out: BurnSummaryRecord[] = [];
		for (const row of rows) {
			const provider = normalizeProviderKey(String(row.provider ?? ""));
			const entryCount = safeNonNegInt(row.entry_count);
			if (entryCount <= 0) continue;
			out.push({
				provider,
				totalCost: safeNonNegNum(row.total_cost),
				totalInput: safeNonNegInt(row.total_input),
				totalOutput: safeNonNegInt(row.total_output),
				totalCacheRead: safeNonNegInt(row.total_cache_read),
				totalCalls: safeNonNegInt(row.total_calls),
				entryCount,
			});
		}
		return out;
	} catch {
		return [];
	} finally {
		try {
			db?.close();
		} catch {
			// Ignore close errors on read-only handle.
		}
	}
}

/**
 * Resolves the Pi Roam `rcarmo.usage` SQLite ledger path under `dataDir`
 * and returns live per-provider burn summaries (or `[]` if unavailable).
 */
export function readLiveUsageSummaries(dataDir: string): BurnSummaryRecord[] {
	if (!dataDir) return [];
	const primary = path.join(dataDir, "usage", "ledger.sqlite");
	if (existsSync(primary)) {
		return readLiveUsageSummariesFromDb(primary);
	}
	const legacy = path.join(dataDir, "telemetry", "usage.sqlite");
	if (existsSync(legacy)) {
		return readLiveUsageSummariesFromDb(legacy);
	}
	return [];
}

/**
 * Merges manually reported `burnLog` entries with live aggregated session usage
 * into a single per-provider `BurnSummaryRecord[]`, sorted by spend then volume.
 */
export function mergeBurnSummaries(
	manualEntries: readonly BurnEntryInput[],
	liveSummaries: readonly BurnSummaryRecord[],
): BurnSummaryRecord[] {
	const byProvider = new Map<
		string,
		{
			provider: string;
			totalCost: number;
			totalInput: number;
			totalOutput: number;
			totalCacheRead: number;
			totalCalls: number;
			entryCount: number;
		}
	>();

	const ensure = (rawProvider: string) => {
		const key = normalizeProviderKey(rawProvider);
		let acc = byProvider.get(key);
		if (!acc) {
			acc = {
				provider: key,
				totalCost: 0,
				totalInput: 0,
				totalOutput: 0,
				totalCacheRead: 0,
				totalCalls: 0,
				entryCount: 0,
			};
			byProvider.set(key, acc);
		}
		return acc;
	};

	for (const entry of manualEntries) {
		const acc = ensure(entry.provider);
		acc.totalCost += safeNonNegNum(entry.cost);
		acc.totalInput += safeNonNegInt(entry.inputTokens);
		acc.totalOutput += safeNonNegInt(entry.outputTokens);
		acc.totalCacheRead += safeNonNegInt(entry.cacheReadTokens);
		acc.totalCalls += safeNonNegInt(entry.modelCalls);
		acc.entryCount += 1;
	}

	for (const live of liveSummaries) {
		const acc = ensure(live.provider);
		acc.totalCost += safeNonNegNum(live.totalCost);
		acc.totalInput += safeNonNegInt(live.totalInput);
		acc.totalOutput += safeNonNegInt(live.totalOutput);
		acc.totalCacheRead += safeNonNegInt(live.totalCacheRead);
		acc.totalCalls += safeNonNegInt(live.totalCalls);
		acc.entryCount += safeNonNegInt(live.entryCount);
	}

	return [...byProvider.values()]
		.map((acc) => ({
			...acc,
			totalCost: Number(acc.totalCost.toFixed(8)),
		}))
		.sort((a, b) => {
			if (b.totalCost !== a.totalCost) return b.totalCost - a.totalCost;
			const aVol = a.totalInput + a.totalOutput + a.totalCacheRead;
			const bVol = b.totalInput + b.totalOutput + b.totalCacheRead;
			if (bVol !== aVol) return bVol - aVol;
			return a.provider.localeCompare(b.provider);
		});
}
