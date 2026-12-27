// What the audit log keeps of a settled request. Pure.

import type { RequestOutcome } from "@earendil-works/pi-roam/v1";
import { discussText } from "./checks.ts";
import type { AuditLogEntryValue } from "./contract.ts";
import { withoutAssigned } from "./onepassword.ts";

/** An opaque key: long, with a digit, so an ordinary long word is none. */
const KEY = "(?=[\\w-]*\\d)[\\w-]{16,}";

const SECRETS: readonly RegExp[] = [
	/-----BEGIN [\s\S]*?PRIVATE KEY[\s\S]*?(?:-----END [^-]*-----|$)/g,
	/\beyJ[\w-]{10,}\.[\w-]{10,}(?:\.[\w-]+)?/g,
	/\b(?:Bearer|Basic)\s+[\w.~+/=-]{8,}/gi,
	new RegExp(`\\b(?:[srp]k[-_]|gh[pousr]_|github_pat_|glpat-|npm_|xox[a-z]-|AIza)${KEY}`, "g"),
	/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
	// The key in a webhook's address (Slack, Discord) and in a Telegram bot's.
	/(?<=\bhooks\.slack(?:-gov)?\.com\/\w+\/)[^\s"'?]+/gi,
	/(?<=\bdiscord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/)[^\s"'?]+/gi,
	/(?<=\bapi\.telegram\.org\/(?:file\/)?bot)[^\s"'/?]+/gi,
	// The login in an address: https://name:password@host
	/(?<=:\/\/)[^\s/@]+:[^\s/@]+(?=@)/g,
	// A named one: password=…, API_KEY: "…", --token …
	/(?<=(?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|secret[_-]?key|private[_-]?key)["']?\s{0,20}[=:]\s{0,20})(?:"[^"]*"|'[^']*'|[^\s"',;]+)/gi,
	/(?<=--(?:password|secret|secret-key|token|api-key)\s{1,20})[^\s]+/gi,
	/(?<=\bOP_SESSION\w{0,60}=)(?:"[^"]*"|'[^']*'|[^\s"',;]+)/g,
	// Any other long run of letters and digits: a hash or a key.
	/(?<![\w+=-])(?=[A-Za-z0-9+_=-]*\d)(?=[A-Za-z0-9+_=-]*[A-Za-z])[A-Za-z0-9+_=-]{32,}(?![\w-])/g,
];

/** `text` with everything that looks like a password, token or key left out. */
export function withoutSecrets(text: string): string {
	return SECRETS.reduce((kept, pattern) => kept.replace(pattern, "[hidden]"), withoutAssigned(text));
}

type Decision = Pick<AuditLogEntryValue, "decision" | "note">;

/**
 * What a request's stored outcome decided. `undefined` when nothing was: still open, gone, withdrawn, or answered with
 * "Discuss", which says Owner hasn't decided.
 */
export function decisionOf(outcome: RequestOutcome | { readonly kind: "open" | "gone" }): Decision | undefined {
	switch (outcome.kind) {
		case "resolved": {
			const { approved, note } = (outcome.result ?? {}) as { approved?: boolean; note?: string };
			if (approved !== true && discussText(note) !== undefined) return undefined;
			return { decision: approved === true ? "approved" : "declined", ...(note ? { note } : {}) };
		}
		case "declined":
			return { decision: "declined", ...(outcome.why ? { note: outcome.why } : {}) };
		case "expired":
			return { decision: "expired" };
		default:
			return undefined;
	}
}

/** The log's entry of request `request`; one from a private place says only that it was one. */
export function auditEntry(
	{ request, at, session, category, summary, secluded }: {
		readonly request: string;
		readonly at: number;
		readonly session: string;
		readonly category: AuditLogEntryValue["category"];
		readonly summary: string;
		readonly secluded: boolean;
	},
	{ decision, note }: Decision,
): AuditLogEntryValue {
	const shown = secluded ? "Request from a private place (see the Inbox's History)" : withoutSecrets(summary.trim());
	return {
		id: `R2-${request}`,
		category,
		summary: shown.slice(0, 240),
		decision,
		...(note?.trim() && !secluded ? { note: withoutSecrets(note.trim()).slice(0, 1000) } : {}),
		sessionId: session,
		at: new Date(at).toISOString(),
	};
}

/** The log with `entry` first, at most 200 entries; as it is when the request is in it already. */
export function withEntry(log: readonly AuditLogEntryValue[], entry: AuditLogEntryValue): AuditLogEntryValue[] {
	return log.some(({ id }) => id === entry.id) ? [...log] : [entry, ...log].slice(0, 200);
}
