// Pure prompt-cache calculation & formatting helpers for ruddir-composer-qol.
// Zero model calls, zero storage bloat: operates directly on Pi Roam's committed
// ConversationView (`docs["pi.usage"]` ledger and `entries`).

/** Minimal shape of pi-ai's Usage token counts. */
export type UsageCounts = {
	readonly input: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly output: number;
};

/** Minimal shape of Durable's `pi.usage` document (`UsageState`). */
export type UsageLedgerLike = {
	readonly models?: Readonly<Record<string, Partial<UsageCounts> | undefined>>;
	readonly tools?: Readonly<Record<string, Partial<UsageCounts> | undefined>>;
};

/** Minimal shape of a ConversationView entry we inspect for the newest request. */
export type EntryLike = {
	readonly model?: readonly {
		readonly role?: string;
		readonly usage?: Partial<UsageCounts>;
		readonly stopReason?: string;
	}[];
};

/** Computed cache-hit statistics for a prompt bucket (session or last turn). */
export type CacheStats = {
	readonly input: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly output: number;
	/** Non-cached prompt tokens (`input + cacheWrite`). */
	readonly uncached: number;
	/** Total prompt tokens (`input + cacheRead + cacheWrite`). */
	readonly totalPrompt: number;
	/** Share of prompt tokens read from cache (0..1), or `null` when totalPrompt is 0. */
	readonly hitRate: number | null;
};

function safeCount(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Sums model prompt/output usage from Durable's `pi.usage` ledger (ignores tools bucket). */
export function aggregateLedgerUsage(ledger: UsageLedgerLike | null | undefined): UsageCounts {
	let input = 0;
	let cacheRead = 0;
	let cacheWrite = 0;
	let output = 0;
	const models = ledger?.models;
	if (models && typeof models === "object") {
		for (const bucket of Object.values(models)) {
			if (!bucket || typeof bucket !== "object") continue;
			input += safeCount(bucket.input);
			cacheRead += safeCount(bucket.cacheRead);
			cacheWrite += safeCount(bucket.cacheWrite);
			output += safeCount(bucket.output);
		}
	}
	return { input, cacheRead, cacheWrite, output };
}

/** Extracts the newest assistant message usage that reported any prompt tokens. */
export function extractLastTurnUsage(entries: readonly EntryLike[] | null | undefined): UsageCounts | null {
	if (!entries || entries.length === 0) return null;
	for (let i = entries.length - 1; i >= 0; i--) {
		const model = entries[i]?.model;
		if (!Array.isArray(model) || model.length === 0) continue;
		for (let j = model.length - 1; j >= 0; j--) {
			const msg = model[j];
			if (msg?.role !== "assistant" || !msg.usage) continue;
			const input = safeCount(msg.usage.input);
			const cacheRead = safeCount(msg.usage.cacheRead);
			const cacheWrite = safeCount(msg.usage.cacheWrite);
			const output = safeCount(msg.usage.output);
			if (input + cacheRead + cacheWrite > 0) {
				return { input, cacheRead, cacheWrite, output };
			}
		}
	}
	return null;
}

/** Computes derived cache statistics from raw counts. */
export function computeCacheStats(counts: UsageCounts): CacheStats {
	const input = safeCount(counts.input);
	const cacheRead = safeCount(counts.cacheRead);
	const cacheWrite = safeCount(counts.cacheWrite);
	const output = safeCount(counts.output);
	const uncached = input + cacheWrite;
	const totalPrompt = uncached + cacheRead;
	const hitRate = totalPrompt > 0 ? cacheRead / totalPrompt : null;
	return { input, cacheRead, cacheWrite, output, uncached, totalPrompt, hitRate };
}

/** Formats a token count compactly: `0`, `842`, `1.2k`, `15k`, `1.67M`. */
export function formatTokens(tokens: number): string {
	const n = safeCount(tokens);
	if (n === 0) return "0";
	if (n < 1_000) return `${Math.round(n)}`;
	if (n < 10_000) {
		const value = (n / 1_000).toFixed(1);
		return `${value.endsWith(".0") ? value.slice(0, -2) : value}k`;
	}
	if (n < 1_000_000) return `${Math.round(n / 1_000)}k`;
	if (n < 10_000_000) return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
	return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** Formats a cache hit rate (0..1) as an integer percentage or `"–"`. */
export function formatHitRate(rate: number | null): string {
	if (rate === null || !Number.isFinite(rate)) return "–";
	const clamped = Math.max(0, Math.min(1, rate));
	return `${Math.round(clamped * 100)}%`;
}

/** Formats the desktop inline pill label, e.g. `15k ⚡ 1.67M · 99%`. */
export function formatDesktopMeterLabel(stats: CacheStats): string {
	return `${formatTokens(stats.uncached)} ⚡ ${formatTokens(stats.cacheRead)}`;
}

/** Formats the exact integer count with grouping for hover titles. */
export function formatExactTokens(tokens: number): string {
	return Math.round(safeCount(tokens)).toLocaleString("en-US");
}

/** Formats a concise tooltip summary showing session and optional last-turn stats. */
export function formatMeterTitle(session: CacheStats, lastTurn: CacheStats | null): string {
	const lines = [
		`Session cache: ${formatHitRate(session.hitRate)} hit (${formatExactTokens(session.cacheRead)} read / ${formatExactTokens(session.uncached)} uncached)`,
	];
	if (lastTurn && lastTurn.totalPrompt > 0) {
		lines.push(
			`Last turn: ${formatHitRate(lastTurn.hitRate)} hit (${formatExactTokens(lastTurn.cacheRead)} read / ${formatExactTokens(lastTurn.uncached)} uncached)`,
		);
	}
	return lines.join("\n");
}
