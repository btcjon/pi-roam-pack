// The four plan families: their names, their accounts and their marks.

import type { KindName } from "@earendil-works/pi-roam/v1";
import type {
	SubscriptionAccount,
	SubscriptionProvider,
	UsageWindow,
} from "./contract.ts";
import type { PlanFamily } from "./usage-contract.ts";

export const FAMILY_NAMES: Readonly<Record<PlanFamily, string>> = {
	gemini: "Gemini",
	claude: "Claude",
	chatgpt: "ChatGPT",
	grok: "Grok",
};

export const FAMILY_MARKS = {
	gemini: "pi.providers.google-ai-ultra" as KindName,
	claude: "pi.providers.anthropic" as KindName,
	chatgpt: "pi.providers.openai" as KindName,
	grok: "pi.providers.xai" as KindName,
} as const;

const PROVIDERS: Readonly<Record<PlanFamily, readonly SubscriptionProvider[]>> =
	{
		gemini: ["google-ai-ultra"],
		claude: ["anthropic"],
		chatgpt: ["openai-codex", "openai"],
		grok: ["xai"],
	};

/** A family's account to show, one that reports before one that doesn't, and its other accounts that fail. */
export function accountsOf(
	family: PlanFamily,
	accounts: readonly SubscriptionAccount[],
): {
	readonly main: SubscriptionAccount | undefined;
	readonly failing: readonly SubscriptionAccount[];
} {
	const own = PROVIDERS[family].flatMap((provider) =>
		accounts.filter((account) => account.provider === provider),
	);
	const main = own.find((account) => account.usage !== null) ?? own[0];
	return { main, failing: own.filter((account) => account.error !== null) };
}

/** The accounts of no family, such as Radius. */
export function restOf(
	accounts: readonly SubscriptionAccount[],
): readonly SubscriptionAccount[] {
	const known = new Set(Object.values(PROVIDERS).flat());
	return accounts.filter((account) => !known.has(account.provider));
}

/** The windows worth a meter, the shortest first, and the limits of one model or feature nobody used yet. */
export function windowsOf(windows: readonly UsageWindow[]): {
	readonly shown: readonly UsageWindow[];
	readonly unused: readonly UsageWindow[];
} {
	const sorted = [...windows].sort(
		(a, b) => (a.durationSeconds ?? 0) - (b.durationSeconds ?? 0),
	);
	const counts = (w: UsageWindow) =>
		w.meteredFeature === null || w.usedPercent > 0 || w.limitReached === true;
	return sorted.some(counts)
		? { shown: sorted.filter(counts), unused: sorted.filter((w) => !counts(w)) }
		: { shown: sorted, unused: [] };
}
