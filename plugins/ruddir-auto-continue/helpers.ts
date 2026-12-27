// Pure helpers for `ruddir.auto-continue`: transient error classifier and bounded exponential backoff.

const PERMANENT_ERROR_RE =
	/\b(401|403|unauthorized|forbidden|invalid[_ ]api[_ ]key|authentication|context[_ ]length|maximum context|too many tokens|content[_ ]policy|safety|billing|insufficient[_ ]quota|cancelled|aborted)\b/i;

const TRANSIENT_ERROR_RE =
	/(?:\b(?:429|500|502|503|504|529|rate[_ ]?limit|too many requests|temporarily unavailable|service unavailable|gateway timeout|bad gateway|econnreset|etimedout|eai_again|enotfound|socket hang up|fetch failed|network error|connection reset|stream closed|unexpected eof)\b|overloaded)/i;

/** Returns true only for clearly transient provider/network errors; never retries auth, billing, or context overflow. */
export function isTransientModelError(detail: string | undefined): boolean {
	if (!detail || detail.trim() === "") return false;
	if (PERMANENT_ERROR_RE.test(detail)) return false;
	return TRANSIENT_ERROR_RE.test(detail);
}

/** Computes bounded exponential backoff in ms (capped at 120s). */
export function backoffDelayMs(baseDelaySeconds: number, attemptIndex: number): number {
	const base = Math.max(2, Math.min(120, baseDelaySeconds));
	return Math.min(120, base * 2 ** Math.max(0, attemptIndex)) * 1000;
}
