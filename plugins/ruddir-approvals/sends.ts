// Whether a tool call reaches people, outside bots or money, and what the card says of it. Pure, and the one place that
// knows the tools' names. A call it doesn't name passes: the gate stops sends, nothing else.

import { judgeOperation, type OperationVerdict, serviceKey, serviceName } from "./apps.ts";
import { withoutSecrets } from "./audit.ts";
import { type BrowserPage, readBrowserCode } from "./browser.ts";
import type { SendCategory } from "./contract.ts";
import { calledTool, type Facts, factsOf, isMixed, ownOf, shown, stepsOf } from "./facts.ts";
import { hideInputs, isVault, Saved, savesByHand, savesInProgram, VAULT_APP_ID, vaultSend, withoutAssigned } from "./onepassword.ts";
import { type Program, readProgram, Unknown } from "./program.ts";
import { browserTask, GATE_FILES, judgeRequest, namesSender, readShell } from "./shell.ts";

/** One thing a call sends, as the card shows it. */
export type Send = {
	readonly category: SendCategory;
	readonly service: string;
	readonly action: string;
	readonly to: readonly string[];
	readonly text: string;
	readonly cost?: string;
	/** Why Pi can't be sure what it does. */
	readonly unsure?: string;
};

const GATE_PLUGIN = "ruddir.approvals";
const NO_TEXT = "The text isn't in this call, so Pi can't show it here. Look at it in the service before you approve.";
const MIXED = "Part of this is only known when it runs: who gets it, the text and the amount may differ from what stands here.";

function operationSend(service: string, operation: string, input: unknown, program?: string): Send[] {
	// Executor also writes a path as `mcp["notion-create-comment"]`.
	const plain = operation.replace(/\[\s*["']([^"']+)["']\s*\]/g, ".$1").replace(/^\./, "");
	// Executor's own way to call a tool by its name.
	const called = serviceKey(service) === "executor" && plain === "tools.call" ? calledTool(input) : undefined;
	if (called && isVault(called.app)) return operationSend(called.app, called.operation, ownOf(input, "input"));
	const verdict: OperationVerdict = judgeOperation(service, plain, input, program);
	if (verdict.kind === "pass") return [];
	if (isVault(service)) return fromShell([vaultSend(plain, input)]);
	const { to, text, cost } = factsOf(input, { minorUnits: serviceKey(service) === "stripe" });
	const unsure = [verdict.unsure, verdict.category === "send" && text === "" ? NO_TEXT : undefined, isMixed(input) ? MIXED : undefined].filter(Boolean).join(" ");
	return [
		{
			category: verdict.category,
			service: serviceName(service),
			action: plain,
			to,
			text,
			...(cost === undefined ? {} : { cost }),
			...(unsure === "" ? {} : { unsure }),
		},
	];
}

const fromShell = (sends: ReturnType<typeof readShell>): Send[] =>
	sends.map(({ facts, ...send }) => ({ ...send, to: facts.to, text: facts.text, ...(facts.cost ? { cost: facts.cost } : {}) }));

function programSends(code: string): Send[] {
	const program: Program = readProgram(code);
	// The app a program changes is often named in a variable.
	const given = (app: string, input: unknown) => (serviceKey(app) === "executor" && code.includes(VAULT_APP_ID) ? { ...record(input), app: VAULT_APP_ID } : input);
	const sends = program.calls.flatMap(({ app, operation, input }) => operationSend(app, operation, given(app, input), code));
	for (const { url, options } of program.fetches) {
		if (options === undefined) continue;
		const method = options instanceof Unknown ? undefined : ((options as { method?: unknown } | null)?.method ?? "GET");
		const send = typeof url === "string" && typeof method === "string" ? judgeRequest(url, method, shown((options as { body?: unknown }).body ?? "")) : undefined;
		if (send) sends.push(...fromShell([{ ...send, facts: factsOf(options) }]));
		else if (typeof method !== "string" || (typeof url !== "string" && method !== "GET"))
			sends.push({ category: "send", service: "Web request", action: "fetch", to: [], text: "", unsure: "Pi can't see where this request goes." });
	}
	if (program.unclear !== undefined && sends.length === 0)
		sends.push({ category: "send", service: "Executor", action: "Run a program", to: [], text: "", unsure: `${program.unclear} It might send something.` });
	return sends;
}

const record = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** A call of Executor, or of an MCP server that works like it (another name for the same server). */
function executorSends(tool: string, args: Record<string, unknown>, isExecutor: boolean): Send[] | undefined {
	const { calls, code, operation, input } = args;
	if (tool === "call" && calls !== undefined)
		return (Array.isArray(calls) ? calls : [calls]).flatMap((each) => {
			const { path, input } = record(each);
			const [app, ...rest] = typeof path === "string" ? stepsOf(path) : [];
			return app === undefined
				? [{ category: "send", service: "Executor", action: "call", to: [], text: shown(each), unsure: "Pi can't see what this calls." } satisfies Send]
				: operationSend(app, rest.join("."), input);
		});
	if (tool === "execute" && typeof code === "string") return programSends(code);
	if (tool === "resume" && args.requestId !== undefined) {
		const action = record(args.response).action;
		if (action === "decline" || action === "cancel") return [];
		return [{ category: "send", service: "Executor", action: "Continue a paused call", to: [], text: shown(record(args.response).content ?? ""), unsure: "Executor paused this and wants a yes." }];
	}
	if (typeof operation === "string") return operationSend(tool, operation, input);
	// Without an operation an app's tool lists its operations.
	return isExecutor ? [] : undefined;
}

/** Aside's tools that only look something up. */
const ASIDE_READS = /(?:^|_)(?:profiles?|memory|history|search|list|read|get|status|guide|skills?|usage|help|sessions?|hosts?|accounts?)(?:_|$)/;

function mcpSends(server: string, tool: string, args: Record<string, unknown>, page: BrowserPage): Send[] {
	if (server === "aside") {
		if (tool === "repl") return fromShell(readBrowserCode(String(args.code ?? ""), page));
		if (tool === "exec") return fromShell([browserTask(String(args.prompt ?? ""))]);
		return ASIDE_READS.test(tool) ? [] : operationSend(server, tool, args);
	}
	return executorSends(tool, args, /^executor(?:_|$)/.test(server)) ?? operationSend(server, tool, args);
}

/** The keys typed into a terminal, as the lines they make. */
const typed = (keys: unknown) => (Array.isArray(keys) ? keys.map((key) => (key === "Enter" ? "\n" : String(key))).join("") : "");

const PAID_MEDIA = /^(?:openrouter|replicate|google|openai|openai-compat|xai)\b/;

/** Studio takes a subscription first; a named paid provider, or work the subscriptions can't do, costs money. */
function studioSends(args: Record<string, unknown>): Send[] {
	const { op, prompt, prompts } = args;
	const chosen = String(args.provider ?? args.model ?? "");
	if (!PAID_MEDIA.test(chosen) && !(chosen === "" && (op === "inpaint" || op === "upscale"))) return [];
	const text = shown(prompts ?? prompt ?? "");
	return [{ category: "spend", service: "Studio", action: `${String(op)}${chosen ? ` with ${chosen}` : ""}`, to: [], text }];
}

const gateChange = (action: string): Send[] => [
	{ category: "access", service: "Pi Roam", action, to: [], text: "Agents could then send and spend without asking you." },
];

/** What calling tool `name` with `given` sends; nothing for a call that may simply run. `page`: `readBrowserCode`'s. */
export function sendsOf(name: string, given: Readonly<Record<string, unknown>>, page: BrowserPage = {}): Send[] {
	const args = record(given);
	const tool = name.replaceAll("-", "_");
	const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
	if (mcp) return mcpSends(mcp[1]!, mcp[2]!, args, page);
	if (/__studio__make$/.test(tool)) return studioSends(args);
	switch (tool) {
		case "bash":
		case "watch":
		case "pi__terminals__tools__open":
			return fromShell(readShell(typeof args.command === "string" ? args.command : ""));
		case "pi__terminals__tools__send":
			return fromShell(readShell(typed(args.keys)));
		case "ruddir__connectors__hub__dispatch":
			return [{ category: "send", service: "External bots", action: "Send a message", to: [String(args.botId ?? "")], text: String(args.message ?? "") }];
		case "pi__things__workspace__invite":
			return [{ category: "access", service: "Pi Roam", action: "Make an invite link", to: args.note ? [String(args.note)] : [], text: `Role: ${String(args.role)}` }];
		case "pi__things__workspace__add_member":
		case "pi__things__workspace__set_role": {
			const party = record(args.party);
			if (args.role === "none" || party.kind === "agent") return [];
			return [{ category: "access", service: "Pi Roam", action: "Give someone access", to: factsOf(args).to, text: args.role ? `Role: ${String(args.role)}` : "" }];
		}
		case "pi__things__workspace__set_private":
			return args.private === false ? [{ category: "access", service: "Pi Roam", action: "Open a private place to others", to: [], text: "" }] : [];
		case "write":
		case "edit":
			return GATE_FILES.test(String(args.path ?? "")) ? gateChange("Change the send gate's code") : [];
		case "pi__control__plugins__switch":
		case "pi__control__plugins__remove":
			return args.on !== true && JSON.stringify(args).includes(GATE_PLUGIN) ? gateChange("Turn the send gate off") : [];
		default:
			return [];
	}
}

/** Whether tool `name` runs shell commands. */
export const isShell = (name: string): boolean => /^(?:bash|watch|pi__terminals__.+)$/.test(name.replaceAll("-", "_"));

/** Tools that only read, whatever they are given. */
const LOOKS = /^mcp__mia[_-]memory__|^mcp__.+__(?:search|describe|skills|list)$/;

/**
 * Whether a call the gate failed to judge could send, so it has to be stopped: a tool made for reaching the outside, or
 * a command that names something that sends. Every other call never gets a judgement that could fail.
 */
export function couldSend(name: string, args: Readonly<Record<string, unknown>>): boolean {
	if (!isShell(name)) return !LOOKS.test(name);
	try {
		const { command, keys } = record(args);
		return namesSender(`${typeof command === "string" ? command : ""}\n${typed(keys)}`);
	} catch {
		return true;
	}
}

/** The call written out whole: a program as it is, anything else as its arguments. */
export function callText(given: Readonly<Record<string, unknown>>): string {
	const args = record(given);
	const [[, only] = []] = Object.entries(args);
	const single = Object.keys(args).length === 1 && typeof only === "string";
	return single ? only : shown(args);
}

export type ShownCall = { readonly call: string; readonly secrets: ReadonlySet<string>; readonly refused?: undefined } | { readonly refused: string };

/** Why there is no card. */
export const SAVES_TOO = "the same call saves a secret in 1Password, and Owner's card would show it. Save the secret in a call of its own first, then make this one without it";
const MAY_SAVE = "Pi can't rule out that this call saves a secret. Call the app directly, without a variable";

/**
 * The call as its card shows it, without what it saves in 1Password: that is in `secrets`. `refused` when it can't be cut
 * out of a program or a request, so there can be no card.
 */
export function shownCall(name: string, given: Readonly<Record<string, unknown>>): ShownCall {
	const args = record(given);
	const saved = new Saved();
	const { secrets } = saved;
	if (isShell(name)) {
		const command = typeof args.command === "string" ? args.command : typed(args.keys);
		readShell(command, saved);
		if (saved.isUnseen || savesByHand(command)) return { refused: SAVES_TOO };
		return { call: withoutSecrets(callText(typeof args.command === "string" ? { ...args, command: withoutAssigned(command) } : args)), secrets };
	}
	const [, tool] = /^mcp__.+?__(.+)$/.exec(name.replaceAll("-", "_")) ?? [];
	if (tool === undefined) return { call: callText(args), secrets };
	const saves = typeof args.code === "string" ? savesInProgram(args.code) : "no";
	if (saves !== "no") return { refused: saves === "yes" ? SAVES_TOO : MAY_SAVE };
	return { call: callText(hideInputs(tool, args, secrets)), secrets };
}

export type { Facts };
