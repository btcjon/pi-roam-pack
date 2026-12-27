// What the plugin's own facets share, not in its contract: only its worker facet holds it.

import { bool, method, nul, obj, opt, PersonId, type RequestId, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { Rule2Category } from "./contract.ts";
import { approvalsPlugin } from "./plugin.ts";

/** The longest summary a worker sends; the audit log keeps 240 characters of it. */
const SUMMARY_MAX = 500;

/**
 * The server's record of settled Rule 2 requests, for a session's worker. The worker says which request settled and what
 * it was about; the server reads the decision from the request itself.
 */
export const Decisions = approvalsPlugin.remote("decisions", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		/** Puts a settled request in the audit log, once however often it is called; one not decided is left out. */
		record: method(
			obj({ request: str<RequestId>(), category: Rule2Category, summary: str({ min: 1, max: SUMMARY_MAX }) }),
			nul(),
		),
	},
});

export function summaryOf(summary: string, amountOrTarget?: string): string {
	return (amountOrTarget ? `${summary} (${amountOrTarget})` : summary).slice(0, SUMMARY_MAX);
}

/** The send gate's server side, for a session's worker: whether it is on, whom to ask, and whether a yes still counts. */
export const SendDesk = approvalsPlugin.remote("send-desk", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		/** `closing`: the gate is about to be taken out (`undo-send-gate.mjs`), so nothing new may start to wait. */
		look: method(obj({}), obj({ on: bool(), owner: PersonId, secluded: bool(), closing: bool() })),
		/** A call of the session starts to wait for the answer to `request`. */
		hold: method(obj({ request: str<RequestId>() }), nul()),
		/** That call is over: it ran, was refused, or was stopped. */
		finish: method(obj({ request: str<RequestId>() }), nul()),
		/**
		 * Uses up the yes to `request` for the call of `task`. `why` says why not: it wasn't the owner's, it is too old, or
		 * another call used it.
		 */
		claim: method(obj({ request: str<RequestId>(), task: str({ min: 1, max: 200 }) }), obj({ ok: bool(), why: opt(str()) })),
	},
});
