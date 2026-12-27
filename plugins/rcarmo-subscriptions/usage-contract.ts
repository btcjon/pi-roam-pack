// The usage side of the Usage & Plans pane: the owner-only `UsageHistory` remote (token counts and API prices per
// provider family and day, read from `rcarmo.usage`'s ledger) and the person's plan choice. Apart from `contract.ts`,
// whose `Subscriptions` remote other plugins bind by its schemas' fingerprint.

import {
	arr,
	bool,
	int,
	lit,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { subscriptionsPlugin } from "./plugin.ts";

/** The families a monthly plan pays for, in the pane's order. */
export const PLAN_FAMILIES = ["gemini", "claude", "chatgpt", "grok"] as const;
export type PlanFamily = (typeof PLAN_FAMILIES)[number];

/** `other`: models of no plan, and routes billed by the token (OpenRouter, Radius); never part of the savings. */
export const UsageFamily = oneOf(...PLAN_FAMILIES, "other");
export type UsageFamily = Static<typeof UsageFamily>;

export const UsagePeriod = union([lit(7), lit(30)]);
export type UsagePeriod = Static<typeof UsagePeriod>;

const Count = num({ min: 0 });

export const FamilyUsageSchema = obj({
	family: UsageFamily,
	sessions: int({ min: 0 }),
	calls: int({ min: 0 }),
	tokens: Count,
	/** Cached share of the prompt tokens in percent; `null` where a call didn't report its cache. */
	cacheHitPercent: union([num(), nul()]),
	/** What the measured tokens cost at API list prices, in dollars. */
	cost: Count,
	/** Tokens of models without a known list price, in no cost here. */
	unpricedTokens: Count,
	dailyCost: arr(Count),
});
export type FamilyUsage = Static<typeof FamilyUsageSchema>;

export const UsageHistorySchema = obj({
	/** False: there is no ledger to read (`rcarmo.usage` never ran). */
	available: bool(),
	/** The period's UTC days, oldest first; the last is today, still running. */
	days: arr(str()),
	/** The ledger's first day in the period; `null` while it is empty. */
	since: union([str(), nul()]),
	/** The days from `since` to today, both counted. */
	measuredDays: int({ min: 0 }),
	sessions: int({ min: 0 }),
	/** The four plan families always, `other` only with tokens. */
	families: arr(FamilyUsageSchema),
});
export type UsageHistory = Static<typeof UsageHistorySchema>;

export const UsageHistoryReader = subscriptionsPlugin.remote("usage-history", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: { read: method(obj({ days: UsagePeriod }), UsageHistorySchema) },
});

export const PlanChoice = obj({
	gemini: opt(str()),
	claude: opt(str()),
	chatgpt: opt(str()),
	grok: opt(str()),
});
export type PlanChoice = Static<typeof PlanChoice>;

/** The plan picked per family, kept with the person, so the phone and the desktop agree. */
export const PlanChoicePreference = subscriptionsPlugin.preference<PlanChoice>(
	"plans",
	{
		version: 1,
		schema: PlanChoice,
		default: {},
	},
);
