// What code for Owner's browser (Aside) sends, as far as it says. The page a press acts on decides, never an address typed
// into a field: any press on a page with people on it or on one nobody knows, whatever could send a job application
// (`jobs.ts`), and elsewhere a button named "Send" or "Submit", a send shortcut, a request that writes, a call of a
// site's own helper (`slack.…`). On our own pages, where Owner is signed in to this Pi, a press asks only when it approves
// something, reaches people or bots, changes the gate, or can't be told. Pure. What a press on another page does can't be
// seen (README, "What it can't see").

import { isRead } from "./apps.ts";
import { applicationSend, goesOn, hostOf, isApplication, isFinal, isLastStep, jobPage, partsOf, SENDS_APPLICATION } from "./jobs.ts";
import { type Range, Script } from "./script.ts";
import type { ShellSend } from "./shell.ts";
import { fromListing, type Listed, type Name, selected, type Target, targetsOf, UNSEEN } from "./target.ts";

/** What is known of the browser before a call (`tabs.ts`). */
export type BrowserPage = {
	/** The addresses that may be open; `""` for one that can't be told. None: nothing is known. */
	readonly open?: readonly string[];
	/** What the last page listing calls each element: `e36` is `button "Send"`. */
	readonly labels?: ReadonlyMap<string, string>;
	/** The open page's title, and whether what was seen of it or filled in there is an application form. */
	readonly title?: string;
	readonly isForm?: boolean;
	/** Whether its last listing says that no step of the form comes after this one. */
	readonly isLast?: boolean;
	/** Whether an earlier call may have changed what its buttons say. */
	readonly isRenamed?: boolean;
	/** The addresses behind each variable that holds a tab, `page` among them. */
	readonly tabs?: ReadonlyMap<string, readonly string[]>;
	/** What earlier calls set their variables to: they live on in the browser's console. */
	readonly known?: ReadonlyMap<string, string>;
};

const SENDS =
	/\b(?:send|post|publish|tweet|reply|comment|invite|pay|buy|purchase|order|check ?out|subscribe|donate|share|approve|connect|follow|rsvp|book now|book|join)\b/i;
/** AI chat and research sites where routine chatting, clicking Send, Enter, and prompt submits are allowed. */
const AI_RESEARCH =
	/^(?:.+\.)?(?:chatgpt\.com|chat\.openai\.com|claude\.ai|gemini\.google\.com|aistudio\.google\.com|perplexity\.ai)$/i;
const isAIResearch = (address: string): boolean => AI_RESEARCH.test(hostOf(address));
const PEOPLE =
	/^(?:.+\.)?(?:mail\.google\.com|linkedin\.com|x\.com|twitter\.com|facebook\.com|messenger\.com|instagram\.com|threads\.net|threads\.com|tiktok\.com|slack\.com|discord\.com|reddit\.com|web\.whatsapp\.com|messages\.google\.com|web\.telegram\.org|outlook\.(?:com|live\.com|office\.com)|mail\.yahoo\.com|mail\.proton\.me|teams\.(?:microsoft|live)\.com|signal\.org|checkout\.stripe\.com|buy\.stripe\.com|billing\.stripe\.com|paypal\.com|checkout\.shopify\.com|checkout\.paddle\.com|lemonsqueezy\.com|pay\.google\.com|pay\.apple\.com|(?:my\.|start\.)?1password\.com|sites\.ruddir\.com)$/i;
/** Billing, checkout, banking, and payment hosts or paths. */
const MONEY_HOST =
	/^(?:.+\.)?(?:checkout\.stripe\.com|buy\.stripe\.com|billing\.stripe\.com|dashboard\.stripe\.com|paypal\.com|checkout\.shopify\.com|checkout\.paddle\.com|lemonsqueezy\.com|pay\.google\.com|pay\.apple\.com|square\.site|(?:billing|checkout|pay|payments|bank|banking)\..+)$/i;
const MONEY_PATH = /\/(?:checkout|billing|payment|payments|purchase|order|orders|subscribe|upgrade|bank|banking|wire|transfer)(?:[/?#-]|$)/i;
const MONEY_ACTION =
	/\b(?:pay|buy|purchase|order|check ?out|subscribe|donate|place order|confirm payment|upgrade(?: plan)?|complete purchase|add funds|wire transfer|send money)\b/i;
/** Irreversible deletes and access / key / credential changes. */
const DELETE_KEY_PATH = /\/(?:settings\/(?:security|tokens|keys|api-keys|billing|members|access|danger)|api-keys|deploy-keys|ssh-keys)(?:[/?#-]|$)/i;
const DELETE_KEY_ACTION =
	/\b(?:delete (?:repo|repository|account|project|database|bucket|domain|record|dns|secret|key|token|vault|item|all|permanently)|permanently delete|remove member|revoke|rotate key|api key|deploy key|access key|ssh key|create token|generate token|reset password|change password|2fa|mfa|passkey|permissions?|grant access|add member|invite)\b/i;
/** Public publish actions. */
const PUBLISH_ACTION = /\b(?:publish|tweet|repost|make public|post publicly)\b/i;
/** Combined high-stakes action words for general web browsing and AI research sites. */
const HIGH_STAKES_ACTION = new RegExp(`(?:${MONEY_ACTION.source}|${DELETE_KEY_ACTION.source}|${PUBLISH_ACTION.source})`, "i");
/** Whether an address is a high-stakes money/billing or delete/keys path. */
const isHighStakesPath = (address: string): boolean => {
	const parts = partsOf(address);
	if (!parts) return false;
	return MONEY_HOST.test(hostOf(address)) || MONEY_PATH.test(parts.pathname) || DELETE_KEY_PATH.test(parts.pathname);
};
/** GitHub write paths that affect public repos, issues, PRs, discussions, or keys. */
const GITHUB_WRITE_PATH = /\/(?:issues(?:\/(?:new|\d+))?|compare\/|pull(?:s|\/(?:new|\d+))|discussions(?:\/|$)|settings(?:\/|$)|new(?:[/?#]|$))/i;
const isGitHubHighStakes = (address: string): boolean => {
	const parts = partsOf(address);
	if (!parts) return false;
	return /^(?:.+\.)?github\.com$/i.test(hostOf(address)) && GITHUB_WRITE_PATH.test(parts.pathname);
};
/** Where this Pi's own page is: Owner is signed in there. Only its own names, not every tailnet's. */
const THIS_PI = /^(?:pi\.example\.com|primary-host|(?:[\w-]+\.)?example-tailnet\.ts\.net|100\.64\.0\.1)$/;
/** A page this machine serves: a demo, or this Pi by another name. */
const THIS_MACHINE = /^(?:localhost|.+\.localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1?\])$/;
/** Another machine of a tailnet: someone else's page, or another Pi. So what an outside page asks about asks, and what a Pi's does. */
const TAILNET = /^(?:100\.\d+\.\d+\.\d+|primary-host\..+|.+\.ts\.net)$/;
const isOwn = (address: string) => THIS_PI.test(hostOf(address)) || THIS_MACHINE.test(hostOf(address));
/** Aside's helpers for a site, signed in as Owner, and its own agent. */
const HELPERS = /(?<![\w$."'`])(slack|gmail|notion|googleDocs|googleSheets|googleCalendar|linkedin|youtube|discord|twitter|x|whatsapp|aside(?=\s*\.\s*sessions))\s*\.\s*([A-Za-z_$][\w$.]*)\s*\(/g;

const listingOf = (output: unknown) => (typeof output === "string" ? output : (JSON.stringify(output) ?? "")).replace(/\\+n/g, "\n").replace(/\\+"/g, '"');
/** Whether a call's output lists a form's last step. */
export const showsLast = (output: unknown): boolean => isLastStep(listingOf(output));
/** What the elements a listing names are called, `- button "Send" [ref=e36]`; undefined when it lists none. */
export function labelsIn(output: unknown): ReadonlyMap<string, string> | undefined {
	const found = [...listingOf(output).matchAll(/\b([\w-]{1,40})(?: "((?:[^"\n])*)")?(?: \[(?!ref=)[^\]\n]*\])* \[ref=((?:f\d+)?e\d+)\]/g)];
	return found.length === 0 ? undefined : new Map(found.map(([, role = "", name, ref = ""]) => [ref, name ? `${role} "${name}"` : role]));
}

// Reading the code.

/** Something the code does that could send. */
type Act = {
	readonly at: number;
	/** `key`: Enter, Space or a typed new line. `other key`: any other. `check`: a box is ticked. `hidden`: it can't be told what it does. */
	readonly kind: "press" | "submit" | "key" | "other key" | "check" | "hidden";
	targets: readonly Target[];
	readonly key?: string;
	/** The variable its page or element is in. */
	readonly root?: string | undefined;
	/** What stands around it, for words a service's button has. */
	readonly words: readonly string[];
};

/** A page the code opens: its addresses, `""` for one that can't be told. */
export type Move = { readonly at: number; readonly addresses: readonly string[]; readonly kind: "new" | "same"; readonly root?: string | undefined; readonly into?: string | undefined };

const PRESSES = /^(?:click|dblclick|tap|press|submit|requestSubmit|dispatchEvent|trigger|check|uncheck|setChecked|down|type|pressSequentially|insertText|dragAndDrop|dragTo)$/;
/** What runs a text as code in the page. */
const RUNS = /^(?:evaluate|evaluateHandle|\$eval|\$\$eval|addInitScript|waitForFunction)$/;
/** What gives a page's buttons other names or another meaning: then a name says nothing. */
const RENAMES = /^(?:setAttribute|toggleAttribute|removeAttribute|replaceChildren|replaceWith|insertAdjacent\w+|insertBefore|appendChild|append|prepend|setContent|fulfill)$/;
const NAMING = /^(?:type|name|id|class|title|value|alt|for|form|formaction|action|role|href|on\w+|aria-label\w*|data-.+)$/i;
const RENAMED = /^(?:type|data|textContent|innerText|innerHTML|outerHTML|ariaLabel|nodeValue|id|htmlFor|form|formAction|action)$/;
const HANDLERS = /^on(?:click|submit|press|key\w*|mouse\w*|pointer\w*|action|change)$/i;
/** The same, in a text that may be run as code. */
const CODE_IN_TEXT = /\b(?:click|submit|requestSubmit|dispatchEvent|press|fetch|sendBeacon|axios[\w.]*|ajax|post|put|patch)\s*\(|\bXMLHttpRequest\b|\bnew\s+(?:WebSocket|Request)\b/;
/** What sends a request. Under any name but its own, what it sends can't be told. */
const REQUESTS = /^(?:fetch|XMLHttpRequest|sendBeacon|axios|WebSocket|jQuery)$/;
const HARMLESS_EVENTS = /^(?:input|change|blur|focus|focusin|focusout|scroll|resize|mouse(?:over|enter|move|out|leave)|pointer(?:over|enter|move|out|leave))$/;
const TYPES_TEXT = /^(?:fill|type|pressSequentially|insertText|setValue|selectOption|setInputFiles)$/;
const OPENS = /^(?:openTab|openOrAttachTab)$/;
/** Names for the open page, and for what is in it. */
const HERE = /^(?:page|document|window|globalThis|self|this|top|parent|event|Object|Array|Promise|HTML\w*Element|\$\$?)$/;
const isHere = (root: string | undefined): root is undefined => root === undefined || HERE.test(root);
/** Stands for a variable that may be any. */
const ANY = "*";
/** Takes over a tab that the code doesn't name. */
const TAKES = /^(?:attach\w*Tab|getTabByTargetId|newPage|pages|tabs)$/;
/** What the browser's console knows by itself. */
const BUILT_IN = new Set(
	(
		"openTab openOrAttachTab closeTab focusTab snapshot annotatedScreenshot checkLayout listBrowserTabs display sleep fetch handOff secret resetRepl setTimeout setInterval clearTimeout " +
		"clearInterval requestAnimationFrame queueMicrotask structuredClone parseInt parseFloat isNaN isFinite String Number Boolean Array Object Symbol BigInt Date RegExp Error Promise Map Set WeakMap " +
		"encodeURIComponent decodeURIComponent encodeURI decodeURI escape unescape atob btoa getComputedStyle matchMedia scrollTo scrollBy scroll alert URL Blob File FormData Headers Event CustomEvent InputEvent " +
		"addEventListener removeEventListener getSelection postMessage super of in do else yield delete void throw case new with if for while switch catch function return typeof await async import eval Function require $ $$ print log " +
		"attachBrowserTab attachActiveBrowserTab getTabByTargetId open"
	).split(" "),
);

/** Whether `at` is in one of `ranges`, in order of their start; those of a chain may hold one another. */
function isIn(ranges: readonly Range[], at: number): boolean {
	let low = 0;
	let high = ranges.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (ranges[middle]![0] <= at) low = middle + 1;
		else high = middle;
	}
	for (let i = low - 1; i >= Math.max(0, low - 8); i--) if (at < ranges[i]![1]) return true;
	return false;
}

class Reading {
	readonly script: Script;
	readonly acts: Act[] = [];
	/** Whether it may change what the page's buttons say. */
	readonly isRenaming: boolean;
	readonly moves: Move[] = [];
	/** Requests that write, or may: with their address, when it is written out. */
	readonly requests: { readonly at: number; readonly address: string | undefined }[] = [];
	/** Every text in the code but those typed into a field. */
	readonly texts: string[] = [];
	#typed: Range[] | undefined;
	/** The elements pressed so far, by their number in the listing. */
	readonly #pressed = new Set<string>();
	#printed: Range[] | undefined;
	/** Where the call's own code starts: before it stand the variables of earlier calls it uses. */
	readonly #own: number;
	/** The places in there that run when the call uses them. */
	readonly #later: Range[] = [];
	/** Where the page was read again, so that the last listing no longer counts. */
	readonly #reread: number[] = [];
	readonly #page: BrowserPage;

	constructor(code: string, page: BrowserPage, depth = 0) {
		this.#page = page;
		const before = depth === 0 ? knownBefore(code, page.known) : "";
		this.script = new Script(before + code);
		const own = this.script.tokens.findIndex(({ at }) => at >= before.length);
		this.#own = own < 0 ? this.script.tokens.length : own;
		this.isRenaming = this.script.tokens.some((_token, at) => this.#renames(at));
		this.#readLater();
		this.#readMoves();
		this.#readActs(depth);
		// Its elements may no longer be what they are called.
		if (this.isRenaming || page.isRenamed) for (const act of this.acts) act.targets = [UNSEEN];
	}

	/** Whether what stands at `at` changes what is on the page: a text, a name, what a button does. */
	#renames(at: number): boolean {
		const { script } = this;
		const name = script.nameAt(at);
		if (script.is(at, "[") && script.is(script.mate(at) + 1, "=")) return script.valuesOf([at + 1, script.mate(at)]).values.some((key) => RENAMED.test(key));
		if (name === undefined || !script.is(at - 1, ".", "?.")) return false;
		if (name === "assign" && script.is(at + 1, "(")) return script.tokens.slice(at, script.mate(at + 1)).some(({ value }) => RENAMED.test(value));
		const isCall = RENAMES.test(name) && script.is(at + 1, "(");
		if (!isCall && !(RENAMED.test(name) && script.is(at + 1, "=", "+="))) return false;
		if (/Attribute$/.test(name)) {
			const { values, isOpen } = script.valuesOf(script.parts(at + 1)[0] ?? [at, at]);
			if (!isOpen && !values.some((key) => NAMING.test(key))) return false;
		}
		// What has no name and does nothing when pressed: a sound, a style, something for the page's head.
		const [from, to] = this.#receiver(at);
		if (script.is(to - 1, "head") && script.is(to - 3, "document")) return false;
		return /^(?:append|appendChild|prepend|insertBefore)$/.test(name) ? !script.parts(at + 1).slice(0, 1).every((each) => this.#isQuiet(each)) : !this.#isQuiet([from, to]);
	}

	/** Whether `range` is an element made here that shows no text of its own. */
	#isQuiet([from, to]: Range): boolean {
		const { script } = this;
		const name = to === from + 1 ? script.nameAt(from) : undefined;
		const made = name === undefined ? [] : script.sourcesOf(name).whole;
		return (
			made.length > 0 &&
			made.every((range) => {
				const [step, more] = script.chain(range)?.steps ?? [];
				const [tag] = (step?.name === "createElement" && more === undefined && step.args) || [];
				const { values, isOpen } = tag ? script.valuesOf(tag) : { values: [], isOpen: true };
				return !isOpen && values.every((each) => /^(?:audio|video|canvas|style|script|link)$/.test(each));
			})
		);
	}

	#readLater(): void {
		for (let i = 0; i < this.#own; i++) {
			if (!this.script.is(i, "=>", "function")) continue;
			let end = i + 1;
			while (end < this.#own && !this.script.is(end, ";")) end = this.script.is(end, "(", "[", "{") ? this.script.mate(end) + 1 : end + 1;
			this.#later.push([i, end]);
			i = end;
		}
	}

	#runs = (at: number): boolean => at >= this.#own || this.#later.some(([from, to]) => at >= from && at < to);

	/** The variable a chain starts from, through others it was set to; `ANY` when it may be one of several. */
	rootOf(range: Range, depth = 0): string | undefined {
		const found = new Set(
			this.script.choices(range).map((each) => {
				const name = this.script.nameAt(each[0]);
				if (name === undefined || depth > 8) return name;
				const { whole } = this.script.sourcesOf(name);
				if (this.#page.tabs?.has(name) && !this.script.isMade(name)) return whole.some(([from]) => from >= this.#own) ? ANY : name;
				// What opens a tab gives it no name of its own: the variable it is kept in does.
				const roots = new Set(whole.map((from) => this.rootOf(from, depth + 1)).map((root) => (root !== undefined && (OPENS.test(root) || TAKES.test(root)) ? name : root)));
				return roots.size > 1 ? ANY : ([...roots][0] ?? name);
			}),
		);
		return found.size > 1 ? ANY : [...found][0];
	}

	#receiver(at: number): Range {
		return [this.script.chainStart(at - 1), at - 1];
	}

	#readMoves(): void {
		const { script } = this;
		const add = (at: number, value: Range | undefined, kind: Move["kind"], root?: string, into?: string) => {
			const { values, isOpen } = value === undefined ? { values: [], isOpen: true } : script.valuesOf(value);
			const addresses = values.flatMap((each) => (/^\s*javascript:/i.test(each) ? [] : [addressOf(each, this.#page.open ?? [])]));
			// A variable, or one joined to an address whose host is open too.
			const isUnseen = isOpen && (addresses.length === 0 || addresses.some((address) => hostOf(address) === ""));
			if (isUnseen) addresses.push("");
			if (addresses.length > 0) this.moves.push({ at, addresses: [...new Set(addresses)], kind, root, into });
		};
		script.tokens.forEach(({ kind, value }, at) => {
			if (!this.#runs(at)) return;
			if (kind === "text") {
				if (value === "Page.navigate" || value === "Target.createTarget") {
					const inside = script.tokens.slice(at, at + 40).find((token) => token.kind === "text" && /^https?:/.test(token.value));
					this.moves.push({ at, addresses: [inside?.value ?? ""], kind: "same", root: undefined });
				} else if (/^(?:goto|openTab|openOrAttachTab|popup|page)$/.test(value) && (script.is(at - 1, "[") || (script.is(at - 1, "(") && /^waitForEvent$/.test(script.nameAt(at - 2) ?? "")))) add(at, undefined, "new");
				return;
			}
			if (kind !== "name") return;
			const isCall = script.is(at + 1, "(");
			const [first] = isCall ? script.parts(at + 1) : [];
			const isMember = script.is(at - 1, ".", "?.");
			if (OPENS.test(value) || (value === "goto" && isMember)) {
				const root = value === "goto" && isMember ? this.rootOf(this.#receiver(at)) : undefined;
				// `const o = openTab`: any address in the code may be opened by it.
				if (!isCall) add(at, undefined, "new");
				else add(at, first, value === "goto" ? "same" : "new", root, this.#setsAt(at));
			} else if (TAKES.test(value) && !script.isSet(value) && !(isMember && value === "tabs") && !script.isProperty(at - 1) && (isCall || value === "tabs")) add(at, undefined, "new", undefined, this.#setsAt(at));
			else if (value === "open" && isCall && (isMember ? script.is(at - 2, "window", "globalThis", "self") : !script.isSet(value))) add(at, first, "new");
			else if (/^(?:assign|replace)$/.test(value) && isMember && script.is(at - 2, "location") && isCall) add(at, first, "same");
			else if (value === "location" && script.is(at + 1, "=")) add(at, this.#after(at + 2), "same");
			else if (/^(?:href|pathname|search)$/.test(value) && isMember && script.is(at + 1, "=")) add(at, this.#after(at + 2), "same");
			if (/^(?:snapshot|annotatedScreenshot|reload|goBack|goForward)$/.test(value) && isCall) this.#reread.push(at);
		});
		// Where an address can't be told, each one the code has counts too.
		if (this.moves.some(({ addresses }) => addresses.includes(""))) {
			const others = script.tokens.flatMap(({ kind, value }, at) => (kind === "text" && at >= this.#own && /^https?:\/\//.test(value) && !this.#isTyped(at) ? [value] : []));
			if (others.length > 0) this.moves.push({ at: this.moves[0]!.at, addresses: others, kind: "same", root: undefined });
		}
		this.#reread.push(...this.moves.map(({ at }) => at));
	}

	/** The expression after an `=`. */
	#after(from: number): Range {
		let end = from;
		while (end < this.script.tokens.length && !this.script.is(end, ";", ",", ")", "}", "]")) end = this.script.is(end, "(", "[", "{") ? this.script.mate(end) + 1 : end + 1;
		return [from, end];
	}

	/** The variable set to what is called at `at`: `const tab = await openTab(…)`. */
	#setsAt(at: number): string | undefined {
		const equals = this.script.is(at - 1, "await") ? at - 2 : at - 1;
		return this.script.is(equals, "=") ? this.script.nameAt(equals - 1) : undefined;
	}

	#isTyped = (at: number): boolean => {
		if (this.#typed === undefined) {
			this.#typed = [];
			this.script.tokens.forEach(({ kind, value }, i) => {
				if (kind !== "name") return;
				if (TYPES_TEXT.test(value) && this.script.is(i + 1, "(")) this.#typed!.push(...this.script.parts(i + 1).slice(-1));
				else if (value === "value" && this.script.is(i - 1, ".") && this.script.is(i + 1, "=")) this.#typed!.push(this.#after(i + 2));
			});
			this.#typed.sort(([a], [b]) => a - b);
		}
		return isIn(this.#typed, at);
	};

	/** Whether a text is only written to the console. */
	#isPrinted = (at: number): boolean => {
		if (this.#printed === undefined) {
			this.#printed = [];
			this.script.tokens.forEach(({ value }, i) => {
				if (value === "console" && this.script.is(i + 1, ".") && this.script.is(i + 3, "(")) this.#printed!.push([i, this.script.mate(i + 3)]);
			});
		}
		return isIn(this.#printed, at);
	};

	/** What the last listing calls an element, for a press at `at`. */
	#listedAt = (at: number): Listed => (ref) => {
		if (this.#reread.some((read) => read < at)) return undefined;
		const label = this.#page.labels?.get(ref);
		// The button "Next", pressed once, may be "Submit" the second time.
		if (label?.startsWith("button") && (this.#pressed.has(ref) || this.script.isRepeated(at))) return undefined;
		this.#pressed.add(ref);
		return label;
	};

	#readActs(depth: number): void {
		const { script } = this;
		const { tokens } = script;
		const hasKeyCodes = tokens.some(({ kind, value }) => (kind === "name" ? /^from(?:Char|Code)/.test(value) : kind === "text" && /[\r\n]/.test(value) && !/\n.*\n/s.test(value)));
		tokens.forEach(({ kind, value }, at) => {
			if (kind === "text" || kind === "pattern") {
				const isTyped = this.#isTyped(at);
				if (at >= this.#own && !isTyped) this.texts.push(value);
				// `Reflect.get(window, "fetch")`
				if (kind === "text" && this.#runs(at) && !isTyped && !this.#isPrinted(at) && REQUESTS.test(value) && !script.is(at - 1, "===", "==", "!==", "!=") && !script.is(at + 1, ":", "in")) this.requests.push({ at, address: undefined });
				if (this.#runs(at) && !isTyped && !this.#isPrinted(at) && CODE_IN_TEXT.test(value)) {
					if (depth < 3) this.#runText(at, value.replace(/^\s*javascript:/i, ""), depth);
					else this.acts.push(this.#hidden(at));
				}
				return;
			}
			if (!this.#runs(at)) return;
			if (kind === "mark") {
				// `b["click"]()`, `b[name]()`
				if (value === "(" && script.is(at - 1, "]")) {
					const open = script.mate(at - 1);
					const isMember = open > 0 && (script.is(open - 1, ")", "]", "?.") || (script.nameAt(open - 1) !== undefined && !/^(?:return|await|of|in|case|=>)$/.test(script.nameAt(open - 1)!)));
					if (!isMember) return;
					const { values, isOpen } = script.valuesOf([open + 1, at - 1]);
					if ((isOpen && script.is(open - 1, "window", "globalThis", "self", "navigator")) || values.some((name) => REQUESTS.test(name) || /^(?:post|put|patch|ajax)$/.test(name) || (name === "open" && this.#hasXhr()))) this.requests.push({ at, address: undefined });
					if (isOpen || values.some((name) => PRESSES.test(name) || HANDLERS.test(name) || /^(?:eval|Function|send)$/.test(name))) this.acts.push(this.#hidden(at, [script.chainStart(open), open]));
				} else if (value === "[" && !script.is(script.mate(at) + 1, "(") && (script.is(at - 1, ")", "]", "?.") || (script.nameAt(at - 1) !== undefined && !BUILT_IN.has(script.nameAt(at - 1)!)))) {
					// `prototype["sub" + "mit"]`, taken out to be called later.
					const { values, isOpen } = script.valuesOf([at + 1, script.mate(at)]);
					// `globalThis[name]` can be anything the page has.
					if ((isOpen && script.is(at - 1, "window", "globalThis", "self", "navigator")) || values.some((name) => REQUESTS.test(name))) this.requests.push({ at, address: undefined });
					if (values.some((name) => /^(?:click|submit|requestSubmit|dispatchEvent|eval|Function|send)$/.test(name))) this.acts.push(this.#hidden(at));
				}
				return;
			}
			const isMember = script.is(at - 1, ".", "?.");
			const open = script.is(at + 1, "?.") ? at + 2 : at + 1;
			const isCall = script.is(open, "(");
			const args = isCall ? script.parts(open) : [];
			if (isMember && isCall && PRESSES.test(value)) this.#press(at, value, args, hasKeyCodes);
			else if (isMember && isCall && HANDLERS.test(value)) this.acts.push(this.#hidden(at, this.#receiver(at)));
			else if (isMember && isCall && value === "send") this.#devTools(at, args);
			else if (isMember && value === "send" && this.#hasDevTools()) this.acts.push(this.#hidden(at));
			else if (isMember && isCall && RUNS.test(value)) this.#runsText(at, args[value.startsWith("$") ? 1 : 0], depth);
			else if (isCall && !isMember && script.sourcesOf(value).whole.some((from) => this.#isPicked(from))) this.acts.push(this.#hidden(at));
			// The method itself, handed on or taken out.
			else if (/^(?:click|submit|requestSubmit)$/.test(value) && !isCall && (isMember ? !script.is(at + 1, "=", "===", "!==") : !script.is(at + 1, ":") && !script.isSet(value)) && !(isMember && script.is(at - 2, "Event"))) this.acts.push(this.#hidden(at));
			else if (value === "click" && !isMember && script.is(at - 1, "{", ",") && script.is(at + 1, ":", "}", ",") && script.is(script.mate(at - 1) + 1, "=")) this.acts.push(this.#hidden(at));
			else if (!isMember && /^(?:eval|Function|import)$/.test(value) && !script.is(at + 1, ":")) this.acts.push(this.#hidden(at));
			else if (isCall && !isMember && !script.is(at - 1, "new") && !script.isSet(value) && !BUILT_IN.has(value) && !script.is(script.mate(open) + 1, "{", "=>")) this.acts.push(this.#hidden(at));
			else if (isMember && isCall && (value === "addScriptTag" || (value === "createElement" && args[0] && this.#mayBeScript(args[0])))) this.acts.push(this.#hidden(at));
			this.#request(at, value, isMember, args);
		});
	}

	#hidden = (at: number, receiver?: Range): Act => ({ at, kind: "hidden", targets: [UNSEEN], words: receiver ? this.#wordsIn(receiver) : [], root: receiver && this.rootOf(receiver) });

	/** The words in `range`, and in what its variable is set to. */
	#wordsIn(range: Range, depth = 0): string[] {
		const found: string[] = [];
		for (let i = range[0]; i < range[1]; i++) if (/^(?:text|pattern)$/.test(this.script.tokens[i]!.kind)) found.push(this.script.tokens[i]!.value);
		const name = this.script.nameAt(range[0]);
		if (name !== undefined && depth < 4) for (const each of this.script.sourcesOf(name).whole) if (each[1] <= range[0] || each[0] > range[1]) found.push(...this.#wordsIn(each, depth + 1));
		return found.slice(0, 200);
	}

	#press(at: number, verb: string, args: readonly Range[], hasKeyCodes: boolean): void {
		const { script } = this;
		const receiver = this.#receiver(at);
		const listed = this.#listedAt(at);
		const root = this.rootOf(receiver);
		const isOptions = (range: Range | undefined) => range === undefined || script.is(range[0], "{");
		const add = (kind: Act["kind"], targets: readonly Target[], key?: string): void =>
			void this.acts.push({ at, kind, targets: targets.length > 0 ? targets : [UNSEEN], root, words: [...this.#wordsIn(receiver), ...args.flatMap((each) => this.#wordsIn(each))], ...(key === undefined ? {} : { key }) });
		/** `page.click("#a")` names its element first; `locator.click()` is one. */
		const picked = (rest: number): Target[] => {
			const own = targetsOf(script, receiver, listed);
			const [first] = args;
			if (own.length > 0 && !own.includes(UNSEEN)) return own;
			if (args.length <= rest || isOptions(first)) return own;
			const { values, isOpen } = script.valuesOf(first!);
			return isOpen || values.some((each) => /^-?[\d.]+$/.test(each)) ? [UNSEEN] : values.flatMap((each) => selected(each, listed));
		};
		if (verb === "submit" || verb === "requestSubmit") return add("submit", targetsOf(script, receiver, listed));
		if (/^(?:check|uncheck|setChecked)$/.test(verb)) return add("check", picked(verb === "setChecked" ? 1 : 0));
		if (verb === "dispatchEvent" || verb === "trigger") {
			const names = args.flatMap(([from, to]) => script.tokens.slice(from, to).filter(({ kind }) => kind === "text").slice(0, 1));
			const isHarmless = names.length > 0 && names.every(({ value }) => HARMLESS_EVENTS.test(value));
			if (isHarmless) return;
			return names.some(({ value }) => value === "submit") ? add("submit", [UNSEEN]) : names.every(({ value }) => value === "click") && names.length > 0 ? add("press", picked(1)) : add("hidden", [UNSEEN]);
		}
		if (/^(?:type|pressSequentially|insertText)$/.test(verb)) {
			const texts = args.map((each) => script.valuesOf(each)).filter((_each, place) => !isOptions(args[place]));
			const last = texts.at(-1);
			if (last === undefined) return;
			// A value from elsewhere may end in a new line only when the code shows one, or doesn't show the value at all.
			if (last.values.some((text) => /[\r\n]/.test(text)) || (last.isOpen && (hasKeyCodes || !this.#isKnownText(args.at(-1)!)))) add("key", targetsOf(script, receiver, listed), "Enter");
			return;
		}
		if (verb === "press" || verb === "down") {
			const isMouse = verb === "down" && args.length === 0;
			const keyAt = args.length > 1 && !isOptions(args[1]) ? args[1]! : args[0];
			if (isMouse || keyAt === undefined || isOptions(keyAt)) return add("press", [UNSEEN]);
			const { values, isOpen } = script.valuesOf(keyAt);
			const pressing = isOpen ? "Enter" : values.find((key) => /(?:^|\+)(?:\w*Enter|Return|Space| )$|[\r\n]/.test(key));
			return add(pressing === undefined ? "other key" : "key", keyAt === args[0] ? targetsOf(script, receiver, listed) : picked(1), pressing ?? values[0] ?? "");
		}
		if (verb.startsWith("drag")) return add("press", [UNSEEN]);
		add("press", picked(0));
	}

	/** Whether a typed value that can't be told is at least set in this code, or is one of Aside's secrets. */
	#isKnownText(range: Range): boolean {
		const name = this.script.nameAt(this.script.bare(range)[0]);
		return name === "secret" || name === "pwd" || (name !== undefined && this.script.isSet(name) && !this.script.sourcesOf(name).isOpen);
	}

	/** `cdp.send("Input.dispatchMouseEvent", …)`: presses and code by another door. */
	#devTools(at: number, args: readonly Range[]): void {
		const [first] = args;
		if (first === undefined) return;
		const { values, isOpen } = this.script.valuesOf(first);
		if (values.some((name) => /^(?:Input\.|Runtime\.(?:evaluate|callFunctionOn|runScript|compileScript)|Debugger\.|Page\.(?:addScript|setDocumentContent))/.test(name)) || (isOpen && this.#hasDevTools())) this.acts.push(this.#hidden(at));
	}

	#mayBeScript(tag: Range): boolean {
		const { values, isOpen } = this.script.valuesOf(tag);
		return isOpen || values.some((name) => /^script$/i.test(name));
	}

	#moved: string[] | undefined;
	#devToolsKnown: boolean | undefined;
	#hasDevTools = (): boolean =>
		(this.#devToolsKnown ??= this.script.tokens.some(({ value }) => /^(?:newCDPSession|newBrowserCDPSession)$/.test(value)));

	/** `const f = button[name]`: a method nobody can name. */
	#isPicked(range: Range): boolean {
		const index = this.script.chain(range)?.steps.findLast(({ name }) => !/^(?:bind|call)$/.test(name ?? ""))?.index;
		return index !== undefined && this.script.valuesOf(index).isOpen;
	}

	/** `page.evaluate("…")`: read like the call itself; hidden when the text isn't written out. */
	#runsText(at: number, code: Range | undefined, depth: number): void {
		if (code === undefined || this.script.isFunction(code) || this.script.is(code[0], "{")) return;
		const { values, isOpen } = this.script.valuesOf(code);
		if (isOpen || depth >= 3) this.acts.push(this.#hidden(at));
		else for (const each of values) this.#runText(at, each, depth);
	}

	/** Takes in what a text does that runs as code. */
	#runText(at: number, code: string, depth: number): void {
		const { acts, requests } = new Reading(code, {}, depth + 1);
		this.acts.push(...acts.map((act) => ({ ...act, at, root: undefined })));
		this.requests.push(...requests.map((each) => ({ ...each, at })));
	}

	#request(at: number, name: string, isMember: boolean, args: readonly Range[]): void {
		const { script } = this;
		const add = (address?: Range) => {
			const { values, isOpen } = address === undefined ? { values: [], isOpen: true } : script.valuesOf(address);
			for (const each of isOpen || values.length === 0 ? [undefined] : values) this.requests.push({ at, address: each });
		};
		const [first, second] = args;
		const isNew = script.is(at - 1, "new");
		const isCall = script.is(at + 1, "(");
		if (isCall && (name === "fetch" || (name === "Request" && isNew))) {
			if (second !== undefined && !onlyReads(script, second)) add(first);
			else if (args.some(([from]) => script.is(from, "..."))) add();
		} else if (name === "sendBeacon" && isCall) add(first);
		else if (isMember && isCall && /^(?:post|put|patch)$/.test(name) && first) add(first);
		else if (name === "open" && isMember && this.#hasXhr()) {
			const { values, isOpen } = first === undefined ? { values: [], isOpen: true } : script.valuesOf(first);
			if (!isCall || isOpen || !values.every(isReading)) add(second);
		}
		// A library that may write: only its calls that surely read are let be.
		else if (/^(?:axios|jQuery)$/.test(name) || (name === "$" && script.is(at + 1, ".") && script.is(at + 2, "ajax"))) {
			if (!(script.is(at + 1, ".") && script.is(at + 3, "(") && /^(?:get|head|post|put|patch|isAxiosError)$/.test(script.nameAt(at + 2) ?? "")) && !(isMember && !script.is(at - 2, "window", "globalThis", "self"))) add();
		}
		// A socket's messages can be anything, an answer to a card too.
		else if (name === "WebSocket" && !/^(?:extends|typeof)$/.test(script.nameAt(at - 1) ?? "") && at >= this.#own) add();
		// Handed on, or kept under another name: `const f = fetch`, `fetch.call(…)`.
		else if (REQUESTS.test(name) && !(name === "XMLHttpRequest" && isNew) && !script.is(at - 1, "typeof", "instanceof") && !(script.is(at + 1, ":") && script.is(at - 1, "{", ",") && !script.is(script.mate(this.#opening(at)) + 1, "="))) add();
	}

	/** The bracket that what stands at `at` is in. */
	#opening(at: number): number {
		let open = at - 1;
		while (open > 0 && !this.script.is(open, "{", "(", "[")) open = this.script.is(open, "}", ")", "]") ? this.script.mate(open) - 1 : open - 1;
		return open;
	}

	#xhrKnown: boolean | undefined;
	#hasXhr = (): boolean => (this.#xhrKnown ??= this.script.tokens.some(({ value }) => value === "XMLHttpRequest"));

	/** Whether what happens at `at` may act on the page an earlier call left open. */
	usesOpen = (at: number): boolean => !this.moves.some((move) => isHere(move.root) && this.script.surelyRan(move.at, at));

	/** The pages that what happens at `at` may act on; `""` for one that can't be told. */
	pagesAt(at: number, root: string | undefined): string[] {
		const { open = [], tabs } = this.#page;
		const found = [...(this.#moved ??= [...new Set(this.moves.flatMap(({ addresses }) => addresses))])];
		const before = open.length === 0 ? [""] : open;
		if (root === ANY) found.push(...before, ...[...(tabs?.values() ?? [])].flat());
		else if (isHere(root) || BUILT_IN.has(root)) found.push(...(this.usesOpen(at) ? before : []));
		// A variable: the code says which page it holds, an earlier call did, or nobody knows.
		else if (!this.moves.some((move) => (move.root === root || move.into === root) && this.script.surelyRan(move.at, at))) {
			if (tabs?.has(root) && !this.script.isMade(root)) found.push(...tabs.get(root)!);
			else if (tabs !== undefined && !this.script.isSet(root)) found.push("");
			else if (this.usesOpen(at)) found.push(...before);
		}
		// An empty tab has nothing to press: what is pressed is on the page that came after it.
		const pages = found.filter((address) => !/^about:/.test(address));
		return [...new Set(pages.length > 0 ? pages : found)];
	}
}

/** Whether a request's method only reads. Any other word counts as writing, however it is written. */
const isReading = (method: string): boolean => /^(?:GET|HEAD|OPTIONS)$/i.test(method.trim());

/** Whether a request with the options at `range` surely only reads. */
function onlyReads(script: Script, range: Range): boolean {
	const [from] = script.bare(range);
	if (!script.is(from, "{")) return false;
	return script.parts(from).every(([at, end]) => {
		// `...rest`, `[key]: …`
		if (script.is(at, "...", "[")) return false;
		if (script.tokens[at]!.value !== "method") return true;
		const { values, isOpen } = script.valuesOf(script.is(at + 1, ":") ? [at + 2, end] : [at, end]);
		return !isOpen && values.length > 0 && values.every(isReading);
	});
}

/** `text` as an address, from the pages open now when it is only a path; `""` when that can't be told. */
function addressOf(text: string, open: readonly string[]): string {
	const plain = text.trim();
	if (/^[a-z][\w+.-]*:/i.test(plain) && !/^[\w.-]+:\d+(?:\/|$)/.test(plain)) return plain;
	if (/^(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]|$)|^localhost\b|^[\w.-]+:\d+(?:\/|$)/i.test(plain)) return `https://${plain}`;
	const [from] = open;
	return open.length === 1 && from !== "" && partsOf(from!) ? new URL(plain, from).href : "";
}

const KNOWN_MAX = 100_000;
/** The variables of earlier calls that `code` uses, set as they were set there. */
export function knownBefore(code: string, known: ReadonlyMap<string, string> | undefined): string {
	if (known === undefined || known.size === 0) return "";
	const found = new Map<string, string>();
	let size = 0;
	const look = (text: string) => {
		const script = new Script(text);
		script.tokens.forEach(({ kind, value }, at) => {
			const source = kind === "name" && !found.has(value) && !script.isSet(value) && (!script.isProperty(at) || script.is(at - 2, "globalThis", "window")) ? known.get(value) : undefined;
			if (source === undefined || size + source.length > KNOWN_MAX) return;
			size += source.length;
			found.set(value, source);
			look(source);
		});
	};
	look(code);
	return [...found].map(([name, source]) => `${name} = ${source}\n;`).join("");
}

/** The variables `code` leaves behind for later calls, each with the code it is set to. */
export function variablesIn(code: string): Map<string, string> {
	const script = new Script(code);
	const found = new Map<string, string>();
	const textOf = ([from, to]: Range) => code.slice(script.tokens[from]?.at ?? code.length, script.tokens[to]?.at ?? code.length).trim();
	for (let at = 0; at < script.tokens.length; at++) {
		const isGlobal = script.is(at - 1, ".") && script.is(at - 2, "globalThis", "window");
		const name = script.nameAt(at);
		if (name !== undefined && script.is(at + 1, "=") && (isGlobal || !script.is(at - 1, ".", "?."))) {
			const ranges = script.sourcesOf(name).whole.map(textOf).filter((text) => text !== "");
			// All it is set to, for what comes later: `a || b` stands for either.
			if (ranges.length > 0) found.set(name, [...new Set(ranges)].map((text) => `(${text})`).join(" || "));
		} else if (script.is(at, "function") && script.nameAt(at + 1) !== undefined && script.is(at + 2, "(")) {
			const body = script.mate(at + 2) + 1;
			const end = script.mate(body);
			found.set(script.nameAt(at + 1)!, `function ${textOf([at + 2, end + 1])}`);
		}
	}
	return found;
}

let last: { readonly code: string; readonly reading: Reading } | undefined;
/** `code` by itself; the same call is asked about several times in a row. */
const alone = (code: string): Reading => (last?.code === code ? last : (last = { code, reading: new Reading(code, {}) })).reading;

/** The pages `code` opens, in order. */
export const movesIn = (code: string, page: BrowserPage = {}): readonly Move[] => new Reading(code, page).moves;

/** Whether `code` may change what the page's buttons say. */
export const isRenaming = (code: string): boolean => alone(code).isRenaming;

/** Whether `code`, run to its end, may still leave the page open that was open before. */
export const mayStay = (code: string): boolean => alone(code).usesOpen(Number.POSITIVE_INFINITY);

/** The page `code` leaves open when all of it runs, for the next call; `""` when it doesn't say which. */
export function pageAfter(code: string, before: string | undefined, page: BrowserPage = before === undefined ? {} : { open: [before] }): string | undefined {
	const last = movesIn(code, page).at(-1);
	return last === undefined ? before : last.addresses.length === 1 ? last.addresses[0] : "";
}


const MOVES = /\b(?:openTab|closeTab|goto|goBack|goForward|reload|location|history|setContent|click|dblclick|tap|press|submit|requestSubmit|dispatchEvent|check|uncheck|setChecked|down|type|pressSequentially|insertText)\b/;
/** Whether `code` may change which page is open, or what is on it. */
export const movesPage = (code: string): boolean => MOVES.test(code) || alone(code).moves.length > 0;

/** Whether what `code` does depends on the page an earlier call left open, or on what one left in a variable. */
export function usesOpenPage(code: string, page: BrowserPage = {}): boolean {
	const { acts, moves, requests, usesOpen } = new Reading(code, page);
	return moves.length === 0 || [...acts, ...requests].some(({ at }) => usesOpen(at)) || acts.some(({ root }) => root !== undefined && root !== "page" && page.tabs?.has(root)) || knownBefore(code, page.known) !== "";
}

/** Whether what a call showed and did belongs to an application form. */
export function isFormIn(code: string, labels: ReadonlyMap<string, string> | undefined): boolean {
	const { texts, moves } = alone(code);
	// The address of a page is judged by itself, `jobPage`.
	const opened = new Set(moves.flatMap(({ addresses }) => addresses));
	return isApplication(texts.filter((text) => !opened.has(text))) || (labels !== undefined && isApplication([...labels.values()].filter((label) => /^(?:button|textbox|combobox|checkbox|group|iframe|spinbutton|generic|radio)\b/i.test(label))));
}

// What an act means on a page.

/** Whether the name could mean a button called `label`. */
const fits = ({ text, how }: Name, label: string): boolean => {
	if (how === "whole") return text.trim().toLowerCase() === label.toLowerCase();
	if (how === "part") return label.toLowerCase().includes(text.trim().toLowerCase());
	try {
		return new RegExp(text.slice(0, 200), "i").test(label);
	} catch {
		return true;
	}
};

/** Roles that hold or choose a value: pressing one fills in. */
const FIELDS = /^(?:textbox|searchbox|combobox|option|listbox|radio|radiogroup|checkbox|switch|slider|spinbutton|file|label|heading|tab)$/;
/** The whole id of a field, as job boards write them: `first_name`, `candidate-location`, `question_123`. */
const FIELD_ID =
	/^(?:(?:job application|candidate|applicant|input|field) )?(?:(?:(?:first|last|full|given|family|middle|preferred|legal) ?)?name|e ?mail(?: address)?|phone(?: number)?|tel|country(?: code)?|location(?: (?:city|input))?|city|state|province|region|zip(?: code)?|postal code|(?:street )?address|resume|cv|cover letter|linked ?in(?: (?:url|profile))?|twitter|github(?: url)?|website|portfolio|salary|gender|race|ethnicity|hispanic ethnicity|veteran status|disability status|pronouns|school(?: name)?|degree|discipline|(?:start|end) (?:date|month|year)|question(?: \d+)+|keywords?|search)(?: \d+)*$/;

/** An element that surely is a field: its kind says so, or a field's whole id does and nothing speaks of a button. */
const isField = ({ role, id, names, isSeen }: Target): boolean => isSeen && (FIELDS.test(role) || ((role === "input" || role === "") && names.length === 0 && FIELD_ID.test(id)));

/** The buttons a listing names that `name` could mean. */
const buttonsFor = (name: Name, labels: ReadonlyMap<string, string> | undefined) =>
	[...(labels?.values() ?? [])].flatMap((label) => /^button "([\s\S]*)"$/.exec(label)?.[1] ?? []).filter((button) => fits(name, button));

/** Every name a pattern of plain words looks for, `^next$|save and continue`; undefined for any other pattern. */
function spelledOut({ text, how }: Name): string[] | undefined {
	if (how !== "pattern") return [text];
	const all = text.replace(/^\^?\(\??:?([^()]*)\)\$?$/, "$1").split("|").map((each) => each.replace(/^(?:\^|\\b|\\s\*)+|(?:\$|\\b|\\s\*)+$/g, "").replace(/\\s[+*]?|\s\+/g, " "));
	return all.every((each) => /^[\p{L}\d][\p{L}\d '&/-]*$/u.test(each)) ? all : undefined;
}

/** A link of such a name may send as a button does. */
const VAGUE = /^(?:go|ok(?:ay)?|proceed|here|click here|yes|confirm\w*|accept|agree|i agree|done|save|)$/i;

type Form = { readonly labels: ReadonlyMap<string, string> | undefined; readonly isFormOpen: boolean; readonly isLast: boolean };

/** Whether pressing `target` on an application form certainly doesn't send it. */
function onlyFills(target: Target, addresses: readonly string[], form: Form): boolean {
	const { role, names, isSeen } = target;
	const { labels } = form;
	if (!isSeen) return false;
	if (isField(target)) return true;
	if (names.length === 0) return false;
	const kinds = [...(labels?.values() ?? [])].flatMap((label) => {
		const { role: kind, names: [name] } = fromListing(label);
		return name === undefined ? [] : [{ kind, name: name.text }];
	});
	return names.every((name) => {
		const spelled = spelledOut(name);
		if (spelled === undefined || buttonsFor(name, labels).some((button) => !goesOn(button, addresses, form))) return false;
		if (spelled.every((each) => goesOn(each, addresses, form))) return true;
		if (spelled.some((each) => isFinal(each) || SENDS.test(each) || VAGUE.test(each.trim()))) return false;
		if (role === "link") return true;
		// A field by its label, or a choice the listing has: nothing it finds there is anything else.
		const found = kinds.filter((each) => fits(name, each.name));
		if (found.length > 0) return found.every(({ kind }) => FIELDS.test(kind));
		return role === "labelled" && spelled.every((each) => FIELD_ID.test(each.toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim()));
	});
}

/** Whether `act` may send the application on a page at `addresses`. */
function appliesBy(act: Act, addresses: readonly string[], form: Form): boolean {
	if (act.kind === "check" || act.kind === "other key") return false;
	if (act.kind === "key") {
		const isSearch = act.targets.every(({ names, role, id, isSeen }) => isSeen && (role === "searchbox" || [...names.map(({ text }) => text), id].some((each) => /^search\b|\bkeywords?\b/i.test(each)) && !/^button$/.test(role)));
		const isChoice = /^(?:Space| )$/.test(act.key ?? "") ? act.targets.every(isField) : act.targets.every(({ role }) => /^(?:option|radio|checkbox)$/.test(role));
		return !isSearch && !isChoice;
	}
	return act.kind !== "press" || !act.targets.every((target) => onlyFills(target, addresses, form));
}

const namesOf = ({ targets }: Act): Name[] => targets.flatMap(({ names }) => names);
const namesApplication = (act: Act): boolean =>
	act.kind !== "check" && act.kind !== "other key" && act.targets.some(({ role, names }) => !FIELDS.test(role) && names.some(({ text }) => SENDS_APPLICATION.test(text.replace(/\\[bs][+*]?|[\^$]/g, " ").trim())));

const APPROVES = /\b(?:approv\w*|allow\w*|accept\w*|confirm\w*|grant\w*|authori[sz]\w*|yes|answer\w*|declin\w*|den(?:y|ied)|reject\w*)\b/i;
const GATE = /send.?gate|\bgate|hold messages|rule.?2|ruddir.(?:approvals|connectors)|\bturn (?:it )?(?:off|on)\b|\bdisabl\w*|\benabl\w*|\buninstall\b/i;
const PEOPLE_HERE = /\b(?:invit\w*|share|publish|make public|add (?:member|person|people)|send test|pay|buy|purchase|checkout|donate)\b/i;
/** Buttons of this Pi that a part of a name must not reach: `Appr` finds "Approve". */
const DANGEROUS = ["Approve", "Approved", "Allow", "Accept", "Confirm", "Grant", "Authorize", "Yes", "Send answer", "Decline", "OK", "Proceed", "Hold messages and payments until I approve", "Turn off", "Invite", "Share", "Publish", "Send test ping"];
/** The whole names of our own pages' buttons that do nothing outside them. Any other name asks. */
const HARMLESS_HERE = new RegExp(
	`^(?:${[
		"new(?: (?:work item|item|session|chat|tab|workspace|note|board|document|project))?|file|save|low|normal|high",
		"next|back|previous|prev|close(?: (?:tab|pane|menu|panel|dialog))?|cancel|more|less|menu|search|filters?|refresh|reload|undo|redo|reset(?: view)?|copy(?: link)?|preview",
		"(?:show|hide|open|expand|collapse)(?: (?:more|less|all|menu|details|sidebar|panel|files|preview|tab))?|zoom(?: (?:in|out))?|full ?screen|dark(?: mode)?|light(?: mode)?|play|pause|mute|unmute|replay|restart film",
		"files|sites|settings|inbox|needs me|coding|external bots|setup guide|add a view|voice|live voice|terminals|changes|sessions|work|board|world|studio|home|overview|activity|history",
	].join("|")})$`,
);
/** The chat with a bot outside this Pi names it: `Message Grok Bot`. The chat with Owner's own agents says `Message`. */
const BOT_CHAT = /^(?:textbox ")?Message (?!Pi\b)\S/;
/** Where only Owner's own agents read what is typed: the start page and a session. */
const OWN_CHAT = /^https?:\/\/[^/]+(?:\/?(?:[?#]|$)|\/sessions\/|\/(?:at\/)?w\/[^/]+(?:\/[\da-f-]{36})?\/?(?:[?#]|$))/i;
const TO_BOT = "It could write to a bot outside this Pi.";

/** The chat's own button; whom it writes to is judged by the page. */
const isSend = (name: string): boolean => /^(?:send|submit)$/i.test(name.trim());

/** Why an act on our own page has to be asked about; undefined when it may simply happen. */
function dangerHere(act: Act, addresses: readonly string[], { labels }: BrowserPage, texts: readonly string[]): string | undefined {
	if (act.kind === "other key") return undefined;
	const names = namesOf(act);
	const label = [...names.map(({ text }) => text), ...act.targets.map(({ id }) => id)].join("\n");
	if (APPROVES.test(label)) return "It could approve something as Owner.";
	if (GATE.test(label)) return "It could change the send gate.";
	if (PEOPLE_HERE.test(label)) return "It could reach other people.";
	const unseen = "Pi can't see what is pressed, and it could be an approval.";
	if (act.kind === "hidden") return unseen;
	/** Only what is surely a field, a page's own link or tab, or a button of a name known to be harmless. */
	const isClear = ({ role, names: called, isSeen }: Target) => {
		if (!isSeen) return false;
		if (/^(?:textbox|searchbox|combobox|listbox|option|file|heading)$/.test(role)) return true;
		return called.length > 0 && called.every((name) => {
			const spelled = spelledOut(name);
			if (spelled === undefined) return false;
			if (/^(?:link|tab|menuitemradio)$/.test(role)) return spelled.every((each) => !SENDS.test(each) && !VAGUE.test(each.trim()));
			const isHarmless = (each: string) => HARMLESS_HERE.test(each.trim().toLowerCase().replace(/\s+/g, " ")) || isSend(each);
			return spelled.every(isHarmless) && buttonsFor(name, labels).every(isHarmless);
		});
	};
	if (!act.targets.every(isClear)) return unseen;
	const isText = act.targets.every(({ role }) => /^(?:textbox|searchbox|combobox)$/.test(role));
	if (!isText && names.some((name) => name.how !== "whole" && DANGEROUS.some((each) => fits(name, each)))) return "What it looks for fits a button that approves or sends.";
	const isTyped = act.kind === "key" && isText;
	if (!(isTyped || act.kind === "submit" || act.targets.some(({ role }) => role === "submit") || /\b(?:send|submit)\b/i.test(label))) return undefined;
	const hasBot = labels === undefined || [...labels.values(), ...texts].some((name) => BOT_CHAT.test(name));
	const isChat = addresses.every((address) => !isOwn(address) || (THIS_PI.test(hostOf(address)) && OWN_CHAT.test(address)));
	return hasBot || !isChat ? TO_BOT : undefined;
}

/** Whether a request with this address stays with this Pi's own plugins, other than the gate and the outside bots. */
const staysHere = (address: string | undefined, addresses: readonly string[]): boolean =>
	address !== undefined && !/%|\.\.|\\/.test(address) && /^\/x\/(?!ruddir[.-](?:approvals|connectors))[\w.-]+\//.test(address) && addresses.every((page) => THIS_PI.test(hostOf(page)));

const LIST_MAX = 10;

/** What `code` sends; `page` is what earlier calls left open. */
export function readBrowserCode(code: string, page: BrowserPage = {}): ShellSend[] {
	const reading = new Reading(code, page);
	const { labels } = page;
	const found = (action: string, addresses: readonly string[], unsure?: string): ShellSend => ({
		service: "Browser (Aside)",
		action,
		category: "send",
		facts: { to: addresses.filter((address) => address !== "").slice(0, 5), text: code },
		...(unsure ? { unsure } : {}),
	});
	/** `x` is as often a variable of the code's own. */
	const ownX = /\bx\s*=>|[(,]\s*x\s*[,)]|\b(?:const|let|var)\s+x\b/.test(code);
	for (const [, site = "", operation = ""] of code.matchAll(HELPERS))
		if (!(site === "x" && ownX) && !isRead(operation.replace(/^sessions\./, "")) && !/^(?:help|init|open|goto|attach|url|page)\b/i.test(operation))
			return [found(`${site}.${operation}`, reading.pagesAt(-1, undefined), "Pi can't tell what this does on the site.")];

	const isForm = isFormIn(code, undefined);
	/** What earlier calls saw was on the page they left open. */
	const wasForm = page.isForm === true || isFormIn("", labels);
	const heading = [...(labels?.values() ?? [])].map((label) => /^heading "([\s\S]*)"$/.exec(label)?.[1]).find((name) => name !== undefined && !isFinal(name));
	/** The pages whose application may be sent, and why that isn't sure. */
	const applied = new Map<string, string | undefined>();
	const isPi = (address: string) => THIS_PI.test(hostOf(address));
	const apply = (addresses: readonly string[], unsure?: string) => {
		const forms = addresses.filter((address) => jobPage(address) && !isPi(address));
		const elsewhere = addresses.filter((address) => address !== "" && !isPi(address));
		for (const address of forms.length > 0 ? forms : elsewhere.length > 0 ? elsewhere : [""]) if (!applied.has(address)) applied.set(address, unsure);
	};
	// A copy of a form on this machine is judged like one: Owner's yes to the rehearsal, none to filling it in.
	const jobPages = (addresses: readonly string[]) => addresses.filter((address) => !isPi(address) && (jobPage(address) !== undefined || ((isForm || (wasForm && (page.open ?? [""]).includes(address))) && !PEOPLE.test(hostOf(address)))));

	/** What is known of the form at the pages an act is on. */
	const form: Form = { labels, isFormOpen: isForm || wasForm, isLast: page.isLast === true };
	const others: ShellSend[] = [];
	for (const act of reading.acts) {
		const addresses = reading.pagesAt(act.at, act.root);
		const jobs = jobPages(addresses);
		if (namesApplication(act) && !(jobs.length > 0 && !appliesBy(act, jobs, form)) && (act.kind !== "key" || jobs.length > 0)) {
			apply(addresses);
			continue;
		}
		if (jobs.length > 0 && appliesBy(act, jobs, form)) {
			apply(jobs, act.kind === "submit" ? undefined : "Pi can't rule out that this sends the application.");
			continue;
		}
		if (others.length > 0) continue;
		const actionText = [...namesOf(act).map(({ text }) => text), ...act.words].join("\n");
		const label = [...namesOf(act).map(({ text }) => text), ...act.words].map((name) => SENDS.exec(name)?.[0]).find(Boolean);
		const highStakesLabel = HIGH_STAKES_ACTION.exec(actionText)?.[0];
		if (addresses.some((address) => isOwn(address) && !jobs.includes(address))) {
			const why = dangerHere(act, addresses, page, reading.texts);
			if (why) others.push(found("Press something in this Pi as Owner", addresses, why));
		}
		const outside = addresses.filter((address) => !isOwn(address) && (jobs.length === 0 || !jobs.includes(address)));
		if (others.length > 0 || outside.length === 0) continue;
		// Explicitly allow routine AI chat and research interactions unless the action or path is high-stakes.
		const allAIResearch = outside.every((address) => address !== "" && isAIResearch(address) && !isHighStakesPath(address));
		if (allAIResearch) {
			// Exclude typed prompt text (`act.words` on key acts) so prompts mentioning "buy", "order", or "2FA" don't falsely gate.
			const aiActionText = act.kind === "key" ? namesOf(act).map(({ text }) => text).join("\n") : actionText;
			const aiHighStakesLabel = HIGH_STAKES_ACTION.exec(aiActionText)?.[0];
			if (aiHighStakesLabel !== undefined) others.push(found(`Press "${aiHighStakesLabel}"`, addresses));
			continue;
		}
		const isHelper = act.kind === "hidden" && act.root === undefined;
		const onHighStakes = outside.some((address) => PEOPLE.test(hostOf(address)) || isHighStakesPath(address) || isGitHubHighStakes(address));
		if (onHighStakes) {
			if (act.kind === "key" && act.key?.endsWith("+Enter")) others.push(found("Press the send shortcut", addresses));
			else if (label !== undefined) others.push(found(`Press "${label}"`, addresses));
			else if (highStakesLabel !== undefined) others.push(found(`Press "${highStakesLabel}"`, addresses));
			else others.push(found("Press something on a page with people on it", addresses, "Pi can't see what this press does."));
		} else if (outside.includes("")) {
			if (act.kind === "key" && act.key?.endsWith("+Enter")) others.push(found("Press the send shortcut", addresses));
			else if (label !== undefined) others.push(found(`Press "${label}"`, addresses));
			else if (highStakesLabel !== undefined) others.push(found(`Press "${highStakesLabel}"`, addresses));
			else if (!isHelper && (act.kind === "submit" || act.targets.some(({ role, names, id }) => role === "submit" || /\bsubmit\b/.test(id) || (!FIELDS.test(role) && names.some(({ text }) => /\bsubmit\b/i.test(text))))))
				others.push(found("Submit a form", addresses, "Pi can't see who gets this form."));
			else others.push(found("Press something on a page Pi doesn't know", addresses, "Pi can't see what this press does."));
		} else {
			// General non-high-stakes web browsing: allow routine clicks/navigation; gate only high-stakes actions and explicit sends/submits.
			if (highStakesLabel !== undefined) others.push(found(`Press "${highStakesLabel}"`, addresses));
			else if (/\b(?:send (?:e-?mail|message|dm|sms|text)|reply to|comment on)\b/i.test(actionText))
				others.push(found(`Press "${label ?? "send"}"`, addresses));
			else if (!isHelper && (act.kind === "submit" || act.targets.some(({ role, names, id }) => role === "submit" || /\bsubmit\b/.test(id) || (!FIELDS.test(role) && names.some(({ text }) => /\bsubmit\b/i.test(text))))))
				others.push(found("Submit a form", addresses, "Pi can't see who gets this form."));
		}
		const why = others.length === 0 && outside.some((address) => TAILNET.test(hostOf(address))) ? dangerHere(act, addresses, page, reading.texts) : undefined;
		if (why) others.push(found("Press something in what may be another Pi", addresses, why));
	}
	const isSafeAIRequest = (address: string | undefined, addresses: readonly string[]): boolean => {
		if (address === undefined || addresses.length === 0) return false;
		return addresses.every((pageUrl) => {
			if (pageUrl === "" || !isAIResearch(pageUrl) || isHighStakesPath(pageUrl)) return false;
			let resolved: URL;
			try {
				resolved = new URL(address, pageUrl);
			} catch {
				return false;
			}
			if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return false;
			return isAIResearch(resolved.href) && !isHighStakesPath(resolved.href);
		});
	};
	for (const { at, address } of reading.requests) {
		const addresses = reading.pagesAt(at, undefined);
		const jobs = address !== undefined && jobPage(address) === "board" ? [address] : jobPages(addresses);
		const safeAIRequest = isSafeAIRequest(address, addresses);
		if (jobs.length > 0 && !(address !== undefined && /^https?:/.test(address) && isOwn(address))) apply(jobs, "Pi can't see what this request does.");
		else if (others.length === 0 && !staysHere(address, addresses) && !safeAIRequest) others.push(found("Send a request as Owner", addresses, "Pi can't see what this request does."));
	}
	const seen = { title: page.title, heading };
	return [...[...applied].slice(0, LIST_MAX).map(([address, unsure]) => applicationSend(address, reading.moves.length === 0 ? seen : {}, code, unsure)), ...others];
}
