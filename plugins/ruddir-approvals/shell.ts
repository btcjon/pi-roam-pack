// What a shell command sends, for the programs known to send: an HTTP client to a service with people on it, mail and
// message programs, GitHub's `gh` on someone else's repository, code given in the command itself. A request that writes to
// an address the text doesn't give is asked about. Pure. A script in a file, or a program not named here, isn't seen
// (README, "What it can't see").

import { isOwnGithub, judgeOperation, type OperationVerdict } from "./apps.ts";
import { readBrowserCode } from "./browser.ts";
import { jobPage } from "./jobs.ts";
import type { SendCategory } from "./contract.ts";
import { type Facts, factsOf } from "./facts.ts";
import { asOp, isVault, readOp, runBy, type Saved, vaultSend } from "./onepassword.ts";
import { type Around, isOpen, programsOf, type Simple, type Vars } from "./words.ts";

export type ShellSend = {
	readonly service: string;
	readonly action: string;
	readonly category: SendCategory;
	readonly unsure?: string;
	readonly facts: Facts;
};

type Reach = {
	readonly host: RegExp;
	/** Which addresses send; every one without it. */
	readonly path?: RegExp;
	readonly service: string;
	readonly category?: SendCategory;
	/** Whether a plain GET does it too. */
	readonly get?: true;
};

const REACHES: readonly Reach[] = [
	{ host: /^api\.resend\.com$/, path: /^\/(?:emails|events\/send|broadcasts\/[^/]+\/send|automations)/, service: "Resend (email)" },
	{ host: /^hooks\.slack\.com$/, service: "Slack" },
	{ host: /^(?:slack\.com|[\w-]+\.slack\.com)$/, path: /^\/api\/(?!\w+\.(?:\w+\.)*(?:list|info|history|get\w*|replies|test)\b)/, service: "Slack" },
	{ host: /(?:^|\.)discord(?:app)?\.com$/, path: /^\/api\//, service: "Discord" },
	{ host: /^api\.telegram\.org$/, path: /\/(?:send|forward|copy|edit|reply|post)\w*/i, service: "Telegram", get: true },
	{ host: /(?:^|\.)twilio\.com$/, service: "Twilio" },
	{ host: /^(?:api|upload)\.(?:x|twitter)\.com$/, path: /^(?!\/oauth)/, service: "X" },
	{ host: /^graph\.(?:facebook|instagram|threads)\.(?:com|net)$/, service: "Meta" },
	{ host: /^api\.linkedin\.com$/, service: "LinkedIn" },
	{ host: /^oauth\.reddit\.com$/, service: "Reddit" },
	{ host: /^api(?:\.eu)?\.mailgun\.net$|^api\.sendgrid\.com$|^api\.postmarkapp\.com$|^api\.brevo\.com$|^(?:send|bulk)\.api\.mailtrap\.io$|^email\.[\w-]+\.amazonaws\.com$/, service: "Email" },
	{ host: /^(?:gmail|www)\.googleapis\.com$/, path: /^\/(?:upload\/)?gmail\/.*\/send\b/, service: "Gmail" },
	{ host: /^(?:calendar|www)\.googleapis\.com$/, path: /^\/calendar\/.*\/events/, service: "Google Calendar" },
	{ host: /^(?:chat|people)\.googleapis\.com$/, path: /messages/, service: "Google Chat" },
	{ host: /^api\.notion\.com$/, path: /^\/v1\/comments/, service: "Notion" },
	{ host: /^api\.stripe\.com$/, service: "Stripe", category: "spend" },
	{ host: /^api(?:-m)?\.paypal\.com$/, service: "PayPal", category: "spend" },
	{ host: /^api\.apify\.com$/, path: /\/(?:runs|builds|resurrect|charge|metamorph|reboot|invoke)\/?$|^\/v2\/schedules/, service: "Apify", category: "spend" },
	{ host: /^api\.apify\.com$/, path: /\/run-sync/, service: "Apify", category: "spend", get: true },
	{ host: /^bridge\.ruddir\.com$/, service: "External bots" },
];

/** Whether `text` names a program or an address that can send: what stops a command the gate failed to read. */
export function namesSender(text: string): boolean {
	const hosts = text.toLowerCase().match(/[\w-]+(?:\.[\w-]+)+/g) ?? [];
	if (hosts.some((host) => REACHES.some((reach) => reach.host.test(host)))) return true;
	const programs = text.match(/[\w.-]+/g) ?? [];
	return programs.some((word) => SENDERS.test(word) || MAILERS.has(word) || BOT_SCRIPTS.has(word)) || GATE_FILES.test(text) || text.includes("undo-send-gate");
}
const SENDERS = /^(?:curl|wget|xhs?|gh|osascript|aside|stripe|resend|twine|publish|pi-roam|ssh|smtplib|nodemailer|eval|base64|op|OP)$/;

const OWN_HOST =
	/^(?:localhost|0\.0\.0\.0|\[?::1\]?|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)|\.(?:ts\.net|local|internal)$|(?:^|\.)ruddir\.com$|^api\.pushover\.net$/;

const NOWHERE = "Pi can't see where this request goes.";

/**
 * What a request sends; undefined for a read, one to Owner's own machines, and one to a service with no people on it.
 * `body` is what it carries, as far as that is known.
 */
export function judgeRequest(address: string, method: string, body = ""): Omit<ShellSend, "facts"> | undefined {
	const parts = /^(?:https?:\/\/)?(?:[^/@\s]*@)?([^/:?#\s]+)(?::\d+)?([^?#\s]*)/i.exec(address.trim());
	const host = (parts?.[1] ?? "").toLowerCase();
	const path = parts?.[2] || "/";
	const writes = !/^(?:GET|HEAD|OPTIONS)$/i.test(method);
	const found = REACHES.find((reach) => reach.host.test(host) && (reach.path?.test(path) ?? true) && (writes || reach.get));
	if (found) {
		if (/^DELETE$/i.test(method) && found.category !== "spend") return undefined;
		return { service: found.service, action: `${method.toUpperCase()} ${host}${path}`, category: found.category ?? "send" };
	}
	if (!writes || OWN_HOST.test(host)) return undefined;
	if (isOpen(host)) return { service: "Web request", action: `${method.toUpperCase()} ${address.slice(0, 200)}`, category: "send", unsure: NOWHERE };
	if (host === "api.github.com" && /^\/graphql\b/.test(path)) return judgeGraphql(body);
	if (host === "api.github.com") {
		const verdict = judgeGithubPath(path);
		return verdict && { service: "GitHub", action: `${method.toUpperCase()} ${path}`, ...verdict };
	}
	if (jobPage(`https://${host}${path}`) === "board") return { service: "Job application", action: `${method.toUpperCase()} ${address.slice(0, 200)}`, category: "send" };
	if (/\/(?:web)?hooks?\//i.test(path))
		return { service: host, action: `${method.toUpperCase()} ${address.slice(0, 200)}`, category: "send", unsure: "It posts to a webhook, and Pi can't see who reads it." };
	return undefined;
}

const WHOSE = "Pi can't tell whose repository this is.";

function judgeGithubPath(path: string): { category: SendCategory; unsure?: string } | undefined {
	const [, kind, owner] = /^\/?(repos|orgs|users|gists?)\/([^/]+)/.exec(path) ?? [];
	if (/\/(?:collaborators|invitations|memberships)\b/.test(path)) return { category: "access" };
	if (kind === undefined || kind.startsWith("gist") || /^[:{]/.test(owner!) || isOwnGithub(owner)) return undefined;
	return { category: "send", ...(isOpen(owner!) ? { unsure: WHOSE } : {}) };
}

/** A GraphQL query reads; a change names what it changes by an id that says nothing. */
function judgeGraphql(body: string): Omit<ShellSend, "facts"> | undefined {
	const isSeen = body !== "" && !/^["']?[@$]/.test(body);
	if (isSeen && !/\bmutation\b/.test(body)) return undefined;
	return { service: "GitHub", action: "GraphQL change", category: "send", unsure: "Pi can't tell whose repository it changes." };
}

/** Words before a command that run it as it is. */
const KEYWORDS = new Set("then do else elif if while until ! coproc".split(" "));
/**
 * Programs that run the command given to them. `takes`: their options with a value of its own. `before`: how many words
 * come before the command (a container, a time, a lock).
 */
type Wrapper = { readonly takes?: RegExp; readonly before?: number };
const CONTAINER = /^(?:-[euwvplhm]|--(?:env|user|workdir|volume|publish|env-file|name|network|entrypoint|mount|label|platform|memory|cpus|add-host|index|gpus))$/;
const NODE_RUNNER: Wrapper = { takes: /^(?:-p|-w|--(?:package|workspace|prefix))$/ };
const WRAPPERS: Record<string, Wrapper> = {
	sudo: { takes: /^(?:-[ughpCrtTUDR]|--(?:user|group|host|prompt|role|type|chdir|chroot|other-user|close-from|command-timeout))$/ },
	doas: { takes: /^-[uC]$/ },
	env: { takes: /^(?:-[uC]|--(?:unset|chdir))$/ },
	nohup: {},
	exec: { takes: /^-a$/ },
	command: {},
	builtin: {},
	time: { takes: /^(?:-[fo]|--(?:format|output))$/ },
	nice: { takes: /^(?:-n|--adjustment)$/ },
	ionice: { takes: /^(?:-[cnp]|--(?:class|classdata))$/ },
	stdbuf: { takes: /^(?:-[ioe]|--(?:input|output|error))$/ },
	setsid: {},
	timeout: { takes: /^(?:-[sk]|--(?:signal|kill-after))$/, before: 1 },
	gtimeout: { takes: /^(?:-[sk]|--(?:signal|kill-after))$/, before: 1 },
	xargs: { takes: /^(?:-[InPLdaEs]|--(?:replace|max-args|max-procs|max-lines|delimiter|arg-file|eof|max-chars))$/ },
	flock: { takes: /^(?:-[wE]|--(?:wait|timeout|conflict-exit-code))$/, before: 1 },
	chrt: { before: 1 },
	taskset: { before: 1 },
	caffeinate: { takes: /^-[tw]$/ },
	watch: { takes: /^(?:-n|--interval)$/ },
	strace: { takes: /^-[eopsu]$/ },
	unbuffer: {},
	"systemd-run": { takes: /^(?:-[pEuMHt]|--(?:property|setenv|unit|machine|host|description|slice|uid|gid|working-directory|on-active|on-calendar))$/ },
	"docker exec": { takes: CONTAINER, before: 1 },
	"docker run": { takes: CONTAINER, before: 1 },
	"docker compose exec": { takes: CONTAINER, before: 1 },
	"docker compose run": { takes: CONTAINER, before: 1 },
	"podman exec": { takes: CONTAINER, before: 1 },
	"podman run": { takes: CONTAINER, before: 1 },
	"uv run": { takes: /^(?:-[pwm]|--(?:with|with-requirements|with-editable|python|env-file|project|directory|extra|group|package|index|index-url|module))$/ },
	uvx: { takes: /^(?:-[pw]|--(?:from|with|python|index|index-url))$/ },
	"uv tool run": { takes: /^(?:-[pw]|--(?:from|with|python|index|index-url))$/ },
	npx: NODE_RUNNER,
	bunx: NODE_RUNNER,
	"bun x": NODE_RUNNER,
	"pnpm dlx": NODE_RUNNER,
	"pnpm exec": NODE_RUNNER,
	"yarn dlx": NODE_RUNNER,
	"yarn exec": NODE_RUNNER,
	"npm exec": NODE_RUNNER,
	"npm x": NODE_RUNNER,
};
/** Programs that run what stands after ` -- `, with keys or a machine around it. */
const AFTER_DASHES = new Set("fnox doppler infisical dotenv aws-vault kubectl mise direnv".split(" "));
const MAILERS = new Set("mail mailx mutt neomutt sendmail msmtp swaks himalaya telegram-send signal-cli wacli imsg slackcat".split(" "));
/** Owner's own scripts that write to a bot outside this Pi. */
const BOT_SCRIPTS = new Set(["to-mia", "to-gb"]);
const PUBLISHERS: Record<string, string> = {
	...Object.fromEntries(["npm", "pnpm", "bun", "yarn", "lerna", "changeset"].map((name) => [name, "npm"])),
	...Object.fromEntries(["cargo", "uv", "poetry"].map((name) => [name, "Package registry"])),
};
const PUBLISH_TAKES = /^(?:-[wFCp]|--(?:access|tag|registry|otp|workspace|filter|prefix|dir|cwd|package|token|index|publish-url|userconfig|manifest-path|loglevel))$/;
const RUNTIMES = /^(?:python[\d.]*|pypy3?|ipython3?|node|bun|deno|ruby|perl|php|tsx|ts-node)$/;
/** Their options with a value of its own, so that value is no script's name. */
const RUNTIME_TAKES = /^(?:-[rXWIC]|--(?:import|require|loader|experimental-loader|conditions|env-file|config|tsconfig|preload))$/;

/** `words` without options and their values, `takes` naming the options that have one. */
const plainOf = (words: readonly string[], takes: RegExp) => words.filter((word, at) => !word.startsWith("-") && !takes.test(words[at - 1] ?? ""));

const optionOf = (words: readonly string[], ...names: string[]) => {
	for (const [at, word] of words.entries())
		for (const name of names) {
			if (word === name) return words[at + 1];
			if (name.startsWith("--") && word.startsWith(`${name}=`)) return word.slice(name.length + 1);
			if (/^-\w$/.test(name) && word.startsWith(name) && word.length > 2) return word.slice(2);
		}
	return undefined;
};

/** A text as JSON when it is some, else as it is. */
const parsed = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return { body: text };
	}
};

/** What one reading of a command shares with the readings of the commands inside it. */
type Reading = {
	readonly saved: Saved | undefined;
	/** How many characters of commands inside commands are still read. */
	left: number;
	isOver: boolean;
};
const DEPTH_MAX = 8;
/** Enough for a long script a few levels deep; aliases of aliases could go on without an end. */
const INSIDE_MAX = 1_000_000;

/** What `command` sends, as far as its text says. What its `op` commands save in 1Password is added to `saved`. */
export function readShell(command: string, saved?: Saved): ShellSend[] {
	const reading: Reading = { saved, left: INSIDE_MAX, isOver: false };
	const sends = programsOf(command).flatMap((simple) => readProgram(simple, 0, reading));
	return reading.isOver
		? [...sends, { service: "Shell", action: "Run a command", category: "send", unsure: "It runs commands inside commands, too deep for Pi to read.", facts: { to: [], text: command } }]
		: sends;
}

/** Whether `length` more characters, `depth` commands deep, are too much to read; the command is asked about then. */
function isTooMuch(length: number, depth: number, reading: Reading): boolean {
	reading.left -= length + 100;
	if (depth > DEPTH_MAX || reading.left < 0) reading.isOver = true;
	return reading.isOver;
}

const readInside = (command: string, around: Around, depth: number, reading: Reading): ShellSend[] =>
	isTooMuch(command.length, depth, reading) ? [] : programsOf(command, around).flatMap((simple) => readProgram(simple, depth, reading));

function readProgram(simple: Simple, depth: number, reading: Reading): ShellSend[] {
	const words = commandOf(simple.words);
	const written = readWritten(words, simple, depth, reading);
	const [head = "", ...rest] = words;
	const aliases = simple.vars.get(`alias ${head}`);
	if (aliases === undefined) return written;
	// An alias may not count here (`\curl`, `unalias`, a line that never ran), so the command is read both ways.
	const vars = new Map(simple.vars);
	vars.delete(`alias ${head}`);
	const known = new Set(written.map((send) => JSON.stringify(send)));
	const line = rest.map(quote).join(" ");
	return [...written, ...aliases.flatMap((alias) => readInside(`${alias} ${line}`, { ...simple, vars }, depth + 1, reading)).filter((send) => !known.has(JSON.stringify(send)))];
}

/** What the command `words` sends, taken as it is written. */
function readWritten(words: readonly string[], around: Simple, depth: number, reading: Reading): ShellSend[] {
	const { input, vars, moved, fed, taken } = around;
	const [head = "", ...rest] = words;
	if (baseOf(head) === "op" || asOp(head, rest))
		return [
			...readOp(rest, { fed, taken, vars }, reading.saved),
			...runBy(rest).flatMap((ran) => (isTooMuch(ran.length, depth + 1, reading) ? [] : readProgram({ ...around, words: ran }, depth + 1, reading))),
		];
	const name = baseOf(head);
	const nested = nestedOf(name, rest, input);
	if (nested !== undefined) return readInside(nested.command, { vars, moved, input: nested.input, fed, taken }, depth + 1, reading);
	// `find … -exec curl … ;`
	const at = name === "find" ? rest.findIndex((word) => /^-(?:exec|execdir|ok)$/.test(word)) + 1 : 0;
	if (at > 0) return readProgram({ ...around, words: rest.slice(at) }, depth, reading);
	return sendsOf(name, rest, input ?? "", { vars, moved });
}

const baseOf = (word = "") => word.split("/").at(-1)!;

/** The command inside those that only run another one (`sudo -u dev timeout 5 curl …`). */
function commandOf(all: readonly string[]): readonly string[] {
	let words = all;
	for (;;) {
		const [head = ""] = words;
		if (KEYWORDS.has(head) || /^[A-Za-z_]\w*=/.test(head)) {
			words = words.slice(1);
			continue;
		}
		const names = [3, 2, 1].map((count) => [baseOf(head), ...words.slice(1, count)].join(" "));
		const name = names.find((each) => Object.hasOwn(WRAPPERS, each));
		if (name === undefined) return words;
		const { takes, before = 0 } = WRAPPERS[name]!;
		let at = name.split(" ").length;
		for (let left = before; at < words.length; at++) {
			const word = words[at]!;
			// `env -S "curl …"`, `npx -c "curl …"`, `flock lock -c "curl …"`: the command as one text.
			if ((name === "env" && /^(?:-S|--split-string)$/.test(word)) || (word === "-c" && (WRAPPERS[name] === NODE_RUNNER || name === "flock")))
				return ["sh", "-c", words.slice(at + 1).join(" ")];
			if (word === "-" && name === "uv run") return ["python", ...words.slice(at)];
			else if (takes?.test(word)) at++;
			else if (word.startsWith("-") || (name === "env" && /^\w+=/.test(word))) continue;
			else if (left-- === 0) break;
		}
		words = words.slice(at);
		// `watch "curl …"`: its words are one text for a shell.
		if (name === "watch") return ["sh", "-c", words.join(" ")];
	}
}

/** The command another program is given to run, and what that reads. */
function nestedOf(name: string, rest: readonly string[], input: string | undefined): { readonly command: string; readonly input?: string | undefined } | undefined {
	if (/^(?:ba|z|da|k)?sh$/.test(name)) {
		const flag = rest.findIndex((word) => /^-\w*c$/.test(word));
		if (flag >= 0) return { command: rest[flag + 1] ?? "", input };
		// `bash ~/bin/op run -- curl …`: the one script whose arguments say what it does.
		const script = rest.findIndex((word) => !/^[-+]/.test(word));
		if (baseOf(rest[script]) === "op") return { command: rest.slice(script).map(quote).join(" "), input };
		const isScript = rest.some((word) => !/^[-+]|^\/dev\/(?:stdin|fd\/0)$/.test(word)) && !rest.some((word) => /^-\w*s$/.test(word));
		return input === undefined || isScript ? undefined : { command: input };
	}
	if (name === "eval") return { command: rest.join(" "), input };
	if (name === "su") {
		const command = optionOf(rest, "-c", "--command");
		return command === undefined ? undefined : { command, input };
	}
	if (name === "ssh") {
		let at = 0;
		while (rest[at]?.startsWith("-")) at += /^-[bcDEeFIiJLlmOopQRSWw]$/.test(rest[at]!) ? 2 : 1;
		const command = rest.slice(at + 1).join(" ");
		// Without a command the other machine's shell reads its input.
		return command === "" ? { command: input ?? "" } : { command, input };
	}
	if (name === "tmux" || name === "screen") {
		const typed = rest.find((word) => /\s/.test(word));
		return typed === undefined ? undefined : { command: typed };
	}
	const dashes = rest.indexOf("--");
	return AFTER_DASHES.has(name) && dashes >= 0 ? { command: rest.slice(dashes + 1).map(quote).join(" "), input } : undefined;
}

const quote = (word: string) => (/^[\w./:=@%+,-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`);

function sendsOf(name: string, rest: readonly string[], input: string, { vars, moved }: { readonly vars: Vars; readonly moved: boolean }): ShellSend[] {
	const line = [name, ...rest].join(" ");
	const one = (send: Omit<ShellSend, "facts">, facts: Facts): ShellSend[] => [{ ...send, facts }];
	const words = (text: string): Facts => ({ to: [], text });
	if (name === "curl" || name === "wget") return requestOf(name, rest, input);
	if (/^(?:https?|xhs?)$/.test(name)) {
		const [first = "", second = ""] = rest.filter((word) => !word.startsWith("-"));
		const isMethod = /^[A-Z]+$/.test(first);
		const items = rest.filter((word) => /^[\w.-]+:?=/.test(word));
		const send = judgeRequest(isMethod ? second : first, isMethod ? first : items.length > 0 ? "POST" : "GET");
		return send ? one(send, words(items.join("\n"))) : [];
	}
	if (rest.includes("--help") || rest.includes("--dry-run") || rest.includes("--version")) return [];
	if (MAILERS.has(name)) return one({ service: "Email or messages", action: name, category: "send" }, words(line + (input && `\n\n${input}`)));
	if (BOT_SCRIPTS.has(name))
		return one({ service: "External bots", action: name, category: "send" }, { to: [name.slice(3)], text: rest.slice(rest.indexOf("--") + 1).join(" ") + input });
	const publisher = publisherOf(name, rest);
	if (publisher) return one({ service: publisher, action: "Publish a package", category: "publish" }, words(line));
	if (name === "gh") return ghOf(rest, line, input, { repo: vars.get("GH_REPO")?.[0], moved });
	if (name === "resend" && rest.includes("send")) return one({ service: "Resend (email)", action: plainOf(rest, /^--/).join(" "), category: "send" }, words(line + (input && `\n\n${input}`)));
	if (name === "stripe" && !/^(?:get|listen|login|logs|config|open|version|help|samples|trigger|fixtures|status)$/.test(rest[0] ?? "help") && !rest.some((word) => /^(?:list|retrieve|search)$/.test(word)))
		return one({ service: "Stripe", action: rest.slice(0, 2).join(" "), category: "spend" }, words(line));
	if (/^vercel (?:domains buy|buy)\b/.test(line)) return one({ service: "Vercel", action: "Buy", category: "spend" }, words(line));
	if (/^nlm\b.*\bshare\b/.test(line) && !/\b(?:status|list)\b/.test(line)) return one({ service: "NotebookLM", action: "Share", category: "access" }, words(line));
	if (name === "osascript" && /application "(?:Messages|Mail|Slack|WhatsApp|Telegram|FaceTime)"/i.test(line + input) && /\bsend\b|keystroke|key code/i.test(line + input))
		return one({ service: "Mac app", action: "Send a message", category: "send" }, words(line + input));
	if (name === "aside") return asideOf(rest, input);
	const link = name === "pi-roam" ? signsIn(rest) : undefined;
	if (link) return one({ service: "Pi Roam", action: link, category: "access" }, words(line));
	if ((name === "pi-roam" && /\bplugins? (?:off|remove|uninstall)\b.*ruddir[.-]approvals|\bplugins? on\b.*--only/.test(line)) || changesGate(name, rest))
		return one({ service: "Pi Roam", action: "Change or turn off the send gate", category: "access" }, words(line));
	if (RUNTIMES.test(name)) {
		const flag = rest.findIndex((word) => /^(?:-\w*[ce]|--eval|-p|--print|eval)$/.test(word));
		// Its input is the code unless a script is named first; what follows a `-` are the code's arguments.
		const [script = "-"] = plainOf(rest, RUNTIME_TAKES).filter((word) => !(word === "run" && /^(?:deno|bun)$/.test(name)));
		const readsInput = rest.includes("-") || script === "-" || /^\/dev\/(?:stdin|fd\/0)$/.test(script);
		return codeOf(flag >= 0 ? (rest[flag + 1] ?? "") : readsInput && !rest.includes("-m") ? input : "");
	}
	return [];
}

/** The service a package is published to, when the command does that. */
function publisherOf(name: string, rest: readonly string[]): string | undefined {
	const verbs = plainOf(rest, PUBLISH_TAKES).filter((word) => !word.startsWith("+"));
	if (name === "twine" || (/^python/.test(name) && rest[0] === "-m" && rest[1] === "twine")) return rest.includes("upload") ? "PyPI" : undefined;
	if (!Object.hasOwn(PUBLISHERS, name)) return undefined;
	// Yarn names it later: `yarn workspace a npm publish`.
	return verbs[0] === "publish" || (name === "yarn" && verbs.includes("publish") && verbs[0] !== "run") ? PUBLISHERS[name] : undefined;
}

/** What starting a Pi does, as it prints its owner's sign-in link. One in a folder of its own (`--dir`) is a test's. */
function signsIn(rest: readonly string[]): string | undefined {
	if (rest.some((word) => /^--(?:dir|help|dry-run)\b/.test(word))) return undefined;
	const command = rest.find((word, at) => !word.startsWith("-") && !/^--(?:pi|port|wait|from|device)$/.test(rest[at - 1] ?? "")) ?? "start";
	if (command === "owner-link") return "Get a link that signs in as Owner";
	const does: Record<string, string> = { start: "Start", server: "Start", restart: "Restart", restore: "Restore" };
	return Object.hasOwn(does, command) ? `${does[command]} Pi Roam (prints a sign-in link)` : undefined;
}

/** The gate's own code where Pi loads it. */
export const GATE_FILES = /\.config\/pi\/(?:server\/[\w-]+\/)?plugins\/ruddir-approvals(?:\/|$)/;

const UNDO = /(?:^|\/)undo-send-gate(?:\.mjs)?$/;

function changesGate(name: string, rest: readonly string[]): boolean {
	const at = rest.filter((word) => !word.startsWith("-"));
	if (/^(?:cp|rsync|install|ln)$/.test(name)) return GATE_FILES.test(at.at(-1) ?? "");
	// The script that takes the gate out (`undo-send-gate.mjs`).
	if (UNDO.test(name) || (RUNTIMES.test(name) && UNDO.test(rest.find((word) => !word.startsWith("-")) ?? ""))) return !rest.includes("--dry-run");
	if (name === "sed" && !rest.some((word) => /^(?:-\w*i|--in-place)/.test(word))) return false;
	return /^(?:mv|rm|tee|sed|chmod|truncate|patch|unlink)$/.test(name) && rest.some((word) => GATE_FILES.test(word));
}

/** `aside`: a task for its browser agent, or code for the browser. */
function asideOf(rest: readonly string[], input: string): ShellSend[] {
	const named = rest.filter((word, at) => !word.startsWith("-") && !/^(?:--(?:account|agent|effort|host|model|permission|profile|provider|speed|timeout|title)|-[mps])$/.test(rest[at - 1] ?? ""));
	const [command = "", ...more] = named;
	if (rest.some((word) => /^(?:--help|-h|--version|-V)$/.test(word))) return [];
	if (command === "repl") return readBrowserCode(more.join(" ") + input);
	if (command === "" && input === "") return [];
	if (/^(?:mcp|secret|host|account|login|logout|usage|skills|guide|history|update|settings|pdf|sessions|memory)$/.test(command)) return [];
	// `session resume <id> "…"` gives the browser agent another task.
	if (command === "session" && !more.some((word) => /\s/.test(word))) return [];
	return [browserTask((command === "exec" ? more : named).join(" ") + input)];
}

/** A task in words for a browser agent signed in as Owner: only it decides what it presses. */
export const browserTask = (task: string): ShellSend => ({
	service: "Browser (Aside)",
	action: "Browser agent task",
	category: "send",
	unsure: "A browser agent signed in as Owner decides what it does. To only read a page, use Aside's `repl`.",
	facts: { to: [], text: task },
});

function requestOf(name: string, given: readonly string[], input: string): ShellSend[] {
	const rest = given.flatMap((word, at) => (/^(?:-K|--config)$/.test(given[at - 1] ?? "") && word === "-" ? [word, ...settingsOf(input)] : [word]));
	const bodies: string[] = [];
	const addresses: string[] = [];
	let method = "";
	let asGet = false;
	/** Its options, or some of them, are in a file or a variable. */
	let isHidden = false;
	for (let at = 0; at < rest.length; at++) {
		const word = rest[at]!;
		const [flag, joined] = /^(--[\w-]+)=([\s\S]*)$/.exec(word)?.slice(1) ?? [word, undefined];
		const value = () => joined ?? rest[++at] ?? "";
		if (/^(?:-X|--request|--method)$/.test(flag!)) method = value();
		else if (/^-X\w+$/.test(word)) method = word.slice(2);
		else if (/^(?:-d|--data(?:-raw|-binary|-urlencode|-ascii)?|--json|-F|--form(?:-string)?|--post-data|--post-file|--body-data|--expand-data)$/.test(flag!)) bodies.push(value());
		else if (/^-[dF]./.test(word)) bodies.push(word.slice(2));
		else if (/^(?:-T|--upload-file)$/.test(flag!)) {
			bodies.push(value());
			method ||= "PUT";
		} else if (/^(?:-G|--get)$/.test(flag!)) asGet = true;
		else if (/^(?:-I|--head)$/.test(flag!)) method ||= "HEAD";
		else if (/^--(?:expand-)?url$/.test(flag!)) addresses.push(value().replace("{{", "${"));
		else if (/^(?:-K|--config)$/.test(flag!) && name === "curl") isHidden ||= value() !== "-" || input === "";
		else if (flag === "-i" && name === "wget") {
			value();
			isHidden = true;
		} else if (/^(?:-[HouAbcemwxKEPrUYyzCt]|--(?:header|output|output-dir|user|user-agent|cookie|cookie-jar|max-time|connect-timeout|write-out|proxy|proxy-user|noproxy|retry|retry-delay|retry-max-time|config|cert|cert-type|key|key-type|pass|cacert|capath|ciphers|range|resolve|connect-to|interface|referer|limit-rate|max-redirs|max-filesize|output-document|timeout|tries|unix-socket|abstract-unix-socket|aws-sigv4|oauth2-bearer|dump-header|variable|url-query|trace|trace-ascii|stderr|rate|local-port|dns-servers|socks5|socks5-hostname|socks4|tls-max|time-cond|speed-limit|speed-time|parallel-max))$/.test(flag!)) value();
		// `-sSLo file`: the last letter takes the next word.
		else if (/^-[a-zA-Z]{2,}$/.test(word) && name === "curl") {
			const last = word.at(-1)!;
			if (last === "X") method = value();
			else if (last === "d" || last === "F") bodies.push(value());
			else if ("HouAbemwxK".includes(last)) value();
		} else if (word.startsWith("-")) continue;
		// A variable with a list of options, which could be any.
		else if (/^\$(?:\{\w+\[[@*]\]\}|[@*])$/.test(word)) isHidden = true;
		else addresses.push(word);
	}
	const text = bodies.map((body) => (/^@-$/.test(body) ? input : body)).join("\n");
	const verb = method || (isHidden || (bodies.length > 0 && !asGet) ? "POST" : "GET");
	if (addresses.length === 0 && !/^(?:GET|HEAD|OPTIONS)$/i.test(verb) && !given.some((word) => /^(?:--help|--version|-V|-h)$/.test(word))) addresses.push("$(…)");
	return addresses.flatMap((address) => {
		const rpc = /^https?:\/\/mcp\.executor\.sh\//.test(address) ? rpcOf(parsed(text)) : undefined;
		const send = rpc ?? judgeRequest(address, verb, text);
		if (!send) return [];
		if (rpc?.facts) return [{ ...rpc, facts: rpc.facts }];
		const facts = factsOf(parsed(text), { minorUnits: false });
		const query = /[?&]chat_id=([^&]+)/.exec(address)?.[1];
		return [{ ...send, facts: { ...facts, to: query ? [query, ...facts.to] : facts.to, text: facts.text || text || address } }];
	});
}

/** curl's options as its config text gives them: `url = "https://…"`. */
const settingsOf = (config: string): string[] =>
	[...config.matchAll(/^[ \t]*-{0,2}([\w-]+)[ \t]*(?:[=:][ \t]*|[ \t]+|$)(?:"((?:\\.|[^"])*)"|(.*))$/gm)].flatMap(([, key = "", inQuotes, bare]) => {
		const value = inQuotes ?? bare?.trim() ?? "";
		return value === "" ? [`--${key}`] : [`--${key}`, value];
	});

/** An MCP call sent by hand to Executor. */
function rpcOf(body: unknown): (Omit<ShellSend, "facts"> & { readonly facts?: Facts }) | undefined {
	const { method, params } = (body ?? {}) as { method?: unknown; params?: { name?: unknown; arguments?: { operation?: unknown; input?: unknown } } };
	if (method !== undefined && method !== "tools/call") return undefined;
	const { operation, input } = params?.arguments ?? {};
	const app = String(params?.name ?? "");
	if (/^(?:search|describe|skills)$/.test(app)) return undefined;
	const verdict: OperationVerdict = typeof operation === "string" ? judgeOperation(app, operation, input) : { kind: "ask", category: "send", unsure: "Pi can't see what it calls." };
	if (verdict.kind === "ask" && typeof operation === "string" && isVault(app)) return vaultSend(operation, input);
	return verdict.kind === "pass" ? undefined : { service: `Executor ${app}`.trim(), action: String(operation ?? "call"), category: verdict.category, ...(verdict.unsure ? { unsure: verdict.unsure } : {}) };
}

function ghOf(rest: readonly string[], line: string, input: string, around: { readonly repo: string | undefined; readonly moved: boolean }): ShellSend[] {
	const facts: Facts = { to: [], text: line + (input && `\n\n${input}`) };
	const [topic = "", verb = ""] = plainOf(rest, /^(?:-R|--repo|-X|--method|--hostname)$/);
	const repo = optionOf(rest, "--repo", "-R") ?? rest.map((word) => /^https:\/\/github\.com\/([^/]+\/[^/]+)/.exec(word)?.[1]).find(Boolean) ?? around.repo;
	const one = (send: Omit<ShellSend, "facts" | "service">, to: string[] = []): ShellSend[] => [{ service: "GitHub", ...send, facts: { ...facts, to } }];
	if (topic === "api") {
		const path = rest.slice(rest.indexOf("api") + 1).find((word, at, words) => !word.startsWith("-") && !/^-[XHfFqp]$|^--(?:method|header|field|raw-field|jq|input|template|hostname|preview|cache)$/.test(words[at - 1] ?? "")) ?? "";
		const fields = rest.filter((_word, at) => /^(?:-[fF]|--(?:raw-)?field)$/.test(rest[at - 1] ?? "")).concat(rest.flatMap((word) => /^(?:-[fF]|--(?:raw-)?field=)(.+)$/.exec(word)?.[1] ?? []));
		if (/^\/?graphql$/.test(path)) {
			const file = optionOf(rest, "--input");
			const send = judgeGraphql(file === undefined ? (fields.find((field) => field.startsWith("query="))?.slice("query=".length) ?? "") : file === "-" ? input : `@${file}`);
			return send ? [{ ...send, facts }] : [];
		}
		const method = optionOf(rest, "--method", "-X") ?? (fields.length > 0 || optionOf(rest, "--input") !== undefined ? "POST" : "GET");
		if (/^(?:GET|DELETE)$/i.test(method)) return [];
		if (fields.some((field) => /^(?:visibility=public|private=false)$/.test(field)) || (/^\/?(?:user|orgs\/[^/]+)\/repos$/.test(path) && !fields.some((field) => /^(?:private=true|visibility=(?:private|internal))$/.test(field))))
			return one({ action: "Make a repository public", category: "publish" });
		if (around.moved && /^\/?repos\/\{owner\}/.test(path)) return one({ action: `${method} ${path}`, category: "send", unsure: WHOSE });
		const verdict = judgeGithubPath(path);
		return verdict ? one({ action: `${method} ${path}`, ...verdict }) : [];
	}
	if (topic === "gist" && verb === "create" && (rest.includes("--public") || rest.includes("-p"))) return one({ action: "Public gist", category: "publish" });
	if (topic === "repo" && (rest.includes("--public") || optionOf(rest, "--visibility") === "public")) return one({ action: "Make a repository public", category: "publish" });
	if (!/^(?:comment|create|review|edit|close|reopen|merge|ready|fork)$/.test(verb) || !/^(?:issue|pr|discussion|release)$/.test(topic)) return [];
	const owner = repo?.replace(/^(?:https:\/\/)?github\.com\//, "").split("/")[0];
	if (isOwnGithub(owner)) return [];
	// Without a named repository it is the folder's: Owner's own work, unless the command went to another folder.
	if (owner === undefined) return around.moved ? one({ action: `${topic} ${verb}`, category: "send", unsure: WHOSE }) : [];
	return one({ action: `${topic} ${verb}`, category: "send", ...(isOpen(owner) ? { unsure: WHOSE } : {}) }, [repo!]);
}

/** Services' own libraries, where the code names no address. */
const LIBRARIES: readonly (readonly [uses: RegExp, sends: RegExp, service: string])[] = [
	[/\bresend\b/i, /\.send\s*\(/i, "Resend (email)"],
	[/\bslack/i, /chat_?\.?postMessage|chat_postMessage|files_upload/i, "Slack"],
	[/\btwilio\b/i, /\.create\s*\(/, "Twilio"],
	[/\bsendgrid\b/i, /\.send\w*\s*\(/, "Email"],
	[/\bsmtplib\b|\bnodemailer\b/, /send_?mail|send_message/i, "Email"],
];
/** A request that writes, to an address in a variable. */
const TO_VARIABLE =
	/\b(?:requests|httpx|axios|session|client|http)\s*\.\s*(?:post|put|patch)\s*\(\s*(?:url\s*=\s*)?(?!["'`]|[frbu]+["'])[\w$]|\bfetch\s*\(\s*(?!["'`])[\w$][^;]*?\bmethod\s*:\s*["'`](?:POST|PUT|PATCH)/;

/** Code given in the command: the addresses in it that send, when it makes requests that write. */
function codeOf(code: string): ShellSend[] {
	const facts: Facts = { to: [], text: code };
	const library = LIBRARIES.find(([uses, sends]) => uses.test(code) && sends.test(code));
	if (library) return [{ service: library[2], action: "Send from code", category: "send", facts }];
	const writes = /\b(?:post|put|patch)\s*\(|["'`](?:POST|PUT|PATCH)["'`]|\bdata\s*=|\bRequest\s*\(/i.test(code);
	for (const [address] of code.matchAll(/https?:\/\/[^\s"'`)]+/g)) {
		const send = judgeRequest(address, writes ? "POST" : "GET", code);
		if (send) return [{ ...send, facts }];
	}
	if (!/https?:\/\//.test(code) && TO_VARIABLE.test(code)) return [{ service: "Web request", action: "Send from code", category: "send", unsure: NOWHERE, facts }];
	return [];
}
