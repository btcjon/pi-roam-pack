// 1Password: Executor's app `1password-vault` and the `op` command. What they do unasked, what Owner is asked about, in
// which words, and how no secret gets into a card or the log. Pure.
//
// Agents use everything 1Password lets them, without asking, except what shows a secret, hands out access, or can't be
// undone. An operation that isn't on the list below asks, also one whose name says that it only reads.

import type { OperationVerdict } from "./apps.ts";
import type { SendCategory } from "./contract.ts";
import { calledTool, type Facts, hasOpen, names, ownOf } from "./facts.ts";
import { readProgram, Unknown } from "./program.ts";
import { isOpen, type Vars } from "./words.ts";

/** What a card says of one use of 1Password. */
export type VaultSend = {
	readonly category: SendCategory;
	readonly service: "1Password";
	readonly action: string;
	readonly unsure?: string;
	readonly facts: Facts;
};

/** The app's own id at Executor: who changes its code changes what it shows. */
export const VAULT_APP_ID = "app_07c518ee-41f8-448b-8a0f-a836f6add735";

const APP = /^1password[-_]vault$/i;
const NAMED = /1password[-_]vault/i;

export const isVault = (app: string): boolean => APP.test(app);

const FREE = new Set(
	(
		"health.check vaults.list vaults.create items.search items.list items.get items.create items.update items.archive " +
		"passwords.generate files.attach codes.get"
	).split(" "),
);

export const judgeVault = (operation: string): OperationVerdict => (FREE.has(operation) ? { kind: "pass" } : { kind: "ask", category: "access" });

const quoted = (name: string) => `“${name.length > 80 ? `${name.slice(0, 80)}…` : name}”`;
const lines = (...parts: readonly (readonly [label: string, value: string | undefined])[]) =>
	parts.flatMap(([label, value]) => (value ? [`${label}: ${value}`] : [])).join("\n");

const ONLY_IF_ASKED = "This shows a secret in the chat. Approve only if you asked to see it.";
const MAY_SHOW = "The command takes a secret, and may show it in the chat. `op run` gives it a secret without showing it.";
const SHOWS_ALL = "Whoever opens the link sees the whole item, with its secrets.";
const MAY_DIFFER = "Part of this is only known when it runs: the item and who gets it may differ from what stands here.";
const FROM_VARIABLE = "A name here comes from a variable. Check it in the command below.";

const unsureOf = (...parts: readonly string[]) => {
	const unsure = parts.filter((part) => part !== "").join(" ");
	return unsure === "" ? {} : { unsure };
};

/** The card of an operation of the app that asks. It names what the app will read: the input's own fields, exactly so called. */
export function vaultSend(operation: string, input: unknown): VaultSend {
	const own = (key: string) => ownOf(input, key);
	const said = (key: string) => names(own(key)).join(", ") || undefined;
	const item = said("item");
	const what = item === undefined ? "an item" : quoted(item);
	const missing = item === undefined ? "Pi can't see which item this is." : "";
	const card = (action: string, to: string[], text: string, ...unsure: string[]): VaultSend => ({
		category: "access",
		service: "1Password",
		action,
		facts: { to, text },
		...unsureOf(...unsure, hasOpen(input) ? MAY_DIFFER : ""),
	});
	if (operation === "items.share") {
		const anyone = own("anyoneWithTheLink");
		const once = own("viewOnce");
		const often = once === false ? "as often as they like" : once instanceof Unknown ? "maybe more than once" : "once";
		return card(
			`Share ${what} outside 1Password`,
			[...names(own("recipients")), ...(anyone === true ? ["anyone with the link"] : anyone instanceof Unknown ? ["maybe anyone with the link"] : [])],
			`${lines(["Item", item], ["Vault", said("vault")], ["The link opens", `${often}, for ${said("expiresIn") ?? "1 day"}`])}\n${SHOWS_ALL}`,
			missing,
		);
	}
	if (operation === "secrets.reveal") {
		const field = said("field");
		return card(
			`Show ${field === undefined ? "a secret" : quoted(field)} of ${what} in the chat`,
			["this chat"],
			lines(["Item", item], ["Field", field], ["Section", said("section")], ["Vault", said("vault")]),
			ONLY_IF_ASKED,
			missing,
		);
	}
	return card(
		operation === "" ? "Something Pi can't read" : operation,
		names(own("recipients")),
		lines(["Item", item], ["Vault", said("vault")]),
		"Pi doesn't know what this does in 1Password.",
	);
}

// The `op` command, as `op <command> --help` of version 2.42 describes it.

/** Options whose next word is their value. */
const TAKES = new Set(
	(
		"--account --config --encoding --format --session --vault --vaults --emails --expires-in --category --categories --tags --template " +
		"--title --url --fields --current-vault --destination-vault --permissions --user --group --server --name --language --email --icon " +
		"--description --travel-mode --allow-admins-to-manage --features --file-name --file-mode --out-file --in-file --env-file " +
		"--environment --deauthorize-devices-after --address --shorthand --channel --directory -i -o"
	).split(" "),
);

/** The words of an `op` command without its options, and the options by name. */
function partsOf(rest: readonly string[]) {
	const words: string[] = [];
	const options = new Map<string, string[]>();
	for (let at = 0; at < rest.length; at++) {
		const word = rest[at]!;
		if (word === "--") {
			words.push(...rest.slice(at + 1));
			break;
		}
		if (!word.startsWith("-") || word === "-") {
			words.push(word);
			continue;
		}
		const [name = "", value] = /^(-[^=]+)=([\s\S]*)$/.exec(word)?.slice(1) ?? [word, undefined];
		options.set(name, [...(options.get(name) ?? []), value ?? (TAKES.has(name) ? (rest[++at] ?? "") : "true")]);
	}
	// The wrapper's own second step.
	if (words[0] === "__inside") words.shift();
	return { words, options };
}

const DELETES = /^(?:delete|remove|rm)$/;
const LOOKS = /^(?:get|list|ls|ratelimits?|help)$/;
/** Commands that manage people, access and tokens: all they do but look asks. */
const MANAGES = /^(?:users?|groups?|connect|events-api|provisioning|service-account|sa)$/;
const PARTS = /^(?:users?|groups?|servers?|tokens?|vaults?|recovery|google)$/;
const THINGS: Record<string, string> = { sa: "service account", "service-account": "service account", "events-api": "events token", connect: "Connect server" };

/** Commands whose name and verb together say that it is `op`, whatever its first word (`$(which op) item share …`). */
const TOPICS = /^(?:items?|documents?|vaults?|users?|groups?|connect|events-api|provisioning|service-account|sa|environment)$/;
const VERBS =
	/^(?:get|list|ls|create|edit|delete|remove|rm|share|move|mv|template|grant|revoke|provision|confirm|suspend|reactivate|recovery|ratelimit|google|secret|users?|groups?|servers?|tokens?|vaults?)$/;

/** Whether a command is `op` whose first word is a variable or another command's output. */
export function asOp(head: string, rest: readonly string[]): boolean {
	if (!isOpen(head)) return false;
	const { words } = partsOf(rest);
	const [topic = "", verb = ""] = words;
	if (TOPICS.test(topic)) return VERBS.test(verb);
	const isNamed = /(?:^|[^a-z])op(?:[^a-z]|$)/i.test(head);
	if (topic === "read" || topic === "inject") return isNamed || rest.some((word) => word.includes("op://"));
	return (topic === "run" || (topic === "plugin" && verb === "run")) && rest.includes("--");
}

/**
 * The commands that an `op` command runs: what stands after `--`, and for `op run` also what stands before it, as that
 * may be the command (`op run npm publish -- --tag x`) or the value of an option.
 */
export function runBy(rest: readonly string[]): (readonly string[])[] {
	const dashes = rest.indexOf("--");
	const found = dashes < 0 ? [] : [rest.slice(dashes + 1)];
	const before = dashes < 0 ? rest : rest.slice(0, dashes);
	const heads: string[] = [];
	let isRun = false;
	for (let at = 0; at < before.length && heads.length <= 3; at++) {
		const word = before[at]!;
		if (word.startsWith("-")) at += TAKES.has(word) ? 1 : 0;
		else if (isRun) return [...found, before.slice(at)];
		else {
			heads.push(word);
			isRun = /^(?:__inside )?(?:plugin )?run$/.test(heads.join(" "));
		}
	}
	return found;
}

/** Whether every place in `files` is a file, not the screen. */
const areFiles = (files: readonly string[]) =>
	files.length > 0 && files.every((file) => !/^-?$|^\/+(?:dev|proc)\/|(?:^|\/)(?:stdout|stderr|tty)$|\/fd\/\d+$|^\$[^/]*$/.test(file));

/** What an `op` command does that Owner is asked about. What it runs (`runBy`) is judged on its own. */
export function readOp(rest: readonly string[], { fed, taken, vars }: { readonly fed: boolean; readonly taken: boolean; readonly vars: Vars }, saved?: Saved): VaultSend[] {
	const { words, options } = partsOf(rest);
	const [topic = "", first = "", ...more] = words;
	if (saved) keepSaved(saved, words, options, fed);
	if (isOn(options.get("--help")) || isOn(options.get("-h")) || topic === "" || topic === "help") return [];
	const last = (...of: string[]) => of.map((name) => options.get(name)?.at(-1)).find(Boolean);
	const vault = last("--vault");
	const known = [...vars].flatMap(([name, values]) => (name.startsWith("alias ") ? [] : values)).filter((value) => value !== "");
	const one = (action: string, to: readonly string[], text: string, ...unsure: string[]): VaultSend[] => {
		const isFromVariable = known.some((value) => [...to, text].some((said) => said.includes(value)));
		return [{ category: "access", service: "1Password", action, facts: { to: [...to], text }, ...unsureOf(...unsure, rest.some(isOpen) ? MAY_DIFFER : isFromVariable ? FROM_VARIABLE : "") }];
	};
	const unread = () => one("Something Pi can't read", [], "", "Pi can't see what this `op` command does.");
	const kind = topic.replace(/s$/, "");
	if (isOpen(topic)) return unread();
	const [name] = more;
	const isNamed = name !== undefined && name !== "-";
	const what = isNamed ? quoted(name) : "the ones it is given";
	const which = isNamed ? "" : "Pi can't see which these are.";
	const isUnhidden = has(options, "--reveal", "--otp");
	const toFile = areFiles([...(options.get("--out-file") ?? []), ...(options.get("-o") ?? [])]);
	const show = (of: string, text: string, ...unsure: string[]) => one(`${taken ? "May show" : "Show"} ${of} in the chat`, ["this chat"], text, taken ? MAY_SHOW : ONLY_IF_ASKED, ...unsure);
	if (topic === "read" && !toFile) return show(`the secret ${first === "" ? "it is given" : quoted(first)}`, "With -o and a file it would not be shown.");
	if (topic === "inject" && !toFile) return show("a text with its secrets filled in", "With -o and a file it would not be shown.");
	if ((topic === "run" || (topic === "plugin" && first === "run")) && has(options, "--no-masking")) return show("the secrets a command prints", "Without --no-masking they would be hidden.");
	if (kind === "item" || kind === "document") {
		if (isOpen(first)) return unread();
		if (kind === "item" && first === "share") {
			const emails = (options.get("--emails") ?? []).flatMap((each) => each.split(",")).map((each) => each.trim()).filter(Boolean);
			const often = isOn(options.get("--view-once")) ? "once" : "as often as they like";
			return one(
				`Share ${what} outside 1Password`,
				emails.length > 0 ? emails : ["anyone with the link"],
				`${lines(["Item", name], ["Vault", vault], ["The link opens", `${often}, for ${last("--expires-in") ?? "7 days"}`])}\n${SHOWS_ALL}`,
				which,
			);
		}
		if (kind === "item" && /^(?:move|mv)$/.test(first)) {
			const target = last("--destination-vault");
			return one(
				`Move ${what} to ${target === undefined ? "another vault" : `the vault ${quoted(target)}`}`,
				[target === undefined ? "whoever can open that vault" : `whoever can open ${target}`],
				lines(["Item", name], ["From", last("--current-vault")], ["To", target]),
				which,
				isUnhidden || isJson(options, vars) ? ONLY_IF_ASKED : "",
			);
		}
		if (kind === "document" && first === "get" && !toFile) return show(`the document ${what}`, `${lines(["Document", name], ["Vault", vault])}\nWith -o and a file it would not be shown.`, which);
		// As JSON an item comes whole, with its secrets.
		const printsAll = isJson(options, vars) && (/^(?:get|edit)$/.test(first) || (first === "create" && options.has("--generate-password")));
		if (kind === "item" && (isUnhidden || printsAll)) return show(`secrets of ${what}`, lines(["Item", name], ["Fields", last("--fields")], ["Vault", vault]), which);
		if (!DELETES.test(first) || isOn(options.get("--archive"))) return [];
		const after = kind === "item" ? "1Password keeps it under Recently Deleted for 30 days, then it is gone." : "It is deleted for good.";
		return one(`Delete the ${kind} ${what}`, ["nobody"], `${lines([kind === "item" ? "Item" : "Document", name], ["Vault", vault])}\n${after} With --archive it would only be archived.`, which);
	}
	if (kind === "vault" && !/^(?:users?|groups?)$/.test(first)) {
		if (isOpen(first)) return unread();
		return DELETES.test(first) ? one(`Delete the vault ${what}`, ["nobody"], "The vault and everything in it are deleted for good.", which) : [];
	}
	if (topic === "environment" && isUnhidden) return show("the secrets of an Environment", `op ${words.join(" ")}`);
	if (kind !== "vault" && !MANAGES.test(topic)) return [];
	const hasPart = PARTS.test(first);
	const verb = hasPart ? (more[0] ?? "") : first;
	const [who, ...others] = hasPart ? more.slice(1) : more;
	if (verb === "" || LOOKS.test(verb)) return [];
	if (isOpen(verb)) return unread();
	const part = hasPart ? first.replace(/s$/, "") : "";
	const thing = kind === "connect" && part !== "" ? `Connect ${part}` : [THINGS[topic] ?? kind, part].filter(Boolean).join(" ");
	const to = [last("--email") ?? last("--user", "--group") ?? who, ...others].filter((each) => each !== undefined && each !== "-");
	const given = [...options].filter(([option]) => /^--(?:vaults?|user|group|server|permissions|name|expires-in|can-create-vaults|all-servers|all|features|travel-mode)$/.test(option));
	const makesToken = verb === "create" && thing !== "group";
	return one(
		`${verb.replace(/^./, (letter) => letter.toUpperCase())}: ${thing}`,
		to as string[],
		[`op ${words.join(" ")}`, ...given.map(([option, values]) => `${option.slice(2)}: ${values.join(", ")}`), ...(makesToken ? ["Whoever has its token gets this access."] : [])].join("\n"),
	);
}

const isOn = (values: readonly string[] | undefined) => /^(?:true|t|1)$/i.test(values?.at(-1) ?? "");
/** Whether one of these options is given, and not plainly switched off. */
const has = (options: ReadonlyMap<string, readonly string[]>, ...of: string[]) => of.some((name) => options.has(name) && !/^(?:false|f|0)$/i.test(options.get(name)!.at(-1)!));
const isJson = (options: ReadonlyMap<string, readonly string[]>, vars: Vars) => {
	const format = options.get("--format")?.at(-1) ?? vars.get("OP_FORMAT")?.[0] ?? "";
	return /^json$/i.test(format) || isOpen(format);
};

// Secrets stay out of cards.

/** What a call saves in 1Password: `secrets` as far as they are written out, `isUnseen` when more may stand anywhere in it. */
export class Saved {
	readonly secrets = new Set<string>();
	isUnseen = false;
}

/** Adds what an `op` command saves or signs in with. */
function keepSaved(saved: Saved, [topic = "", verb = "", ...more]: readonly string[], options: ReadonlyMap<string, readonly string[]>, fed: boolean): void {
	const signsIn = topic === "signin" || (/^accounts?$/.test(topic) && verb === "add");
	const isItem = /^items?$/.test(topic);
	const saves = (isItem || /^documents?$/.test(topic)) && /^(?:create|edit)$/.test(verb);
	for (const session of options.get("--session") ?? []) if (solid(session).length >= SHORTEST && !isOpen(session)) saved.secrets.add(session);
	if (fed && (saves || signsIn)) saved.isUnseen = true;
	if (!saves) return;
	// A document's file, a template and what is piped in may all be written in the same call.
	if (!isItem || options.has("--template") || more.includes("-")) saved.isUnseen = true;
	for (const word of verb === "edit" ? more.slice(1) : more) {
		const value = /(?<!\\)=([\s\S]*)$/.exec(word)?.[1];
		if (isOpen(value ?? word)) saved.isUnseen = true;
		else if (value !== undefined && solid(value).length >= SHORTEST) saved.secrets.add(value);
	}
}

/** Too short to be looked for in other text. */
const SHORTEST = 3;
const solid = (text: string) => text.replace(/[\s'"\\]/g, "");

/** Whether one of `secrets` stands in `text`, however it is quoted there. */
export function holdsSecret(secrets: ReadonlySet<string>, text: string): boolean {
	const plain = secrets.size > 0 ? solid(text) : "";
	return [...secrets].some((secret) => plain.includes(solid(secret)));
}

const OP_SAVES =
	/\bop\b["',\s\\]+(?:-[^\n;|&]{0,300}?["',\s\\])?items?\b["',\s\\]+(?:-[^\n;|&]{0,300}?["',\s\\])?(?:create|edit)\b((?:\\"(?:(?!\\")[^\n])*\\"|"(?:\\[\s\S]|[^"\\])*"|'[^']*'|\\[\s\S]|[^\n;|&"'\\])*)/g;
const WORD = /(?:\\"(?:(?!\\")[^\n])*\\"|"(?:\\[\s\S]|[^"\\])*"|'[^']*'|\\[\s\S]|[^\s"'\\)`])+/g;

/** One word of a command, or a part of it, as it is written. */
const PIECE = `"(?:\\\\[\\s\\S]|[^"\\\\]){0,1000}"|'[^']{0,1000}'|\\\\[^\\n]|[^\\s"'\\\\;|&()]`;
const GAP = "(?:[ \\t]|\\\\\\n){1,20}";
/** `NAME=value`, with more words, before an `op` command. */
const BEFORE_OP = new RegExp(`(?<![\\w$./=-])([A-Za-z_]\\w{0,100}=)((?:${PIECE}){1,1000})(?=(?:${GAP}(?:${PIECE}){1,1000}){0,12}${GAP}["']?(?:[^\\s;|&"']{0,200}/op|op|\\$\\{?\\w{0,40}OP\\w{0,40}\\}?)["']?\\s)`, "g");

/** `text` without the values set for its `op` commands (`P=… op run`) and by `op item create` and `edit`: `password=[hidden]`. */
export function withoutAssigned(text: string): string {
	// An `op://` address or a variable is no secret.
	const shown = text.replace(BEFORE_OP, (whole, name: string, value: string) => (/^["']?(?:op:\/\/|\$[\w{][^\s]*$)/.test(value) ? whole : `${name}[hidden]`));
	return shown.replace(OP_SAVES, (whole, tail: string) => {
		const cut = tail.replace(WORD, (word) => {
			const [, start, quote = ""] = /^((\\?["']?)[^=]*[^=\\]=)[\s\S]+$/.exec(word) ?? [];
			return start === undefined || /^["']?-/.test(word) ? word : `${start}[hidden]${word.endsWith(quote) ? quote : ""}`;
		});
		return whole.slice(0, whole.length - tail.length) + cut;
	});
}

const SAVES = /^(?:items\.(?:create|update)|files\.attach)$/;
/** Part of the way to one of these: the program keeps the app, or a group of its operations, in a variable. */
const ON_THE_WAY = /^(?:items|files)?$/;

/** Whether a program saves something in the app, so its text may hold a secret that a card would show. */
export function savesInProgram(code: string): "yes" | "maybe" | "no" {
	const { calls, unclear } = readProgram(code);
	const used = calls.map(({ app, operation, input }) => (app === "executor" && operation === "tools.call" ? calledTool(input) : undefined) ?? { app, operation }).filter(({ app }) => isVault(app));
	if (used.some(({ operation }) => SAVES.test(operation))) return "yes";
	const isHidden = used.some(({ operation }) => ON_THE_WAY.test(operation)) || (unclear !== undefined && NAMED.test(code));
	return isHidden && /\b(?:create|update|attach)\b/.test(code) ? "maybe" : "no";
}

/** Whether a command sends Executor a request, written by hand, that saves something in the app. */
export const savesByHand = (command: string): boolean =>
	/mcp\.executor\.sh|tools\/call/.test(command) && NAMED.test(command) && /\b(?:items\W{1,8}(?:create|update)|files\W{1,8}attach)\b/.test(command);

/** What an input may show: names and places. Everything else could be a secret. */
const SHOWN = new Set("operation path tool vault item title field section category type recipients expiresIn query url urls tags length".split(" "));

/** `value` with every text and number under a name that isn't known to be harmless hidden; they are added to `secrets`. */
function hideInput(value: unknown, secrets: Set<string>, key = ""): unknown {
	if (Array.isArray(value)) return value.map((item) => hideInput(item, secrets, key));
	if (typeof value === "object" && value !== null) return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, hideInput(item, secrets, name)]));
	if ((typeof value !== "string" && typeof value !== "number") || value === "" || SHOWN.has(key)) return value;
	if (solid(String(value)).length >= SHORTEST) secrets.add(String(value));
	return "[hidden]";
}

/** The arguments of a call to an MCP server's `tool` without what it gives the app to save; that is added to `secrets`. */
export function hideInputs(tool: string, args: Readonly<Record<string, unknown>>, secrets: Set<string>): Readonly<Record<string, unknown>> {
	if (isVault(tool)) return hideInput(args, secrets) as Record<string, unknown>;
	const { calls, input } = args;
	const isCalled = (given: unknown) => NAMED.test(String(ownOf(given, "tool")));
	if (calls !== undefined) {
		const clean = (each: unknown) => (NAMED.test(String(ownOf(each, "path"))) || isCalled(ownOf(each, "input")) ? hideInput(each, secrets) : each);
		return { ...args, calls: Array.isArray(calls) ? calls.map(clean) : clean(calls) };
	}
	return isCalled(input) ? { ...args, input: hideInput(input, secrets) } : args;
}
