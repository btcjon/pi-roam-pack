import {
	arr,
	bool,
	type Context,
	contribute,
	defineFacet,
	obj,
	opt,
	type RequestId,
	reportError,
	type Static,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	chord,
	defineExtension,
	hook,
	RequestSettled,
	raiseAsAgents,
	ToolTask,
	WorkerRuntime,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { againAll, againWhen, answered, defineTool, getThingWith, HarnessPlugins, thingHarness, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { discussText } from "./checks.ts";
import { AuditLogEntry, GateId, GateKind, Rule2Approval, Rule2Category, Rule2Recommendation } from "./contract.ts";
import { sendGate } from "./gate.ts";
import { Decisions, summaryOf } from "./own.ts";
import { approvalsPlugin } from "./plugin.ts";
import { decideBash } from "./rules.ts";

const ASKED_MEMO = approvalsPlugin.id("bash-asked");
const ASK_TOOL_MEMO = approvalsPlugin.id("ask-tool-request");
type BashAsked = { readonly request: RequestId; readonly command: string };

export default defineFacet((host, self) => {
	thingTools(self, GateKind, {
		description:
			"Rule 2 Approval Gate: ask Owner in the native Inbox before a delete, sign-in/access change, taste choice, forced restart, or irreversible action. Not for a message, post, invite or payment: make that call, and Pi itself shows it to Owner and holds it until he approves. Query the audit log for past decisions.",
		tools: () => [askTool(), auditQueryTool()],
	});

	contribute(host, approvalsPlugin.id("send-gate"), (own) => {
		const { session } = own.registry(WorkerRuntime).value;
		own.contribute(HarnessPlugins, [
			defineExtension({ name: approvalsPlugin.id("send-gate"), hooks: [sendGate({ session, record: recordDecision })] }),
		]);
	});

	// Automatic Rule 2 bash interceptor: parks gated commands behind a native Inbox Rule 2 card.
	contribute(host, approvalsPlugin.id("bash-gate"), (objSelf) => {
		thingHarness(objSelf, GateKind, (things) => {
			const readable = things.flatMap((held) => {
				const read = withTicks(held.ref, "read");
				return read === undefined ? [] : [read];
			});
			const active = readable.filter((r) => r.enabled.value);
			if (active.length === 0) return {};
			const rulesTexts = active.map((r) => r.bashRules.value);
			return {
				hooks: [bashGateHook(rulesTexts)],
				again: againAll(...readable.map((r) => againWhen([r.enabled, r.bashRules], (e, b) => `${e}:${b}`))),
			};
		});
	});
});

/** Has a settled request's decision written to the audit log. A failure is reported; it never changes the decision. */
async function recordDecision(
	request: RequestId,
	category: Static<typeof Rule2Category>,
	summary: string,
	context: Context,
): Promise<void> {
	try {
		await chord(async (ctx) => (await ctx.get(Decisions, {})).record({ request, category, summary }, ctx), context);
	} catch (error) {
		reportError("approvals: writing the audit log", error, context);
	}
}

function bashGateHook(rulesTexts: readonly string[]) {
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			if (call.name !== "bash") return undefined;
			const command = typeof call.arguments.command === "string" ? call.arguments.command : "";
			const asked = await api.memo<BashAsked>(ASKED_MEMO, context);
			if (asked !== undefined && asked.command !== command) {
				return { block: "Command changed after Owner was asked for Rule 2 approval." };
			}
			let strictest = decideBash(rulesTexts[0] ?? "", command);
			const rank = { allow: 0, ask: 1, deny: 2 } as const;
			for (const t of rulesTexts.slice(1)) {
				const d = decideBash(t, command);
				if (rank[d.verdict] > rank[strictest.verdict]) strictest = d;
			}
			if (strictest.verdict === "allow") return undefined;
			if (strictest.verdict === "deny") {
				return { block: `Blocked by Ruddir Rule 2 Gate (${strictest.because}).` };
			}
			const settled = asked ? await api.readSignal(RequestSettled, asked.request, context) : undefined;
			// The rule, not the command: a command can hold a secret.
			if (asked && settled)
				await recordDecision(asked.request, strictest.category, `Shell command (${strictest.because})`, context);
			if (settled?.kind === "value") {
				const ans = (settled.value.result ?? (settled.value as { answer?: unknown }).answer) as
					| { approved?: boolean; note?: string }
					| undefined;
				const ok = settled.value.status === "resolved" && ans?.approved === true;
				if (ok) return undefined;
				const note = ans?.note;
				if (discussText(note) !== undefined) return { block: note };
				return { block: `Declined by Owner in Rule 2 Inbox.${note ? ` His note: ${note}` : ""}` };
			}
			if (settled?.kind === "expired") {
				return { block: "Rule 2 approval request expired." };
			}
			const gated = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
			const shortCmd = command.length > 140 ? `${command.slice(0, 137)}…` : command;
			const receipt = await raiseAsAgents(
				Rule2Approval,
				{
					input: {
						category: strictest.category,
						summary: `Run gated shell command: ${shortCmd}`,
						amountOrTarget: strictest.because,
						recommendation: "discuss",
						recommendationNote: `Matched automatic Rule 2 bash rule (${strictest.because}).`,
						details: command.slice(0, 3800),
						reversible: strictest.category !== "delete" && strictest.category !== "publish",
					},
					why: `Rule 2 automatic bash gate (${strictest.because})`,
				},
				withRequestInvocation(gated, context),
			);
			if (!asked) await api.memo<BashAsked>(ASKED_MEMO, { request: receipt.request, command }, context);
			if (receipt.status !== "open" && receipt.status !== "resolved") {
				return { block: `Rule 2 request closed (${receipt.status}).` };
			}
			return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
		},
	});
}

function auditQueryTool() {
	return defineTool({
		name: "audit-history",
		description: "Queries the Rule 2 approval audit log. Returns past approve/decline decisions with timestamps.",
		parameters: obj({
			gate: GateId,
			category: opt(Rule2Category),
			limit: opt(str({ max: 10 })),
		}),
		structuredOutputSchema: obj({ entries: arr(AuditLogEntry) }),
		replay: "safe",
		execute: async ({ gate, category, limit: limitStr }, _api, context) =>
			answered({
				entries: await chord(
					async (ctx) => (await getThingWith(GateKind, gate, "read", ctx)).queryAudit({ category, limit: limitStr }, ctx),
					context,
				),
			}),
	});
}

function askTool() {
	return defineTool({
		name: "ask",
		description:
			"For decisions, not for messages, posts, invites or purchases: just make that call, and Pi shows it to Owner and holds it back until he approves. Raises a structured Rule 2 approval card in Owner's Inbox and waits for Approve, Decline or Discuss (not approved, with Owner's reply in `note`: answer it, then ask again). Put any dollar amount or recipient in `summary` or `amountOrTarget` (never hide them only in `details`).",
		parameters: obj({
			category: Rule2Category,
			summary: str({ min: 1, max: 240 }),
			amountOrTarget: opt(str({ max: 160 })),
			recommendation: Rule2Recommendation,
			recommendationNote: str({ min: 1, max: 300 }),
			details: opt(str({ max: 4000 })),
			reversible: bool(),
		}),
		structuredOutputSchema: obj({
			approved: bool(),
			status: str(),
			note: opt(str()),
		}),
		execute: async (input, api, context) => {
			const record = (request: RequestId) =>
				recordDecision(request, input.category, summaryOf(input.summary, input.amountOrTarget), context);
			const checkpointReq =
				typeof (api.checkpoint as { request?: unknown } | undefined)?.request === "string"
					? (api.checkpoint as { request: RequestId }).request
					: undefined;
			const memoReq = checkpointReq ?? (await api.memo<RequestId>(ASK_TOOL_MEMO, context));
			if (memoReq !== undefined) {
				const settled = await api.readSignal(RequestSettled, memoReq, context);
				if (settled) await record(memoReq);
				if (settled?.kind === "value") {
					const ans = (settled.value.result ?? (settled.value as { answer?: unknown }).answer) as
						| { approved?: boolean; note?: string }
						| undefined;
					if (settled.value.status === "resolved") {
						return answered({
							approved: ans?.approved === true,
							status: "resolved",
							...(ans?.note ? { note: ans.note } : {}),
						});
					}
					return answered({ approved: false, status: settled.value.status });
				}
				if (settled?.kind === "expired") {
					return answered({ approved: false, status: "expired" });
				}
				return {
					kind: "sleep",
					checkpoint: { request: memoReq },
					signals: [RequestSettled.key(memoReq)],
				};
			}

			const invocation = {
				conversationId: api.conversationId,
				callId: api.callId,
				taskId: api.taskId,
			};
			const receipt = await raiseAsAgents(
				Rule2Approval,
				// The host prints this right under the summary, so it must not repeat it.
				{ input, why: input.recommendationNote },
				withRequestInvocation(invocation, context),
			);
			await api.memo<RequestId>(ASK_TOOL_MEMO, receipt.request, context);
			if (receipt.status === "open") {
				return {
					kind: "sleep",
					checkpoint: { request: receipt.request },
					signals: [RequestSettled.key(receipt.request)],
				};
			}
			await record(receipt.request);
			if (receipt.status === "resolved") {
				const ans = (
					(receipt as { result?: unknown }).result ??
					(receipt as { answer?: unknown }).answer
				) as { approved?: boolean; note?: string } | undefined;
				return answered({
					approved: ans?.approved === true,
					status: "resolved",
					...(ans?.note ? { note: ans.note } : {}),
				});
			}
			return answered({ approved: false, status: receipt.status });
		},
	});
}
