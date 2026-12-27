// Web contract for `rcarmo.subscriptions`: the session `sidePart` token, so other parts can open it, and what the pane
// remembers on this device.

import { bool } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { UsagePeriod } from "./usage-contract.ts";

const subscriptionsWeb = plugin("rcarmo.subscriptions");

/** The session-area Usage & Plans split/tab pane (`~side/rcarmo.subscriptions.pane`). */
export const SubscriptionsPane = subscriptionsWeb.sidePart<undefined>("pane");

export const PeriodSlot = subscriptionsWeb.pageSlot<UsagePeriod>("period", {
	initial: 30,
	stored: { version: 1, schema: UsagePeriod },
});

/** Whether the savings card is folded to its headline. */
export const FoldedSlot = subscriptionsWeb.pageSlot<boolean>("savings-folded", {
	initial: false,
	stored: { version: 1, schema: bool() },
});
