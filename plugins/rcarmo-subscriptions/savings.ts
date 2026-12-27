// What the plans saved: measured API price against the plans' price for the same days. Pure, so the tests import it alone.

import type { SubscriptionAccount } from "./contract.ts";
import {
	PLAN_FAMILIES,
	type PlanChoice,
	type PlanFamily,
	type UsageHistory,
} from "./usage-contract.ts";

export type Plan = {
	readonly id: string;
	readonly name: string;
	readonly monthly: number;
};

const NONE: Plan = { id: "none", name: "No plan", monthly: 0 };

/** The plans on sale in the US, checked 2026-12-26. */
export const PLANS: Readonly<Record<PlanFamily, readonly Plan[]>> = {
	gemini: [
		{ id: "ai-pro", name: "Google AI Pro", monthly: 19.99 },
		{ id: "ultra-5x", name: "Google AI Ultra 5x", monthly: 99.99 },
		{ id: "ultra", name: "Google AI Ultra", monthly: 199.99 },
		{ id: "ultra-2025", name: "Google AI Ultra (old price)", monthly: 249.99 },
		NONE,
	],
	claude: [
		{ id: "pro", name: "Claude Pro", monthly: 20 },
		{ id: "max-5x", name: "Claude Max 5x", monthly: 100 },
		{ id: "max-20x", name: "Claude Max 20x", monthly: 200 },
		NONE,
	],
	chatgpt: [
		{ id: "plus", name: "ChatGPT Plus", monthly: 20 },
		{ id: "pro-5x", name: "ChatGPT Pro 5x", monthly: 100 },
		{ id: "pro-20x", name: "ChatGPT Pro 20x", monthly: 200 },
		NONE,
	],
	grok: [
		{ id: "supergrok", name: "SuperGrok", monthly: 30 },
		{ id: "heavy", name: "SuperGrok Heavy", monthly: 300 },
		NONE,
	],
};

const FALLBACK = {
	gemini: "ultra",
	claude: "max-5x",
	chatgpt: "plus",
	grok: "supergrok",
} as const;

/** The plan id behind what a provider calls the account's plan, where it says enough to tell. */
function reportedPlan(
	family: PlanFamily,
	accounts: readonly SubscriptionAccount[],
): string | undefined {
	const named = (providers: readonly string[]) =>
		accounts
			.find((a) => providers.includes(a.provider) && a.usage?.plan)
			?.usage?.plan?.toLowerCase() ?? "";
	if (family === "chatgpt") {
		const plan = named(["openai-codex", "openai"]);
		return { plus: "plus", prolite: "pro-5x", pro: "pro-20x" }[plan];
	}
	if (family === "grok") {
		const plan = named(["xai"]);
		return plan.includes("heavy")
			? "heavy"
			: plan.includes("supergrok")
				? "supergrok"
				: undefined;
	}
	return undefined;
}

/** Each family's plan: the person's pick, else what the account reports, else the usual one. */
export function plansOf(
	choice: PlanChoice,
	accounts: readonly SubscriptionAccount[],
): Readonly<Record<PlanFamily, Plan>> {
	const of = (family: PlanFamily): Plan => {
		const plans = PLANS[family];
		const byId = (id: string | undefined) =>
			plans.find((plan) => plan.id === id);
		return (
			byId(choice[family]) ??
			byId(reportedPlan(family, accounts)) ??
			byId(FALLBACK[family]) ??
			NONE
		);
	};
	return {
		gemini: of("gemini"),
		claude: of("claude"),
		chatgpt: of("chatgpt"),
		grok: of("grok"),
	};
}

export type FamilySavings = {
	readonly api: number;
	readonly plan: number;
	readonly saved: number;
};

export type Savings = FamilySavings & {
	readonly perDay: number;
	readonly perYear: number;
	/** API dollars per plan dollar; `undefined` without a plan to pay. */
	readonly valuePerDollar: number | undefined;
	/** The day the API price passed a full month of the plans (`nth`: counted from the first measured day). */
	readonly paidOff: { readonly day: string; readonly nth: number } | undefined;
	/** How much of a full month of the plans is earned back, 0 to 1. */
	readonly paidShare: number;
	readonly families: Readonly<Record<PlanFamily, FamilySavings>>;
};

/** Days a month's price is spread over. */
const MONTH = 30;

/** The plans cost for exactly the days the ledger measured, never for days before it began. */
export function savingsOf(
	history: UsageHistory,
	plans: Readonly<Record<PlanFamily, Plan>>,
): Savings {
	const share = history.measuredDays / MONTH;
	const of = (family: PlanFamily): FamilySavings => {
		const api =
			history.families.find((each) => each.family === family)?.cost ?? 0;
		const plan = plans[family].monthly * share;
		return { api, plan, saved: api - plan };
	};
	const families = {
		gemini: of("gemini"),
		claude: of("claude"),
		chatgpt: of("chatgpt"),
		grok: of("grok"),
	};
	const sum = (pick: (family: PlanFamily) => number) =>
		PLAN_FAMILIES.reduce((all, family) => all + pick(family), 0);
	const api = sum((family) => families[family].api);
	const plan = sum((family) => families[family].plan);
	const month = sum((family) => plans[family].monthly);
	const saved = api - plan;
	const perDay = history.measuredDays > 0 ? saved / history.measuredDays : 0;

	let paidOff: Savings["paidOff"];
	let earned = 0;
	const first = history.days.length - history.measuredDays;
	for (const [index, day] of history.days.entries()) {
		for (const each of history.families)
			if (each.family !== "other") earned += each.dailyCost[index] ?? 0;
		if (month > 0 && earned >= month) {
			paidOff = { day, nth: index - first + 1 };
			break;
		}
	}
	return {
		api,
		plan,
		saved,
		perDay,
		perYear: perDay * 365,
		valuePerDollar: plan > 0 ? api / plan : undefined,
		paidOff,
		paidShare: month > 0 ? Math.min(1, api / month) : 0,
		families,
	};
}
