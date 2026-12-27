// What the rings show, from the subscriptions' accounts: pure, so the tests import it alone.

import type { KindName } from "@earendil-works/pi-roam/v1";
import type { SubscriptionAccount, SubscriptionProvider, UsageWindow } from "./quota-contract.ts";

/** The providers with a ring, top to bottom. */
export const QUOTAS = [
	{ name: "openai", providers: ["openai-codex", "openai"], mark: "pi.providers.openai-codex" as KindName },
	{ name: "claude", providers: ["anthropic"], mark: "pi.providers.anthropic" as KindName },
	{ name: "google", providers: ["google-ai-ultra"], mark: "pi.providers.google-ai-ultra" as KindName },
	{ name: "xai", providers: ["xai"], mark: "pi.providers.xai" as KindName },
] as const satisfies readonly {
	readonly name: string;
	readonly providers: readonly SubscriptionProvider[];
	readonly mark: KindName;
}[];

export type RingLevel = "normal" | "warn" | "critical";

/** Amber from 25% remaining (<= 25), red from 10% remaining (<= 10). */
export function levelOf(remaining: number): RingLevel {
	return remaining <= 10 ? "critical" : remaining <= 25 ? "warn" : "normal";
}

/** Used-percent level for the System ring: amber from 75% used, red from 90%. */
export function usedLevelOf(used: number): RingLevel {
	return used >= 90 ? "critical" : used >= 75 ? "warn" : "normal";
}

/** `n` as a whole percentage from 0 to 100. */
export function wholePercent(n: number): number {
	return Math.round(Math.max(0, Math.min(100, n)));
}

/** One circle of a ring: how much is remaining (or used, when `level` is given) and, for a quota window, its pace tick. */
export type Dial = { readonly percent: number; readonly level?: RingLevel | undefined; readonly pace?: Pace | undefined };

/** Where a window stands in its time: `timeRemaining` in percent, `surplus` when remaining >= timeRemaining. */
export type Pace = { readonly timeRemaining: number; readonly surplus: boolean; readonly delta: number };

/** A window's percentage used; a reached limit is all of it. */
export function usedOf(w: UsageWindow): number {
	return w.limitReached === true ? 100 : w.usedPercent;
}

/** A window's percentage remaining, clamped to 0..100. */
export function remainingOf(w: UsageWindow): number {
	return Math.max(0, Math.min(100, 100 - usedOf(w)));
}

/** A window's pace at `now`; `undefined` where its length or its reset isn't known. */
export function paceOf(w: UsageWindow, now: number): Pace | undefined {
	if (w.resetsAt === null || w.durationSeconds === null || w.durationSeconds <= 0) return undefined;
	const raw = (Date.parse(w.resetsAt) - now) / (w.durationSeconds * 1000);
	if (Number.isNaN(raw)) return undefined;
	const timeRemaining = Math.max(0, Math.min(1, raw)) * 100;
	const remaining = remainingOf(w);
	const delta = Math.round(remaining - timeRemaining) || 0;
	return { timeRemaining, surplus: remaining >= timeRemaining, delta };
}

/**
 * The circles of a ring, the outer one first: the longest window outside, the shortest inside, one circle for windows of
 * one length, the fullest of them. None without a window: a dashed ring.
 */
export function dialsOf(windows: readonly UsageWindow[], now: number): readonly Dial[] {
	return circlesOf(windows).map((w) => ({ percent: wholePercent(remainingOf(w)), pace: paceOf(w, now) }));
}

/** The circles' numbers as words' parts, the shortest window first; a single one needs no window's name. */
export function captionsOf(
	windows: readonly UsageWindow[],
): readonly { readonly window: string | undefined; readonly percent: number }[] {
	const circles = circlesOf(windows);
	return circles
		.map((w) => ({ window: circles.length > 1 ? windowName(w) : undefined, percent: wholePercent(remainingOf(w)) }))
		.reverse();
}

/** The windows the circles stand for, as `dialsOf` orders them. */
function circlesOf(windows: readonly UsageWindow[]): readonly UsageWindow[] {
	const fullest = new Map<number, UsageWindow>();
	for (const w of windowsOf(windows)) {
		// Without a length, a secondary window counts as the longer one.
		const length = w.durationSeconds ?? (w.kind === "secondary" ? Number.POSITIVE_INFINITY : 0);
		const other = fullest.get(length);
		if (other === undefined || usedOf(w) > usedOf(other)) fullest.set(length, w);
	}
	const byLength = [...fullest].sort(([a], [b]) => b - a).map(([, w]) => w);
	const shown = byLength.length > 1 ? [byLength[0], byLength.at(-1)] : byLength;
	return shown.filter((w) => w !== undefined);
}

/** The windows a ring speaks of: account-wide ones, a limit of one model or feature only where there is no other. */
export function windowsOf(windows: readonly UsageWindow[]): readonly UsageWindow[] {
	const wide = windows.filter((w) => w.meteredFeature === null);
	return wide.length > 0 ? wide : windows;
}

/** The first of `providers` with an account, one with a quota window before one without. */
export function accountOf(
	accounts: readonly SubscriptionAccount[],
	providers: readonly SubscriptionProvider[],
): SubscriptionAccount | undefined {
	const found = providers.flatMap((provider) => accounts.filter((account) => account.provider === provider));
	return found.find((account) => (account.usage?.windows.length ?? 0) > 0) ?? found[0];
}

/** A window's length and name: "5h", "7d", else its limit's name. */
export function windowName(w: UsageWindow): string {
	const s = w.durationSeconds;
	if (s === null || s < 3600) return w.limitName;
	return s % 86400 === 0 ? `${s / 86400}d` : `${Math.round(s / 3600)}h`;
}

/** The time until `at` ("3h 20m", "2d 4h"); `undefined` once it passed or when it can't be read. */
export function timeUntil(at: string | null, now: number): string | undefined {
	const minutes = at === null ? Number.NaN : Math.floor((Date.parse(at) - now) / 60_000);
	if (!(minutes > 0)) return undefined;
	const days = Math.floor(minutes / 1440);
	const hours = Math.floor(minutes / 60) % 24;
	if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
	return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}
