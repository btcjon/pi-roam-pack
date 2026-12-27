import {
	allow,
	arr,
	BACKGROUND_CONTEXT,
	bool,
	constant,
	defineFacet,
	deny,
	method,
	nul,
	obj,
	str,
} from "@earendil-works/pi-roam/v1";
import {
	OneThing,
	RequestOutcomeOf,
	ServerRuntime,
	serveRequestTypes,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { auditEntry, decisionOf, withEntry } from "./audit.ts";
import { AuditLogEntry, type AuditLogEntryValue, GateId, GateKind, Rule2Approval, SendApproval } from "./contract.ts";
import { isSecluded, serveCloseCommand, serveSendDesk } from "./desk.ts";
import { Decisions } from "./own.ts";
import { approvalsPlugin } from "./plugin.ts";
import { DEFAULT_BASH_RULES } from "./rules.ts";

const Enabled = approvalsPlugin.thingValue(GateKind, "enabled", {
	version: 1,
	schema: bool(),
	empty: true,
});

const BashRules = approvalsPlugin.thingValue(GateKind, "bash-rules", {
	version: 1,
	schema: str(),
	empty: DEFAULT_BASH_RULES,
});

const AuditLog = approvalsPlugin.thingValue(GateKind, "audit-log", {
	version: 1,
	schema: arr(AuditLogEntry),
	empty: [],
});

/** Writes a gate's audit log for the plugin's own server code: an entry already there stays as it is. */
const AuditWriter = approvalsPlugin.local("audit-writer", {
	version: 1,
	params: { gate: GateId },
	members: { add: method(AuditLogEntry, nul()) },
});

function readCurrentArray<T>(handle: { readonly value: unknown }): readonly T[] {
	const v = handle.value;
	if (Array.isArray(v)) return v as readonly T[];
	if (v && typeof v === "object" && "value" in v) {
		const inner = (v as { readonly value: unknown }).value;
		if (Array.isArray(inner)) return inner as readonly T[];
	}
	return [];
}

export default defineFacet((host, self) => {
	serveRequestTypes(self, [Rule2Approval, SendApproval]);
	serveSendDesk(host);
	serveCloseCommand(host);
	host.serve(AuditWriter, ({ gate }, writer) => {
		const auditLog = AuditLog.at(writer, gate);
		return {
			add: (entry, ctx) => auditLog.update((log) => withEntry(log, entry), ctx),
		};
	});
	host.serve(
		Decisions,
		(_params, _principal, { session }, decisions) => {
			const gate = decisions.get(OneThing, { kind: GateKind.name });
			const runtime = decisions.registry(ServerRuntime);
			return {
				record: async ({ request, category, summary }) => {
					const thing = gate.thing.value as GateId | "";
					if (thing === "") return null;
					await runtime.value.host.root(async (ctx) => {
						const outcome = (await ctx.get(RequestOutcomeOf, { request })).outcome.value;
						const decision = decisionOf(outcome);
						if (decision === undefined || !("at" in outcome)) return;
						const secluded = await isSecluded(session, ctx);
						const entry = auditEntry({ request, at: outcome.at, session, category, summary, secluded }, decision);
						await (await ctx.get(AuditWriter, { gate: thing })).add(entry, ctx);
					}, BACKGROUND_CONTEXT);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("approvals: a session's agents only"),
				),
		},
	);
	thingServer(host, GateKind, {
		values: [Enabled, BashRules, AuditLog],
		implement: ({ thing, self: objSelf }) => {
			const enabled = Enabled.at(objSelf, thing);
			const bashRules = BashRules.at(objSelf, thing);
			const auditLog = AuditLog.at(objSelf, thing);
			return {
				enabled: () => enabled.value,
				bashRules: () => bashRules.value,

				set: async ({ enabled: nextEnabled, bashRules: nextRules }) => {
					if (nextEnabled !== undefined) await enabled.update(() => nextEnabled, BACKGROUND_CONTEXT);
					if (nextRules !== undefined) await bashRules.update(() => nextRules, BACKGROUND_CONTEXT);
					return null;
				},
				appendAudit: async (input) => {
					const now = new Date().toISOString();
					const entry: AuditLogEntryValue = {
						id: `R2-${Date.now()}`,
						category: input.category,
						summary: input.summary.trim(),
						decision: input.decision,
						...(input.note ? { note: input.note.trim() } : {}),
						...(input.sessionId ? { sessionId: input.sessionId } : {}),
						at: now,
					};
					await auditLog.update((prev) => [entry, ...prev].slice(0, 200), BACKGROUND_CONTEXT);
					return entry;
				},
				queryAudit: async ({ category, limit: limitStr }) => {
					const all = readCurrentArray<AuditLogEntryValue>(auditLog);
					const n = limitStr ? Math.min(parseInt(limitStr, 10) || 50, 200) : 50;
					const filtered = category ? all.filter((e) => e.category === category) : [...all];
					return filtered.slice(0, n);
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			if (input.enabled !== undefined) await Enabled.start(thing, input.enabled, ctx);
			if (input.bashRules !== undefined) await BashRules.start(thing, input.bashRules, ctx);
		},
	});
});
