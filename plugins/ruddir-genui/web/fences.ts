// The fenced blocks of the answers on the page, and what stands in each one's place. Pi Roam has no extension point for
// a code block, so this watches the transcripts' DOM: it puts an element of its own before a block it can draw and hides
// the block, which it never changes. It reads only what the page shows (the block's text), never React's private
// fields: the format is told by the text itself (`formatOf`), and whether it is still being written by its growing.

import type { Surface } from "../core/model.ts";
import { formatOf, readUi, surfaceRef } from "../core/read.ts";

const CODE_BLOCK = "[data-code-snippet]";
const ANSWER = "[data-transcript-answer]";
const ROW = "[data-row-key]";
export const PLACE = "data-ruddir-genui";
/** Superdao's Generative UI marks its drawings with this: a block it draws is left to it. */
const FOREIGN = "data-genui-fence";

/** A block whose text stood still this long is finished. */
const SETTLE_MS = 1500;
const RECHECK_MS = 400;

export type FencePlace = { readonly session: string | undefined; readonly conversation: string | undefined };

export type Drawn =
	| { readonly kind: "waiting" }
	/** A UI kept on the server. */
	| { readonly kind: "rendered"; readonly surface: string }
	| { readonly kind: "drawn"; readonly surface: Surface }
	/** The block shows, with why. */
	| { readonly kind: "code"; readonly why: string };

export type ShownFence = {
	readonly id: string;
	readonly element: HTMLElement;
	readonly place: FencePlace;
	/** The block's name in its conversation, the same after a reload. */
	readonly key: string;
	readonly drawn: Drawn;
};

type Mounted = { shown: ShownFence; raw: string; changedAt: number; settled: boolean; failed: string | undefined };

export class Fences {
	readonly #mounted = new Map<HTMLElement, Mounted>();
	readonly #listeners = new Set<() => void>();
	#shown: readonly ShownFence[] = [];
	#timer: ReturnType<typeof setInterval> | undefined;
	#running = false;
	#next = 0;

	readonly subscribe = (listener: () => void): (() => void) => {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	};
	readonly shown = (): readonly ShownFence[] => this.#shown;

	/** Watches `root` until the returned function is called, which leaves the page as if nothing had been here. */
	start(root: HTMLElement): () => void {
		const observer = new MutationObserver((records) => this.#changed(records));
		observer.observe(root, {
			subtree: true,
			childList: true,
			characterData: true,
			attributes: true,
			attributeFilter: ["data-transcript-answer"],
		});
		this.#running = true;
		this.#look(blocksIn(root));
		return () => {
			this.#running = false;
			observer.disconnect();
			clearInterval(this.#timer);
			this.#timer = undefined;
			for (const block of [...this.#mounted.keys()]) this.#release(block);
			this.#tell();
		};
	}

	/** Drawing fence `id` threw: its code shows again. */
	readonly failed = (id: string, error: unknown): void => {
		for (const [block, mounted] of this.#mounted) {
			if (mounted.shown.id !== id) continue;
			mounted.failed = error instanceof Error ? error.message : String(error);
			this.#look([block]);
		}
	};

	#changed(records: readonly MutationRecord[]): void {
		const touched = new Set<HTMLElement>();
		for (const { target, type, addedNodes } of records) {
			const at = target instanceof Element ? target : target.parentElement;
			if (at === null || at.closest(`[${PLACE}]`) !== null) continue;
			const answer = at.closest<HTMLElement>(ANSWER);
			if (answer !== null) {
				for (const block of blocksIn(answer)) touched.add(block);
			} else if (type === "childList") {
				for (const node of addedNodes)
					if (node instanceof HTMLElement) for (const block of blocksIn(node)) touched.add(block);
			}
		}
		for (const block of this.#mounted.keys()) if (!block.isConnected) touched.add(block);
		if (touched.size > 0) this.#look(touched);
	}

	#look(blocks: Iterable<HTMLElement>): void {
		let changed = false;
		for (const block of blocks) changed = this.#lookAt(block) || changed;
		if (changed) this.#tell();
		this.#recheck();
	}

	/** Brings `block` to what it is now; whether what is drawn changed. */
	#lookAt(block: HTMLElement): boolean {
		const mounted = this.#mounted.get(block);
		// Another page hold of this plugin draws it (one version while the next takes over): two would never settle.
		if (mounted === undefined && block.previousElementSibling?.hasAttribute(PLACE)) return false;
		const answer = block.closest<HTMLElement>(ANSWER);
		const raw = block.querySelector("code")?.textContent ?? "";
		if (
			!block.isConnected ||
			answer === null ||
			takenByOther(block) ||
			colored(block) ||
			!(formatOf(raw) !== undefined || begins(raw))
		) {
			if (mounted === undefined) return false;
			this.#release(block);
			return true;
		}
		const now = performance.now();
		const grew = mounted !== undefined && mounted.raw !== raw;
		const changedAt = mounted === undefined || grew ? now : mounted.changedAt;
		const settled = !grew && now - changedAt >= SETTLE_MS;
		const failed = grew ? undefined : mounted?.failed;
		if (mounted !== undefined && !grew && failed === undefined && settled === mounted.settled) {
			this.#put(block, mounted.shown);
			return false;
		}
		const drawn =
			failed === undefined ? judge(raw, settled, mounted?.shown.drawn) : ({ kind: "code", why: failed } as const);
		// Nothing of ours after all: the code stays as it was.
		if (drawn === undefined) {
			if (mounted !== undefined) this.#release(block);
			return mounted !== undefined;
		}
		const key = block.closest<HTMLElement>(ROW)?.dataset.rowKey ?? "";
		const shown: ShownFence = {
			id: mounted?.shown.id ?? `f${this.#next++}`,
			element: mounted?.shown.element ?? document.createElement("div"),
			place: placeOf(block),
			key: mounted?.shown.key ?? `${key}/${blocksIn(answer).indexOf(block)}`,
			drawn,
		};
		this.#mounted.set(block, { shown, raw, changedAt, settled, failed });
		this.#put(block, shown);
		return true;
	}

	#put(block: HTMLElement, { element, drawn }: ShownFence): void {
		if (element.nextElementSibling !== block) {
			element.setAttribute(PLACE, "");
			// The transcript writes its words in letter by letter; a drawing shows whole.
			element.setAttribute("data-reveal", "whole");
			element.setAttribute("data-state", "drawn");
			block.before(element);
		}
		hide(block, drawn.kind !== "code");
	}

	#release(block: HTMLElement): void {
		const mounted = this.#mounted.get(block);
		if (mounted === undefined) return;
		this.#mounted.delete(block);
		mounted.shown.element.remove();
		// The other plugin hid it for its own drawing.
		if (!takenByOther(block)) hide(block, false);
	}

	#tell(): void {
		this.#shown = [...this.#mounted.values()].map(({ shown }) => shown);
		for (const listener of this.#listeners) listener();
	}

	#recheck(): void {
		const open = () => [...this.#mounted].filter(([, { settled }]) => !settled).map(([block]) => block);
		if (!this.#running || open().length === 0) {
			clearInterval(this.#timer);
			this.#timer = undefined;
		} else {
			this.#timer ??= setInterval(() => this.#look(open()), RECHECK_MS);
		}
	}
}

/** What stands in the place of a block holding `raw`; `undefined`: nothing, it is ordinary code. */
export function judge(raw: string, settled: boolean, before: Drawn | undefined): Drawn | undefined {
	const surface = surfaceRef(raw);
	if (surface !== undefined) return { kind: "rendered", surface };
	if (formatOf(raw) !== undefined) {
		const read = readUi(raw);
		if (read.surface !== undefined) return { kind: "drawn", surface: read.surface };
		if (settled) return { kind: "code", why: read.errors[0] ?? "" };
	} else if (settled) return undefined;
	// Half a block may stop reading for a moment: what is drawn stays.
	return before?.kind === "drawn" ? before : { kind: "waiting" };
}

/** Whether `raw` is the first bit of a block of ours, so its code needn't flash up before there is enough to tell. */
export function begins(raw: string): boolean {
	return raw.length < 400 && /^\s*(\[\s*)?\{\s*"(surface|version|createSurface|items|title|panel|gap)"\s*:/.test(raw);
}

function blocksIn(node: HTMLElement): HTMLElement[] {
	const found = [...node.querySelectorAll<HTMLElement>(CODE_BLOCK)];
	if (node.matches(CODE_BLOCK)) found.unshift(node);
	return found.filter((block) => block.closest(`[${PLACE}], [${FOREIGN}]`) === null);
}

/**
 * Whether the page colored `block`: it knows its language, `json` say, so it is code to read and none of ours, whose
 * languages no highlighter knows.
 */
function colored(block: HTMLElement): boolean {
	return block.querySelector("code span[style*=color]") !== null;
}

function takenByOther(block: HTMLElement): boolean {
	let before = block.previousElementSibling;
	if (before?.hasAttribute(PLACE)) before = before.previousElementSibling;
	return before?.hasAttribute(FOREIGN) === true;
}

function hide(block: HTMLElement, hidden: boolean): void {
	if ((block.style.display === "none") !== hidden) block.style.display = hidden ? "none" : "";
}

function placeOf(block: HTMLElement): FencePlace {
	const frame = block.closest<HTMLElement>("[data-coding-session], [data-transcript-session]");
	return {
		session: frame?.dataset.codingSession ?? frame?.dataset.transcriptSession,
		conversation: block.closest<HTMLElement>("[data-subagents-pane]")?.dataset.subagentsPane,
	};
}
