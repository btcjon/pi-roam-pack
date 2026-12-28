import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keepTranscriptScroll } from "./keep-scroll.ts";

/**
 * Minimal browser-faithful DOM harness modelling Chromium/WebKit scroll-reset semantics:
 * - Reparenting a subtree (`prepend` / `append`) synchronously resets `scrollTop` to `0` on descendant scrollers.
 * - Toggling `display: none` (`hidden`, `data-pane-kept`, or `data-zoomed` cell hide) collapses `clientHeight` to `0`
 *   and resets `scrollTop` to `0`.
 * - Delivers `MutationObserver` records in a microtask and supports `ResizeObserver` + `requestAnimationFrame`.
 */
function createFakeBrowser() {
	type Listener = (event: { target: FakeElement }) => void;

	const mutationObservers = new Set<FakeMutationObserver>();
	const resizeObservers = new Set<FakeResizeObserver>();
	const rafQueue = new Map<number, () => void>();
	let nextRaf = 1;

	function notifyMutation(record: {
		type: "childList" | "attributes";
		target: FakeElement;
		addedNodes?: FakeElement[];
		removedNodes?: FakeElement[];
		attributeName?: string;
	}) {
		for (const obs of mutationObservers) obs._enqueue(record);
	}

	class FakeElement {
		parentElement: FakeElement | null = null;
		children: FakeElement[] = [];
		dataset: Record<string, string | undefined> = {};
		attrs = new Map<string, string>();
		private _scrollTop = 0;
		private _scrollHeight = 0;
		private _clientHeight = 0;
		/** Layout top offset inside scroller content (in px); used to compute `getBoundingClientRect()`. */
		contentTop = 0;
		rowHeight = 0;
		hiddenByDisplayNone = false;
		readonly ownerDocument: FakeDocument;

		constructor(doc: FakeDocument) {
			this.ownerDocument = doc;
		}

		get firstElementChild(): FakeElement | null {
			return this.children[0] ?? null;
		}

		get isConnected(): boolean {
			let cur: FakeElement | null = this;
			while (cur !== null) {
				if (cur === this.ownerDocument.body) return true;
				cur = cur.parentElement;
			}
			return false;
		}

		isEffectivelyHidden(): boolean {
			let cur: FakeElement | null = this;
			while (cur !== null) {
				if (cur.hiddenByDisplayNone || cur.attrs.has("hidden") || cur.attrs.has("data-pane-kept")) return true;
				cur = cur.parentElement;
			}
			return false;
		}

		get clientHeight(): number {
			return this.isEffectivelyHidden() ? 0 : this._clientHeight;
		}

		set clientHeight(v: number) {
			this._clientHeight = v;
		}

		get scrollHeight(): number {
			return this.isEffectivelyHidden() ? 0 : this._scrollHeight;
		}

		set scrollHeight(v: number) {
			this._scrollHeight = v;
		}

		get scrollTop(): number {
			return this._scrollTop;
		}

		set scrollTop(v: number) {
			const reversed = this.dataset.reversed !== undefined;
			const min = reversed ? Math.min(0, this.clientHeight - this.scrollHeight) : 0;
			const max = reversed ? 0 : Math.max(0, this.scrollHeight - this.clientHeight);
			this._scrollTop = Math.max(min, Math.min(max, v));
		}

		/** Simulates browser resetting scrollTop to 0 without firing a user gesture. */
		_browserResetScroll(): void {
			this._scrollTop = 0;
		}

		setAttribute(name: string, value: string): void {
			this.attrs.set(name, value);
			if (name.startsWith("data-")) {
				const camel = name
					.slice(5)
					.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
				this.dataset[camel] = value;
			}
			if (name === "hidden" || name === "data-pane-kept") {
				this._resetDescendantScrollers();
			}
			notifyMutation({ type: "attributes", target: this, attributeName: name });
		}

		removeAttribute(name: string): void {
			this.attrs.delete(name);
			if (name.startsWith("data-")) {
				const camel = name
					.slice(5)
					.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
				delete this.dataset[camel];
			}
			notifyMutation({ type: "attributes", target: this, attributeName: name });
		}

		private _resetDescendantScrollers(): void {
			for (const scroller of [this, ...this.querySelectorAll("[data-transcript-scroller]")]) {
				if (scroller.matches("[data-transcript-scroller]")) scroller._browserResetScroll();
			}
		}

		append(child: FakeElement): void {
			const wasConnected = child.isConnected;
			if (child.parentElement !== null) {
				const oldParent = child.parentElement;
				oldParent.children = oldParent.children.filter((c) => c !== child);
				notifyMutation({ type: "childList", target: oldParent, removedNodes: [child] });
			}
			child.parentElement = this;
			this.children.push(child);
			// Browser resets scrollTop to 0 whenever a connected subtree is moved to a new parent.
			if (wasConnected) child._resetDescendantScrollers();
			notifyMutation({ type: "childList", target: this, addedNodes: [child] });
		}

		prepend(child: FakeElement): void {
			const wasConnected = child.isConnected;
			if (child.parentElement !== null) {
				const oldParent = child.parentElement;
				oldParent.children = oldParent.children.filter((c) => c !== child);
				notifyMutation({ type: "childList", target: oldParent, removedNodes: [child] });
			}
			child.parentElement = this;
			this.children.unshift(child);
			if (wasConnected) child._resetDescendantScrollers();
			notifyMutation({ type: "childList", target: this, addedNodes: [child] });
		}

		remove(): void {
			if (this.parentElement === null) return;
			const oldParent = this.parentElement;
			oldParent.children = oldParent.children.filter((c) => c !== this);
			this.parentElement = null;
			notifyMutation({ type: "childList", target: oldParent, removedNodes: [this] });
		}

		contains(other: FakeElement | null): boolean {
			let cur = other;
			while (cur !== null) {
				if (cur === this) return true;
				cur = cur.parentElement;
			}
			return false;
		}

		matches(selector: string): boolean {
			if (selector === "[data-transcript-scroller]") return this.attrs.has("data-transcript-scroller");
			if (selector === "[data-scroll-anchor]") return this.attrs.has("data-scroll-anchor");
			if (selector === "[data-reveal-entry]") return this.attrs.has("data-reveal-entry");
			if (selector === "[data-qol-jump-highlight]") return this.attrs.has("data-qol-jump-highlight");
			const m = /^\[data-scroll-anchor="(.+)"\]$/.exec(selector);
			if (m) return this.dataset.scrollAnchor === m[1]!.replace(/\\(["\\])/g, "$1");
			return false;
		}

		closest(selector: string): FakeElement | null {
			let cur: FakeElement | null = this;
			while (cur !== null) {
				if (cur.matches(selector)) return cur;
				cur = cur.parentElement;
			}
			return null;
		}

		querySelector(selector: string): FakeElement | null {
			return this.querySelectorAll(selector)[0] ?? null;
		}

		querySelectorAll(selector: string): FakeElement[] {
			const out: FakeElement[] = [];
			const walk = (el: FakeElement) => {
				for (const child of el.children) {
					if (child.matches(selector)) out.push(child);
					walk(child);
				}
			};
			walk(this);
			return out;
		}

		getBoundingClientRect(): { top: number; bottom: number; height: number } {
			if (this.isEffectivelyHidden()) return { top: 0, bottom: 0, height: 0 };
			if (this.matches("[data-transcript-scroller]")) {
				return { top: 50, bottom: 50 + this.clientHeight, height: this.clientHeight };
			}
			const scroller = this.closest("[data-transcript-scroller]");
			if (scroller !== null) {
				const top = 50 + this.contentTop - scroller.scrollTop;
				return { top, bottom: top + this.rowHeight, height: this.rowHeight };
			}
			return { top: 0, bottom: this.rowHeight, height: this.rowHeight };
		}
	}

	class FakeMutationObserver {
		private readonly cb: (records: unknown[]) => void;
		private root: FakeElement | null = null;
		private options: MutationObserverInit = {};
		private queue: unknown[] = [];
		private scheduled = false;

		constructor(cb: (records: unknown[]) => void) {
			this.cb = cb;
		}

		observe(target: FakeElement, options: MutationObserverInit): void {
			this.root = target;
			this.options = options;
			mutationObservers.add(this);
		}

		disconnect(): void {
			this.root = null;
			this.queue = [];
			mutationObservers.delete(this);
		}

		_enqueue(record: {
			type: "childList" | "attributes";
			target: FakeElement;
			addedNodes?: FakeElement[];
			removedNodes?: FakeElement[];
			attributeName?: string;
		}): void {
			if (this.root === null || !this.root.contains(record.target)) return;
			if (record.type === "childList" && !this.options.childList) return;
			if (record.type === "attributes") {
				if (!this.options.attributes) return;
				if (this.options.attributeFilter && !this.options.attributeFilter.includes(record.attributeName!)) return;
			}
			this.queue.push({
				type: record.type,
				target: record.target,
				addedNodes: record.addedNodes ?? [],
				removedNodes: record.removedNodes ?? [],
				attributeName: record.attributeName ?? null,
			});
			if (!this.scheduled) {
				this.scheduled = true;
				queueMicrotask(() => {
					this.scheduled = false;
					if (this.queue.length === 0 || this.root === null) return;
					const batch = this.queue.splice(0);
					this.cb(batch);
				});
			}
		}
	}

	class FakeResizeObserver {
		private readonly cb: (entries: { target: FakeElement }[]) => void;
		readonly observed = new Set<FakeElement>();

		constructor(cb: (entries: { target: FakeElement }[]) => void) {
			this.cb = cb;
			resizeObservers.add(this);
		}

		observe(el: FakeElement): void {
			this.observed.add(el);
		}

		unobserve(el: FakeElement): void {
			this.observed.delete(el);
		}

		disconnect(): void {
			this.observed.clear();
			resizeObservers.delete(this);
		}

		_fire(el: FakeElement): void {
			if (this.observed.has(el)) this.cb([{ target: el }]);
		}
	}

	class FakeDocument {
		readonly body: FakeElement;
		readonly listeners = new Map<string, Set<Listener>>();
		defaultView: unknown;

		constructor() {
			this.body = new FakeElement(this);
		}

		createElement(): FakeElement {
			return new FakeElement(this);
		}

		querySelectorAll(selector: string): FakeElement[] {
			return this.body.querySelectorAll(selector);
		}

		addEventListener(type: string, fn: Listener): void {
			let set = this.listeners.get(type);
			if (set === undefined) {
				set = new Set();
				this.listeners.set(type, set);
			}
			set.add(fn);
		}

		removeEventListener(type: string, fn: Listener): void {
			this.listeners.get(type)?.delete(fn);
		}

		dispatch(type: string, target: FakeElement, extra?: Record<string, unknown>): void {
			for (const fn of this.listeners.get(type) ?? []) fn({ target, type, ...extra } as unknown as { target: FakeElement });
		}
	}

	const doc = new FakeDocument();
	doc.defaultView = {
		Element: FakeElement,
		HTMLElement: FakeElement,
		MutationObserver: FakeMutationObserver,
		ResizeObserver: FakeResizeObserver,
		requestAnimationFrame: (cb: () => void) => {
			const id = nextRaf++;
			rafQueue.set(id, cb);
			return id;
		},
		cancelAnimationFrame: (id: number) => {
			rafQueue.delete(id);
		},
	};

	const flushMicrotasks = () => new Promise<void>((resolve) => queueMicrotask(resolve));
	const flushRaf = () => {
		for (const [id, cb] of [...rafQueue]) {
			rafQueue.delete(id);
			cb();
		}
	};
	const fireResize = (el: FakeElement) => {
		for (const obs of resizeObservers) obs._fire(el);
	};

	/** Builds a transcript scroller with `count` rows of `rowHeight` px inside a pane element. */
	function buildTranscript(count = 40, rowHeight = 100, viewportHeight = 600) {
		const root = doc.createElement();
		const cell = doc.createElement();
		const oldBody = doc.createElement();
		const paneElement = doc.createElement();
		const scroller = doc.createElement();
		scroller.setAttribute("data-transcript-scroller", "");
		scroller.clientHeight = viewportHeight;
		scroller.scrollHeight = count * rowHeight;

		const content = doc.createElement();
		const rows: FakeElement[] = [];
		for (let i = 0; i < count; i++) {
			const row = doc.createElement();
			row.setAttribute("data-row-key", i === 0 ? "edge" : `m:${i}`);
			row.setAttribute("data-scroll-anchor", i === 0 ? "edge" : `m:${i}`);
			row.contentTop = i * rowHeight;
			row.rowHeight = rowHeight;
			content.append(row);
			rows.push(row);
		}
		scroller.append(content);
		paneElement.append(scroller);
		oldBody.append(paneElement);
		cell.append(oldBody);
		root.append(cell);
		doc.body.append(root);
		return { root, cell, oldBody, paneElement, scroller, content, rows };
	}

	return { doc, flushMicrotasks, flushRaf, fireResize, buildTranscript };
}

describe("keepTranscriptScroll", () => {
	it("proves the bug: without the guard, PaneSplits reparenting resets scrollTop to 0", () => {
		const { doc, buildTranscript } = createFakeBrowser();
		const { root, paneElement, scroller } = buildTranscript(40, 100, 600);
		scroller.scrollTop = 2150;
		doc.dispatch("scroll", scroller);

		// Simulate PaneSplits moving paneElement into a new split group's body (`own.prepend(element)`).
		const newBody = doc.createElement();
		root.append(newBody);
		newBody.prepend(paneElement);

		// Without keepTranscriptScroll, the browser leaves scrollTop at 0 (top of session).
		assert.equal(scroller.scrollTop, 0);
	});

	it("restores the exact reading row across PaneSplits reparenting, even when pane narrows and rows reflow", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { root, paneElement, scroller, rows } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		// User scrolls to row 21 (top at 2100) with 50px scrolled into it -> offset -50 from viewport top.
		scroller.scrollTop = 2150;
		doc.dispatch("scroll", scroller);
		assert.equal(rows[21]!.getBoundingClientRect().top - scroller.getBoundingClientRect().top, -50);

		// Opening a side pane narrows chat: rows wrap taller (100px -> 140px) AND PaneSplits reparents paneElement.
		for (let i = 0; i < rows.length; i++) {
			rows[i]!.contentTop = i * 140;
			rows[i]!.rowHeight = 140;
		}
		scroller.scrollHeight = rows.length * 140;

		const newBody = doc.createElement();
		root.append(newBody);
		newBody.prepend(paneElement);
		assert.equal(scroller.scrollTop, 0, "browser resets scrollTop synchronously on reparent");

		await flushMicrotasks();
		// Row 21 (now at contentTop = 2940) is kept at the exact -50px offset -> scrollTop = 2990!
		assert.equal(scroller.scrollTop, 2990);
		assert.equal(rows[21]!.getBoundingClientRect().top - scroller.getBoundingClientRect().top, -50);

		flushRaf();
		stop();
	});

	it("restores bottom pin (`atEnd`) across PaneSplits reparenting, including when content reflows taller", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { root, paneElement, scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		// User is at the bottom of the session.
		scroller.scrollTop = 3400; // 4000 - 600
		doc.dispatch("scroll", scroller);

		// Side pane opens -> narrower pane grows scrollHeight to 5000 AND reparents paneElement.
		scroller.scrollHeight = 5000;
		const newBody = doc.createElement();
		root.append(newBody);
		newBody.prepend(paneElement);
		assert.equal(scroller.scrollTop, 0);

		await flushMicrotasks();
		// Restored to new end (5000 - 600 = 4400) before paint / before PlainList.onScroll sees 0.
		assert.equal(scroller.scrollTop, 4400);

		flushRaf();
		stop();
	});

	it("restores reading position across desktop pane zoom/unzoom (`data-zoomed` + `display: none`)", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { root, cell, scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 1820;
		doc.dispatch("scroll", scroller);

		// Zooming another pane hides the transcript's cell (`display: none`) and sets `data-zoomed` on root.
		cell.hiddenByDisplayNone = true;
		scroller._browserResetScroll();
		root.setAttribute("data-zoomed", "");
		await flushMicrotasks();
		assert.equal(scroller.clientHeight, 0);

		// Unzooming removes `display: none` and `data-zoomed`.
		cell.hiddenByDisplayNone = false;
		root.removeAttribute("data-zoomed");
		await flushMicrotasks();
		assert.equal(scroller.scrollTop, 1820);

		flushRaf();
		stop();
	});

	it("restores reading position across desktop same-group tab switch (`data-pane-kept`)", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { paneElement, scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 1540;
		doc.dispatch("scroll", scroller);

		paneElement.setAttribute("data-pane-kept", "transcript");
		await flushMicrotasks();
		assert.equal(scroller.scrollTop, 0);

		paneElement.removeAttribute("data-pane-kept");
		await flushMicrotasks();
		assert.equal(scroller.scrollTop, 1540);

		flushRaf();
		stop();
	});

	it("restores reading position across mobile SessionStrip tab switch (`hidden`)", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { cell, scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 2310;
		doc.dispatch("scroll", scroller);

		// Mobile tab switch sets `hidden` on `.stripChat` -> `display: none` resets scrollTop to 0.
		cell.setAttribute("hidden", "");
		await flushMicrotasks();
		assert.equal(scroller.scrollTop, 0);

		// Switching back to Chat removes `hidden`.
		cell.removeAttribute("hidden");
		await flushMicrotasks();
		assert.equal(scroller.scrollTop, 2310);

		flushRaf();
		stop();
	});

	it("also restores via ResizeObserver fallback when hidden without attribute mutations", async () => {
		const { doc, fireResize, flushRaf, buildTranscript } = createFakeBrowser();
		const { cell, scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 1230;
		doc.dispatch("scroll", scroller);

		cell.hiddenByDisplayNone = true;
		scroller._browserResetScroll();
		fireResize(scroller);

		cell.hiddenByDisplayNone = false;
		fireResize(scroller);
		assert.equal(scroller.scrollTop, 1230);

		flushRaf();
		stop();
	});

	it("never interferes with genuine user scrolling to the top (scrollTop = 0)", async () => {
		const { doc, flushMicrotasks, buildTranscript } = createFakeBrowser();
		const { scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 2000;
		doc.dispatch("scroll", scroller);

		// User deliberately scrolls to the very top.
		doc.dispatch("wheel", scroller);
		scroller.scrollTop = 0;
		doc.dispatch("scroll", scroller);
		await flushMicrotasks();

		assert.equal(scroller.scrollTop, 0);
		stop();
	});

	it("restores across delayed scrollTop = 0 resets 2 frames after PaneSplits reparenting", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { root, paneElement, scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 3400; // atEnd
		doc.dispatch("scroll", scroller);

		const newBody = doc.createElement();
		root.append(newBody);
		newBody.prepend(paneElement);
		await flushMicrotasks();
		assert.equal(scroller.scrollTop, 3400, "restored right after reparent");

		// Frame 1 completes (old code clears realignFrame here).
		flushRaf();

		// Frame 2: narrower split / openui reflow grows scrollHeight AND browser resets scrollTop to 0.
		scroller.scrollHeight = 4600;
		scroller._browserResetScroll();
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 4000, "must still restore to new end on frame 2");

		flushRaf();
		flushRaf();
		stop();
	});

	it("restores an unexpected scrollTop = 0 reset with no user input and no attribute mutation", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 2150;
		doc.dispatch("scroll", scroller);

		// Browser resets scrollTop to 0 without any mutation or user input.
		scroller._browserResetScroll();
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 2150, "must not overwrite snapshot with 0 or leave chat at top");

		flushRaf();
		await flushMicrotasks();
		stop();
	});

	it("keeps a freshly mounted scroller at scrollTop = 0 pinned as atEnd across reparenting", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { root, paneElement, scroller } = buildTranscript(40, 100, 600);
		// Mounted with scrollTop = 0 while scrollHeight > clientHeight (before PlainList's pin).
		scroller.scrollTop = 0;
		const stop = keepTranscriptScroll(doc as unknown as Document);

		const newBody = doc.createElement();
		root.append(newBody);
		newBody.prepend(paneElement);
		await flushMicrotasks();
		assert.equal(scroller.scrollTop, 3400, "new scroller should remain atEnd instead of locked at 0");

		flushRaf();
		stop();
	});

	it("yields to pi.chrome history restore when `data-restoring` is set", async () => {
		const { doc, flushMicrotasks, buildTranscript } = createFakeBrowser();
		const { root, paneElement, scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 2100;
		doc.dispatch("scroll", scroller);

		scroller.setAttribute("data-restoring", "");
		const newBody = doc.createElement();
		root.append(newBody);
		newBody.prepend(paneElement);
		await flushMicrotasks();

		// Guard must not fight chrome's restore.
		assert.equal(scroller.scrollTop, 0);
		stop();
	});

	it("supports Safari <27 column-reverse (`data-reversed`) scrollers", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { root, paneElement, scroller } = buildTranscript(40, 100, 600);
		scroller.setAttribute("data-reversed", "");
		const stop = keepTranscriptScroll(doc as unknown as Document);

		// Scrolled up in reversed coordinates (negative scrollTop).
		scroller.scrollTop = -1400;
		doc.dispatch("scroll", scroller);

		const newBody = doc.createElement();
		root.append(newBody);
		newBody.prepend(paneElement);
		assert.equal(scroller.scrollTop, 0);

		await flushMicrotasks();
		assert.equal(scroller.scrollTop, -1400);

		flushRaf();
		stop();
	});

	it("restores an unexpected scrollTop = 0 reset right after clicking inside content (e.g. openui button/image)", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { scroller, rows } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 2150;
		doc.dispatch("scroll", scroller);

		// User clicks an openui button/image/accordion inside a row (not the scrollbar itself).
		doc.dispatch("pointerdown", rows[22]!);
		// Within 1000ms, layout shift / image load / portal resets scrollTop straight to 0.
		scroller._browserResetScroll();
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 2150, "click inside content must not disable top-reset guard");

		flushRaf();
		await flushMicrotasks();
		stop();
	});

	it("restores an unexpected scrollTop = 0 teleport right after a downward or small upward wheel tick", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 2400;
		doc.dispatch("scroll", scroller);

		// Downward wheel tick + unexpected reset to 0.
		doc.dispatch("wheel", scroller, { deltaY: 80 });
		scroller._browserResetScroll();
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 2400, "downward wheel must not permit reset to 0");

		// Small upward wheel notch + teleport from 2400 straight to 0.
		doc.dispatch("wheel", scroller, { deltaY: -40 });
		scroller._browserResetScroll();
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 2400, "small upward wheel must not permit teleport to 0");

		flushRaf();
		await flushMicrotasks();
		stop();
	});

	it("restores an unexpected scrollTop = 0 reset right after non-scroll keys (e.g. Escape/Enter)", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 1900;
		doc.dispatch("scroll", scroller);

		doc.dispatch("keydown", scroller, { key: "Escape" });
		scroller._browserResetScroll();
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 1900, "Escape must not disable top-reset guard");

		flushRaf();
		await flushMicrotasks();
		stop();
	});

	it("restores via ResizeObserver when visible scroller resets to scrollTop = 0 without scroll event", async () => {
		const { doc, fireResize, flushRaf, buildTranscript } = createFakeBrowser();
		const { scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 2150;
		doc.dispatch("scroll", scroller);

		scroller.scrollHeight = 4600;
		scroller._browserResetScroll();
		fireResize(scroller);
		assert.equal(scroller.scrollTop, 2150);

		flushRaf();
		stop();
	});

	it("allows explicit jump to top via Home key or direct scrollbar click", async () => {
		const { doc, flushMicrotasks, buildTranscript } = createFakeBrowser();
		const { scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 2150;
		doc.dispatch("scroll", scroller);

		doc.dispatch("keydown", scroller, { key: "Home" });
		scroller.scrollTop = 0;
		doc.dispatch("scroll", scroller);
		await flushMicrotasks();
		assert.equal(scroller.scrollTop, 0);

		scroller.scrollTop = 2150;
		doc.dispatch("scroll", scroller);

		doc.dispatch("pointerdown", scroller);
		scroller.scrollTop = 0;
		doc.dispatch("scroll", scroller);
		await flushMicrotasks();
		assert.equal(scroller.scrollTop, 0);

		stop();
	});

	it("catches PlainList check() write(1) after a reset-to-0 (bypassed old scrollTop === 0 check)", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		// User is at bottom of chat and sends a message with 2 uploaded screenshots.
		scroller.scrollTop = 3400; // atEnd (4000 - 600)
		doc.dispatch("scroll", scroller);

		// New message with 2 images grows scrollHeight, browser resets scrollTop to 0, and PlainList's
		// useLayoutEffect -> afterLayout() -> check() (`plain-list.tsx:380`) synchronously writes `scrollTop = 1`
		// BEFORE the async scroll event reaches keep-scroll.ts.
		scroller.scrollHeight = 4800;
		scroller.scrollTop = 1;
		doc.dispatch("scroll", scroller);

		// Must restore to the new bottom (4800 - 600 = 4200), NOT poison the snapshot with 1!
		assert.equal(scroller.scrollTop, 4200);

		flushRaf();
		await flushMicrotasks();
		stop();
	});

	it("catches non-zero upward teleports (e.g. openui / image load / scroll-anchoring jump to scrollTop = 42 or 180)", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { scroller } = buildTranscript(100, 100, 800);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		// User is at bottom of a 10,000px conversation.
		scroller.scrollTop = 9200;
		doc.dispatch("scroll", scroller);

		// 2 screenshots + openui reflow grow content and drop scrollTop to 42 (not literally 0!).
		scroller.scrollHeight = 10800;
		scroller.scrollTop = 42;
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 10000, "atEnd non-zero jump to 42 must restore to new end");

		flushRaf();
		flushRaf();
		flushRaf();
		flushRaf();
		flushRaf();

		// Now scrolled up mid-conversation (not atEnd): non-zero jump to 180 must restore exact reading position.
		doc.dispatch("wheel", scroller, { deltaY: -120 });
		scroller.scrollTop = 8400;
		doc.dispatch("scroll", scroller);

		// Non-zero jump from 8400 to 180 even right after a small upward wheel tick exceeds single-step bound.
		scroller.scrollTop = 180;
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 8400, "mid-chat non-zero jump to 180 must restore");

		flushRaf();
		await flushMicrotasks();
		stop();
	});

	it("observes content ResizeObserver so image/openui growth catches resets even when scroller viewport size is unchanged", () => {
		const { doc, fireResize, flushRaf, buildTranscript } = createFakeBrowser();
		const { scroller, content } = buildTranscript(50, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 4400; // atEnd
		doc.dispatch("scroll", scroller);

		// Content grows as 2 Zight screenshots finish loading while scroller.clientHeight stays 600;
		// ResizeObserver fires ONLY on `content` (not `scroller`), and scrollTop got knocked to 1.
		scroller.scrollHeight = 5800;
		scroller.scrollTop = 1;
		fireResize(content);

		assert.equal(scroller.scrollTop, 5200, "content ResizeObserver must restore to new end before paint");

		flushRaf();
		stop();
	});

	it("preserves atEnd when content grows before PlainList pins to the new bottom", () => {
		const { doc, fireResize, flushRaf, buildTranscript } = createFakeBrowser();
		const { scroller, content } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 3400; // atEnd
		doc.dispatch("scroll", scroller);

		// Content grows before PlainList.pin() writes 4200 -> keep-scroll's ResizeObserver runs first.
		scroller.scrollHeight = 4800;
		fireResize(content);

		// Then a sudden reset to 0 or 42 happens -> must still restore to the NEW end (4200), not stale 3400!
		scroller.scrollTop = 42;
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 4200);

		flushRaf();
		stop();
	});

	it("catches teleports right after bare touchstart tap (e.g. openui button) or ArrowUp/PageUp key", async () => {
		const { doc, flushMicrotasks, flushRaf, buildTranscript } = createFakeBrowser();
		const { scroller, rows } = buildTranscript(60, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 4200;
		doc.dispatch("scroll", scroller);

		// Bare touch tap on an openui card inside a row (no touchmove drag) followed by jump to 1.
		doc.dispatch("touchstart", rows[42]!, { touches: [{ clientY: 300 }] });
		scroller.scrollTop = 1;
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 4200, "bare touchstart tap must not allow teleport to 1");

		flushRaf();
		flushRaf();
		flushRaf();
		flushRaf();
		flushRaf();

		// Single ArrowUp key cannot teleport 4200px straight to 42.
		doc.dispatch("keydown", scroller, { key: "ArrowUp" });
		scroller.scrollTop = 42;
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 4200, "ArrowUp must not allow teleport to 42");

		flushRaf();
		flushRaf();
		flushRaf();
		flushRaf();
		flushRaf();

		// Normal ArrowUp step (60px) IS allowed.
		doc.dispatch("keydown", scroller, { key: "ArrowUp" });
		scroller.scrollTop = 4140;
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 4140, "normal ArrowUp scroll must work");

		await flushMicrotasks();
		stop();
	});

	it("allows legitimate TRIM_PAST shrink, collapsed notes above viewport, smooth wheel scrolling, Cmd+ArrowUp, and reveal jumps", async () => {
		const { doc, flushMicrotasks, buildTranscript } = createFakeBrowser();
		const { scroller, rows } = buildTranscript(120, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		// 1. PlainList TRIM_PAST trims 80 rows above while atEnd: scrollHeight shrinks 12000 -> 4000, scrollTop 11400 -> 3400.
		scroller.scrollTop = 11400;
		doc.dispatch("scroll", scroller);
		scroller.scrollHeight = 4000;
		scroller.scrollTop = 3400;
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 3400, "TRIM_PAST shrink atEnd must not be fought");

		// 2. Large folded note collapses 1200px above viewport while reading mid-chat.
		scroller.scrollHeight = 8000;
		scroller.scrollTop = 4000;
		doc.dispatch("scroll", scroller);
		scroller.scrollHeight = 6800;
		scroller.scrollTop = 2800;
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 2800, "layout-explained height shrink must not be fought");

		// 3. PlainList reveal steering (`data-reveal-entry`) jumping up to an older entry.
		rows[3]!.setAttribute("data-reveal-entry", "99");
		scroller.scrollTop = 200;
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 200, "PlainList reveal jump must be allowed");
		rows[3]!.removeAttribute("data-reveal-entry");

		// 4. Smooth upward wheel scrolling all the way to 0.
		scroller.scrollTop = 2000;
		doc.dispatch("scroll", scroller);
		for (let pos = 1800; pos >= 0; pos -= 200) {
			doc.dispatch("wheel", scroller, { deltaY: -120 });
			scroller.scrollTop = pos;
			doc.dispatch("scroll", scroller);
		}
		assert.equal(scroller.scrollTop, 0, "smooth upward wheel scroll to top must work");

		// 5. Cmd+ArrowUp explicit jump to top.
		scroller.scrollTop = 3000;
		doc.dispatch("scroll", scroller);
		doc.dispatch("keydown", scroller, { key: "ArrowUp", metaKey: true });
		scroller.scrollTop = 0;
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 0, "Cmd+ArrowUp jump to top must work");

		await flushMicrotasks();
		stop();
	});

	it("keeps atEnd and blocks scroll-to-top across 3 async openui image loads (+1800px) even with scroll-anchoring nudges", async () => {
		const { doc, flushMicrotasks, flushRaf, fireResize, buildTranscript } = createFakeBrowser();
		const { scroller, rows } = buildTranscript(50, 100, 800);
		const content = scroller.firstElementChild!;
		const stop = keepTranscriptScroll(doc as unknown as Document);

		// User is pinned at the bottom (scrollHeight=5000, clientHeight=800, scrollTop=4200).
		scroller.scrollTop = 4200;
		doc.dispatch("scroll", scroller);

		// 3 tall openui images load asynchronously (+600px each = +1800px total -> scrollHeight=6800).
		// Simulate slight forward scroll-anchoring nudge and scroll event firing before PlainList.pin().
		const img = doc.createElement();
		(img as unknown as { tagName: string }).tagName = "IMG";
		rows[49]!.append(img);

		for (let i = 1; i <= 3; i++) {
			scroller.scrollHeight += 600;
			scroller.scrollTop += 12; // scroll-anchoring nudge > AT_END
			fireResize(content);
			doc.dispatch("scroll", scroller);
			doc.dispatch("load", img);
		}

		// Now the browser / PlainList tries to reset scrollTop to 1 on the next frame.
		scroller.scrollTop = 1;
		doc.dispatch("scroll", scroller);
		assert.equal(scroller.scrollTop, 6000, "must snap back to new bottom (6800 - 800), never to top");

		// A delayed reset to 0 during realign frames is also caught.
		scroller.scrollTop = 0;
		flushRaf();
		assert.equal(scroller.scrollTop, 6000, "delayed reset to 0 after async image loads must snap back to bottom");

		await flushMicrotasks();
		stop();
	});

	it("cleans up observers and listeners on stop()", async () => {
		const { doc, flushMicrotasks, buildTranscript } = createFakeBrowser();
		const { root, paneElement, scroller } = buildTranscript(40, 100, 600);
		const stop = keepTranscriptScroll(doc as unknown as Document);

		scroller.scrollTop = 1900;
		doc.dispatch("scroll", scroller);
		stop();

		const newBody = doc.createElement();
		root.append(newBody);
		newBody.prepend(paneElement);
		await flushMicrotasks();

		assert.equal(scroller.scrollTop, 0);
	});
});
