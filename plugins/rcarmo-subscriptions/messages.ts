// English strings for `rcarmo.subscriptions`.

import { subscriptionsPlugin } from "./plugin.ts";

const days = (count: number) => `${count} day${count === 1 ? "" : "s"}`;

export const messages = subscriptionsPlugin.messages({
	en: {
		title: "Usage & Plans",
		ownersOnly: "Usage & Plans is available only to Pi owners.",
		commandOpenPane: "Open usage & plans",
		commandOpenSettings: "Open usage & plans in settings…",
		commandToggleSidebar: "Toggle sidebar subscriptions",
		railShowLabel: "Show subscriptions in the sidebar",
		railShowDescription:
			"Pin a fixed subscription meter pane at the bottom of the Coding sidebar above the footer.",
		refresh: "Refresh",
		period: "Period",
		periodDays: (count: number) => `${count} days`,
		loading: "Reading your usage…",
		usageFailed: (why: string) => `Usage couldn't be read: ${why}`,
		noLedger:
			"Nothing is counted yet. Turn on the Usage plugin and Pi counts tokens from then on.",

		saved: (count: number) => `Saved with your plans · ${days(count)}`,
		notSaved: (count: number) => `Plans against API price · ${days(count)}`,
		perYear: (amount: string) => `≈ ${amount} a year at this pace`,
		perYearRough: (amount: string, count: number) =>
			`≈ ${amount} a year at this pace, from only ${days(count)}`,
		notYearly: "The plans cost more than the API would have so far.",
		value: "Value per $1",
		paid: "Paid for itself",
		paidOn: (day: string, nth: number) => `${day} · day ${nth}`,
		paidPart: (percent: number) => `${percent}% so far`,
		savedDaily: "Saved a day",
		fold: "Show less",
		unfold: "Show details",
		apiPrice: "API price",
		yourPlans: "Your plans",
		savedAmount: (amount: string) => `saved ${amount}`,
		planOf: (name: string) => `${name} plan`,
		planOption: (name: string, price: string) => `${name} · ${price}/mo`,
		noPlan: "No plan",
		api: "API",
		plan: "plan",

		limits: "Live limits",
		checking: "Checking your accounts…",
		notConnected: "Not connected",
		stale: "Last known",
		left: "left",
		hours: (count: number) => `${count}-hour`,
		daily: (count: number) =>
			count === 7 ? "Weekly" : count === 1 ? "Daily" : `${count}-day`,
		resetsIn: (time: string) => `Resets in ${time}`,
		resetDue: "Reset due",
		noReset: "Starts with your next use",
		lasts: "Lasts until the reset",
		runsOut: (time: string) => `Runs out in ${time} at this pace`,
		reached: "Limit reached",
		noLimits: "No live limit reported",
		available: "available",
		monthSpend: (amount: string) => `${amount} spent this month`,
		unused: (count: number) => `${count} unused limit${count === 1 ? "" : "s"}`,
		reconnect: "Reconnect",
		signInStopped: (name: string) => `${name} needs a new sign-in`,
		checkFailed: (name: string) => `${name} couldn't be checked`,

		totalMeta: (sessions: string, calls: string) =>
			`${sessions} sessions · ${calls} calls · API estimate · USD`,
		dailyCost: "Daily cost",
		viewData: "View daily data",
		viewChart: "View chart",
		dayColumn: "Day (UTC)",
		total: "Total",
		noCost: "No use",
		countingFrom: (day: string) => `Counting since ${day}`,
		chartLabel: (from: string, to: string, total: string) =>
			`Daily cost by provider, ${from} to ${to}, ${total} in all`,
		shareOfCost: (percent: string) => `${percent}% of cost`,
		tokenCount: (count: string) => `${count} tokens`,
		sessionCount: (count: number) =>
			`${count} session${count === 1 ? "" : "s"}`,
		cacheHit: (percent: string) => `${percent}% cache hits`,
		unpriced: (count: string) =>
			`${count} tokens have no known price and aren't counted`,
		priceUnknown: "Price unknown",
		familyOther: "Not on a plan",
		how: (day: string) =>
			`Measured in Pi since ${day}, not in other apps. Tokens at API list prices, today still running. Plans count for the measured days, a month as 30.`,
	},
});
