import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	Server,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { approvalsPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const Rule2Category = oneOf(
	"spend",
	"send",
	"publish",
	"delete",
	"access",
	"taste",
	"restart",
	"irreversible",
);

export const Rule2Recommendation = oneOf("approve", "decline", "discuss");

export const AuditLogEntry = obj({
	id: str({ min: 1, max: 80 }),
	category: Rule2Category,
	summary: str({ min: 1, max: 240 }),
	decision: oneOf("approved", "declined", "expired"),
	note: opt(str({ max: 1000 })),
	sessionId: opt(str({ max: 120 })),
	at: str(),
});

export type AuditLogEntryValue = Static<typeof AuditLogEntry>;

export const GateKind = approvalsPlugin.thing("gate", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: { enabled: bool(), bashRules: str() },
	methods: {
		set: method(obj({ enabled: opt(bool()), bashRules: opt(str({ max: 20_000 })) }), nul()),
		appendAudit: method(
			obj({
				category: Rule2Category,
				summary: str({ min: 1, max: 240 }),
				decision: oneOf("approved", "declined", "expired"),
				note: opt(str({ max: 1000 })),
				sessionId: opt(str({ max: 120 })),
			}),
			AuditLogEntry,
		),
		queryAudit: method(
			obj({
				category: opt(Rule2Category),
				limit: opt(str({ max: 10 })),
			}),
			arr(AuditLogEntry),
		),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["enabled", "bashRules", "queryAudit"], atLeast: viewer },
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "set", "appendAudit"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: obj({ enabled: opt(bool()), bashRules: opt(str({ max: 20_000 })) }),
	seed: { name: "Rule 2 Gate", input: {} },
});

export type GateId = IdOf<typeof GateKind>;
export const GateId = str<GateId>();

export const Rule2Approval = approvalsPlugin.request("rule2", {
	version: 1,
	input: obj({
		category: Rule2Category,
		summary: str({ min: 1, max: 240 }),
		amountOrTarget: opt(str({ max: 160 })),
		recommendation: Rule2Recommendation,
		recommendationNote: str({ min: 1, max: 300 }),
		details: opt(str({ max: 4000 })),
		reversible: bool(),
	}),
	answer: obj({
		approved: bool(),
		note: opt(str({ max: 1000 })),
	}),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("requestTitle"),
	describe: ({ category, summary, amountOrTarget }) =>
		amountOrTarget ? `[${category.toUpperCase()} · ${amountOrTarget}] ${summary}` : `[${category.toUpperCase()}] ${summary}`,
	waiting: "Waiting for your Rule 2 decision",
});

export const SendCategory = oneOf("send", "spend", "publish", "access");
export type SendCategory = Static<typeof SendCategory>;

/** The longest call a card shows whole; a longer one is refused, as nobody could read all of it. */
export const CALL_MAX = 100_000;
export const SENDS_MAX = 25;

/**
 * May this one call leave Pi? Only the send gate raises it, from the call it holds back, to the Pi's owner alone. A yes
 * is for the call shown, once, within the hour (`desk.ts`).
 */
export const SendApproval = approvalsPlugin.request("send", {
	version: 1,
	input: obj({
		/** What it sends, one entry for each message or payment in the call. */
		sends: arr(
			obj({
				category: SendCategory,
				service: str({ max: 120 }),
				action: str({ max: 300 }),
				to: arr(str({ max: 500 })),
				text: str({ max: CALL_MAX }),
				cost: opt(str({ max: 200 })),
				/** Why Pi can't be sure what the call does. */
				unsure: opt(str({ max: 600 })),
			}),
		),
		tool: str({ max: 200 }),
		/** The whole call: its program, or its arguments as JSON. */
		call: str({ max: CALL_MAX }),
		/** From a private place: lists and notices say only that something waits. */
		secluded: bool(),
	}),
	answer: obj({ approved: bool(), note: opt(str({ max: 1000 })) }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	lasts: 24 * 60 * 60 * 1000,
	title: messages.message("sendTitle"),
	describe: ({ sends, secluded }) => (secluded ? "A private place wants to send something" : headline(sends)),
	waiting: "Waiting for Owner to approve this. Nothing was sent.",
});

/** One line for the Inbox, the card and the audit log: who gets it, through what, for how much. */
export function headline(
	sends: readonly { readonly service: string; readonly action: string; readonly to: readonly string[]; readonly cost?: string }[],
): string {
	const [first] = sends;
	if (first === undefined) return "";
	const to = first.to.length === 0 ? "" : ` to ${first.to.slice(0, 3).join(", ")}${first.to.length > 3 ? ` and ${first.to.length - 3} more` : ""}`;
	const more = sends.length > 1 ? `, and ${sends.length - 1} more` : "";
	return `${first.service}${to}${first.cost ? ` for ${first.cost}` : ""} (${first.action})${more}`.slice(0, 500);
}

/** Whether the send gate is on: for the Pi's owner alone, to read and to change. No agent can reach it. */
export const SendGate = approvalsPlugin.remote("send-gate", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { on: bool() },
	methods: { set: method(obj({ on: bool() })) },
});
