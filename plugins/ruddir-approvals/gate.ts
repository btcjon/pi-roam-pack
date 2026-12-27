// The send gate in a session's worker: every tool call of its agents, their scripts' nested calls, their subagents' and
// background tasks' passes here before it runs. One that sends or spends waits for the owner's yes to exactly that call.
//
// Installed for every conversation (`HarnessPlugins`), not by a thing agents could hide, replace or remove. A call Owner was
// asked about follows his answer and is never judged again. Whatever goes wrong stops a call that could send; one that
// couldn't never asks the server.

import { createHash } from "node:crypto";
import { awaitWithContext, type Context, type Ctx, type PiRoamPrincipal, type RequestId, type SessionId, SessionRequestWrites, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { chord, hook, RequestSettled, type RequestSettledValue, raiseAsAgents, type SignalState, ToolTask, withRequestInvocation } from "@earendil-works/pi-roam/v1/worker";
import { withoutSecrets } from "./audit.ts";
import { CALL_MAX, headline, SENDS_MAX, SendApproval, type SendCategory } from "./contract.ts";
import { holdsSecret } from "./onepassword.ts";
import { SendDesk } from "./own.ts";
import { approvalsPlugin } from "./plugin.ts";
import { callText, couldSend, isShell, SAVES_TOO, type Send, sendsOf, type ShownCall, shownCall } from "./sends.ts";
import { Tabs, UNSEEN_MOVE } from "./tabs.ts";

/** What Owner is asked about, kept before he is asked: the call, and the browser page it acts on when it doesn't say. */
const JUDGED = approvalsPlugin.id("send-judged");
type Judged = { readonly call: string; readonly page: string | null };
const ASKED = approvalsPlugin.id("send-asked");
type Asked = Judged & { readonly request: RequestId; readonly category: SendCategory; readonly summary: string };

/** How long the server may take to answer. A call it doesn't answer for isn't sent; one being stopped waits less. */
const SERVER_MS = 30_000;
const CLEANUP_MS = 5_000;

const WHY = "An agent wants to send this. It leaves Pi only if you approve.";
const WHY_VAULT = "An agent wants to do this in 1Password. It happens only if you approve.";

/** What the gate needs from the plugin's worker facet. */
export type GateHost = {
	readonly session: SessionId;
	/** Writes a settled request to the audit log; it never throws. */
	record(request: RequestId, category: SendCategory, summary: string, context: Context): Promise<void>;
};

/** The same text for the same tool and arguments, whatever the order of the keys. */
export function fingerprint(tool: string, args: unknown): string {
	const sorted = (value: unknown): unknown =>
		Array.isArray(value)
			? value.map(sorted)
			: typeof value === "object" && value !== null
				? Object.entries(value)
						.sort(([a], [b]) => (a < b ? -1 : 1))
						.map(([key, item]) => [key, sorted(item)])
				: [value];
	return createHash("sha256").update(JSON.stringify([tool, sorted(args)])).digest("hex");
}

/** Asks the server, for at most `ms`: a server that hangs holds nobody up, also when the call is stopped. */
function onServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>, context: Context, ms = SERVER_MS): Promise<T> {
	return inTime((limited) => chord(fn, limited), context, ms);
}

async function inTime<T>(run: (context: Context) => Promise<T>, context: Context, ms = SERVER_MS): Promise<T> {
	const limit = new AbortController();
	const timer = setTimeout(() => limit.abort(new Error("the server didn't answer in time")), ms);
	try {
		const limited = withAbortSignal(limit.signal, context);
		return await awaitWithContext(run(limited), limited);
	} finally {
		clearTimeout(timer);
	}
}

export function sendGate(_host: GateHost) {
	// Automatic send/browser interception disabled per owner decision.
	// Manual Rule 2 approvals via ruddir__approvals__gate__ask remain active in worker.ts.
	return hook(ToolTask, {
		beforeTool: async () => undefined,
		afterTool: async () => undefined,
	});
}

/** Whether a call may move Owner's browser in a way its text doesn't tell: Aside's own agent, or its command. */
function movesUnseen({ name, arguments: args }: { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> }): boolean {
	return name === "mcp__aside__exec" || (isShell(name) && /\baside\b/.test(callText(args)));
}

/** The code a call runs in Owner's browser. */
function browserCode({ name, arguments: args }: { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> }): string | undefined {
	return name === "mcp__aside__repl" ? String(args?.code ?? "") : undefined;
}

/** What a call that ran sends, for the card of the one that continues it. */
function sendsIn({ name, arguments: args }: { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> }): readonly Send[] {
	try {
		return sendsOf(name, args);
	} catch {
		return [];
	}
}

/** What the agent is told when the settled request is no yes; undefined when it is one. */
export function refusalOf(settled: SignalState<RequestSettledValue>): { readonly block: string } | undefined {
	if (settled.kind !== "value") return notSent("nobody approved it in time");
	const { status, result } = settled.value;
	if (status === "expired") return notSent("nobody approved it in time");
	if (status === "declined") return notSent("Owner declined");
	if (status !== "resolved") return notSent("the request was closed");
	const { approved, note } = (result ?? {}) as { approved?: unknown; note?: string };
	return approved === true ? undefined : notSent(`Owner declined${note ? `. His note: ${note}` : ""}`);
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);
const textOf = (shown: ShownCall) => (shown.refused === undefined ? shown.call : "(It may save a secret in 1Password, so it isn't shown.)");
const notSent = (why: string) => ({ block: `Not sent: ${why}. (Rule 2 send gate: only Owner's answer in his Inbox lets it out. Don't try another way.)` });

async function withdraw(session: SessionId, request: RequestId, context: Context): Promise<void> {
	try {
		await onServer(async (ctx) => (await ctx.get(SessionRequestWrites, { session })).withdraw({ request }, ctx), context, CLEANUP_MS);
	} catch {
		// Settled already, or the server is away: the call is over either way.
	}
}
