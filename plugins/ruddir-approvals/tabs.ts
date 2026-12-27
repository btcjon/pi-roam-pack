// Which pages Owner's browser may be on, and what earlier calls left in its console: its variables, its tabs. The agents of a
// session share one browser, so each conversation's own page counts, and the one another conversation opened last. What a
// page or a call's output says only ever adds pages, for a page may say what it likes. Gone with the worker, so then every
// page is unknown.

import { createHash, randomUUID } from "node:crypto";
import { type BrowserPage, isFormIn, isRenaming, knownBefore, labelsIn, type Move, mayStay, movesIn, movesPage, pageAfter, showsLast, usesOpenPage, variablesIn } from "./browser.ts";

/** Stands for browser code that isn't in the call: it leaves an unknown page. */
export const UNSEEN_MOVE = "attachTab()";

const OPEN_MAX = 20;
const TABS_MAX = 100;
const VARIABLES_MAX = 300;
const VARIABLE_MAX = 20_000;

const joined = (...lists: readonly (readonly string[])[]): readonly string[] => {
	const all = [...new Set(lists.flat())];
	return all.length > OPEN_MAX ? [...all.slice(-OPEN_MAX), ""] : all;
};

/** Code of which a part may not run. */
const BRANCHES = /\b(?:if|for|while|switch|try|catch|function|return|throw)\b|=>|\?|&&|\|\|/;

/** The title and the address of the page, as Aside writes them: `navigated to: [Title](url)`, `- title: "Title" [url=…]`. */
function pageIn(output: unknown): { readonly title?: string; readonly address?: string } {
	const text = (typeof output === "string" ? output : (JSON.stringify(output) ?? "")).replace(/\\+n/g, "\n").replace(/\\+"/g, '"');
	const [, title, address] = [...text.matchAll(/navigated to: \[([^\]\n]*)\]\((https?:[^)\s]+)\)|- title: "([^"\n]*)"(?: \[url=(https?:[^\]\s]+)\])?/g)].map(([all, a, b, c, d]) => [all, a ?? c, b ?? d]).at(-1) ?? [];
	return { ...(title ? { title } : {}), ...(address ? { address } : {}) };
}

export class Tabs {
	readonly #worker = randomUUID();
	readonly #pages = new Map<string, BrowserPage>();
	/** The calls that run now or ran, so a call that was stopped before it ran changes nothing. */
	readonly #running = new Map<string, string>();
	/** One console for the whole session: what its variables may be, and the pages of those that hold a tab. */
	readonly #known = new Map<string, string>();
	readonly #tabs = new Map<string, readonly string[]>();
	#last: { readonly conversation: string; readonly addresses: readonly string[] } | undefined;
	#moves = 0;

	seenBy(conversation: string): BrowserPage {
		const { open = [""], ...rest } = this.#pages.get(conversation) ?? {};
		const other = this.#last !== undefined && this.#last.conversation !== conversation ? this.#last.addresses : [];
		return { ...rest, open: [...new Set([...open, ...other])], tabs: this.#tabs, known: this.#known };
	}

	/** What `code` depends on that isn't in it, as one text that changes whenever it may have; null when nothing is. */
	placeFor(code: string, conversation: string): string | null {
		const page = this.seenBy(conversation);
		if (!usesOpenPage(code, page)) return null;
		const known = createHash("sha256").update(knownBefore(code, this.#known)).digest("hex");
		return `${this.#worker} ${this.#moves} ${this.#last?.addresses.join(" ") ?? ""} ${known}`;
	}

	/** Code starts to run: until it is done, the browser may be on the page before it or after. */
	start(task: string, conversation: string, code: string): void {
		const before = this.seenBy(conversation);
		const moves = movesIn(code, before);
		for (const [name, source] of variablesIn(code)) this.#remember(name, source);
		for (const { root, into, addresses } of moves)
			for (const name of new Set([root, into]))
				if (name !== undefined && name !== "page") {
					if (!this.#tabs.has(name) && this.#tabs.size >= TABS_MAX) this.#tabs.delete(this.#tabs.keys().next().value!);
					this.#tabs.set(name, joined(this.#tabs.get(name) ?? [], addresses));
				}
		if (movesPage(code)) this.#move(conversation, code, moves, false);
		const isForm = isFormIn(code, undefined);
		const isRenamed = isRenaming(code);
		if (isForm || isRenamed) this.#pages.set(conversation, { ...this.#pages.get(conversation), ...(isForm ? { isForm } : {}), ...(isRenamed ? { isRenamed } : {}) });
		this.#running.set(task, code);
	}

	/** `isDone`: it ran to its end. */
	end(task: string, conversation: string, output: unknown, isDone = true): void {
		const code = this.#running.get(task);
		if (code === undefined) return;
		this.#running.delete(task);
		try {
			this.#note(conversation, code, output, isDone);
		} catch {
			// What can't be read may have left any page open.
			this.#moves++;
			this.#last = { conversation, addresses: [""] };
			this.#pages.set(conversation, { open: [""] });
		}
	}

	#note(conversation: string, code: string, output: unknown, isDone: boolean): void {
		const moves = movesIn(code, this.seenBy(conversation));
		if (movesPage(code)) this.#move(conversation, code, moves, isDone);
		// All of it ran, so a tab is where it was taken last.
		if (isDone && !BRANCHES.test(code)) for (const { root, into, addresses } of moves) for (const name of [root, into]) if (name !== undefined && this.#tabs.has(name)) this.#tabs.set(name, addresses);
		const { title, address } = pageIn(output);
		const labels = labelsIn(output);
		const page = this.#pages.get(conversation) ?? {};
		const open = address === undefined ? page.open : joined(page.open ?? [""], [address]);
		if (address !== undefined && this.#last?.conversation === conversation) this.#last = { conversation, addresses: open! };
		this.#pages.set(conversation, {
			...page,
			...(open ? { open } : {}),
			...(labels ? { labels, isLast: showsLast(output) } : {}),
			...(title ? { title } : {}),
			...(isFormIn(code, labels) ? { isForm: true } : {}),
		});
	}

	/** A variable may still hold what it held: the code that sets it anew need not have run. */
	#remember(name: string, source: string): void {
		const before = this.#known.get(name);
		const all = before === undefined || before === source ? source : `${source} || ${before}`;
		this.#known.delete(name);
		if (all.length <= VARIABLE_MAX) this.#known.set(name, all);
		if (this.#known.size > VARIABLES_MAX) this.#known.delete(this.#known.keys().next().value!);
	}

	#move(conversation: string, code: string, moves: readonly Move[], isDone: boolean): void {
		const { open = [""], isForm, isRenamed, title } = this.#pages.get(conversation) ?? {};
		const all = moves.flatMap(({ addresses }) => addresses);
		// All it opens, unless all of it surely ran: then the last.
		const opened = isDone && !BRANCHES.test(code) ? [pageAfter(code, undefined, this.seenBy(conversation)) ?? ""] : all;
		const next = moves.length === 0 ? open : isDone && !mayStay(code) ? joined(opened) : joined(open, opened);
		this.#moves++;
		this.#last = { conversation, addresses: next };
		// Another step of the same form stays one; another page may be anything.
		const isSame = moves.length === 0;
		const isStill = next.some((address) => open.includes(address));
		this.#pages.set(conversation, { open: next, ...(isForm && isStill ? { isForm } : {}), ...(isRenamed && isStill ? { isRenamed } : {}), ...(title && isSame ? { title } : {}) });
	}
}
