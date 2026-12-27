// `rcarmo.subscriptions`' owner-only `Subscriptions` remote, vendored: that plugin isn't on npm, so its contract can't be
// a dependency. Chord binds a contract by name, version and the fingerprint of its schemas, so the schemas are upstream's
// field for field (trimming one is a `contract_mismatch`); `tests/ruddir-rail.test.mjs` compares the two.

import {
	arr,
	bool,
	int,
	KindName,
	lit,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	plugin,
	Server,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ProviderId } from "@earendil-works/pi-roam/v1/providers";

const subscriptionsPlugin = plugin("rcarmo.subscriptions");

const SUBSCRIPTION_PROVIDERS = [
	"github-copilot",
	"openai-codex",
	"openai",
	"anthropic",
	"xai",
	"radius",
	"opencode-go",
	"openrouter",
	"deepseek",
	"moonshotai",
	"moonshotai-cn",
	"google-ai-ultra",
] as const;

export const SubscriptionProvider = oneOf(...SUBSCRIPTION_PROVIDERS);
export type SubscriptionProvider = Static<typeof SubscriptionProvider>;

const ReportedAllowanceSchema = obj({
	quotaId: str(),
	sourceQuotaId: union([str(), nul()]),
	label: str(),
	unit: oneOf("requests", "credits", "completions", "unknown"),
	selected: bool(),
	entitlement: union([num(), nul()]),
	remaining: union([num(), nul()]),
	remainingPercent: union([num(), nul()]),
	remainingPercentSource: oneOf("reported", "quantity-estimate", "unknown"),
	unlimited: bool(),
	overageCount: union([num(), nul()]),
	overagePermitted: union([bool(), nul()]),
	creditsUsed: union([num(), nul()]),
	resetsAt: union([str(), nul()]),
});

const UsageWindowSchema = obj({
	periodBasis: opt(lit("calendar-month-estimate")),
	limitName: str(),
	meteredFeature: union([str(), nul()]),
	kind: oneOf("primary", "secondary"),
	usedPercent: num(),
	durationSeconds: union([num(), nul()]),
	resetsAt: union([str(), nul()]),
	limitReached: opt(bool()),
});

export type UsageWindow = Static<typeof UsageWindowSchema>;

const SubscriptionUsageSchema = obj({
	plan: union([str(), nul()]),
	checkedAt: str(),
	allowed: union([bool(), nul()]),
	limitReached: union([bool(), nul()]),
	credits: opt(obj({ unlimited: bool(), balance: union([str(), nul()]) })),
	resets: opt(obj({ available: int({ min: 0 }) })),
	balance: opt(obj({ currency: str(), available: num(), monthSpend: union([num(), nul()]) })),
	details: opt(arr(obj({ label: str(), value: str() }))),
	allowances: opt(arr(ReportedAllowanceSchema)),
	windows: arr(UsageWindowSchema),
});

const SubscriptionAccountSchema = obj({
	providerId: ProviderId,
	thingKind: opt(KindName),
	accountName: str(),
	provider: SubscriptionProvider,
	usage: union([SubscriptionUsageSchema, nul()]),
	stale: bool(),
	error: union([str(), nul()]),
});

export type SubscriptionAccount = Static<typeof SubscriptionAccountSchema>;

/** Owner-only remote contract querying cached subscription & credit balances on the server. */
export const Subscriptions = subscriptionsPlugin.remote("subscriptions", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		list: method(
			obj({
				refresh: opt(bool()),
				providerId: opt(ProviderId),
			}),
			obj({ accounts: arr(SubscriptionAccountSchema) }),
		),
	},
});
