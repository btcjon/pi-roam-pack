// Keeps every `[data-transcript-scroller]` at its reading position across Pi Roam 1.12.0 layout reparenting,
// `display: none` hiding, and non-user scroll teleports back toward the start of the conversation.
//
// Known Pi Roam 1.12.0 mechanisms guarded here:
// 1. Reparenting (`PaneSplits`'s `own.prepend(element)`) or `display: none` hiding (`hidden`, `data-pane-kept`,
//    `data-zoomed`) resets `scrollTop` to `0`.
// 2. `PlainList`'s `check()` (`plain-list.tsx:378-381`) synchronously writes `element.scrollTop = 1` whenever
//    `top < 1` in `place` mode (before async `scroll` events fire), turning a reset-to-0 into `scrollTop = 1`
//    and then paging earlier rows all the way to index 0 (`drawFrom(s.from - STEP_ROWS)` / `onEarlier()`).
// 3. Layout/reflow/image-load/`openui`/`content-visibility: auto` shifts can drop `scrollTop` to a small non-zero
//    value (e.g. `1..400`) or by more than a viewport (`up > clientHeight`), bypassing `PlainList.onScroll`'s
//    `laidOut` check (`plain-list.tsx:753-786`), flipping `owner` from `end` to `place` without user input, and
//    triggering the same runaway earlier-page load.

const SCROLLER = "[data-transcript-scroller]";
const ANCHOR = "[data-scroll-anchor]";
const AT_END = 4;
const REALIGN_FRAMES = 5;
const RESET_GUARD_MS = 1000;
const REVEAL_GUARD_MS = 2000;
const INPUT_COALESCE_MS = 200;
const MIN_NO_INPUT_JUMP_PX = 200;

type RowAnchor = {
	readonly key: string;
	readonly offset: number;
	readonly row: WeakRef<HTMLElement>;
};

const USER_INPUT = ["wheel", "pointerdown", "touchstart", "touchmove", "touchend", "touchcancel", "keydown"] as const;
const SCROLL_UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);

type Snapshot = {
	scrollTop: number;
	fromStart: number;
	scrollHeight: number;
	clientHeight: number;
	atEnd: boolean;
	pendingEndPin: boolean;
	reversed: boolean;
	anchor: RowAnchor | undefined;
	hidden: boolean;
	observedContent: Element | null;
	realignFrame: number;
	realignLeft: number;
	lastUserInputAt: number;
	lastMaxStep: number | undefined;
	lastJumpToTopAt: number;
	lastGrowthAt: number;
	touchStartY: number | undefined;
	seenRevealEntry: string | undefined;
	allowRevealUntil: number;
};

function now(): number {
	return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

function isReversed(scroller: HTMLElement): boolean {
	return scroller.dataset.reversed !== undefined;
}

function startTop(scroller: HTMLElement): number {
	return isReversed(scroller) ? Math.min(0, scroller.clientHeight - scroller.scrollHeight) : 0;
}

function endTop(scroller: HTMLElement): number {
	return isReversed(scroller) ? 0 : Math.max(0, scroller.scrollHeight - scroller.clientHeight);
}

function fromStart(scroller: HTMLElement): number {
	return scroller.scrollTop - startTop(scroller);
}

function fromEnd(scroller: HTMLElement): number {
	return endTop(scroller) - scroller.scrollTop;
}

function isAtEnd(scroller: HTMLElement): boolean {
	return fromEnd(scroller) <= AT_END;
}

function cssEscape(value: string): string {
	if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(value);
	return value.replace(/["\\]/g, "\\$&");
}

function isHtmlElement(node: unknown, win: typeof globalThis): node is HTMLElement {
	return typeof win.HTMLElement === "function" && node instanceof win.HTMLElement;
}

function isElement(node: unknown, win: typeof globalThis): node is Element {
	return typeof win.Element === "function" && node instanceof win.Element;
}

function firstVisibleRow(scroller: HTMLElement, viewTop: number, win: typeof globalThis): HTMLElement | undefined {
	const rowsBox = scroller.firstElementChild;
	if (rowsBox !== null && rowsBox.children.length > 0) {
		const children = rowsBox.children;
		let low = 0;
		let high = children.length;
		while (low < high) {
			const mid = (low + high) >> 1;
			if (children[mid]!.getBoundingClientRect().bottom <= viewTop) low = mid + 1;
			else high = mid;
		}
		for (let i = low; i < children.length; i++) {
			const row = children[i];
			if (
				isHtmlElement(row, win) &&
				row.dataset.scrollAnchor !== undefined &&
				row.dataset.rowKey !== "edge"
			) {
				return row;
			}
		}
	}
	for (const row of scroller.querySelectorAll<HTMLElement>(ANCHOR)) {
		if (row.dataset.rowKey === "edge") continue;
		if (row.getBoundingClientRect().bottom > viewTop) return row;
	}
	return undefined;
}

function visibleAnchor(scroller: HTMLElement, win: typeof globalThis): RowAnchor | undefined {
	const box = scroller.getBoundingClientRect();
	if (box.height <= 0) return undefined;
	const row = firstVisibleRow(scroller, box.top, win);
	if (row === undefined) return undefined;
	const key = row.dataset.scrollAnchor;
	if (key === undefined) return undefined;
	return {
		key,
		offset: row.getBoundingClientRect().top - box.top,
		row: new WeakRef(row),
	};
}

function capture(scroller: HTMLElement, snap: Snapshot, win: typeof globalThis): void {
	if (!scroller.isConnected || scroller.clientHeight === 0) return;
	const atEnd = isAtEnd(scroller);
	snap.scrollTop = scroller.scrollTop;
	snap.fromStart = fromStart(scroller);
	snap.scrollHeight = scroller.scrollHeight;
	snap.clientHeight = scroller.clientHeight;
	snap.atEnd = atEnd;
	snap.pendingEndPin = false;
	snap.reversed = isReversed(scroller);
	snap.anchor = atEnd ? undefined : visibleAnchor(scroller, win);
	snap.hidden = false;
}

function findAnchorRow(scroller: HTMLElement, anchor: RowAnchor): HTMLElement | null {
	const kept = anchor.row.deref();
	if (kept !== undefined && kept.isConnected && kept.dataset.scrollAnchor === anchor.key && scroller.contains(kept)) {
		return kept;
	}
	return scroller.querySelector<HTMLElement>(`[data-scroll-anchor="${cssEscape(anchor.key)}"]`);
}

function syncRestored(scroller: HTMLElement, snap: Snapshot, reversed: boolean): void {
	snap.scrollTop = scroller.scrollTop;
	snap.fromStart = fromStart(scroller);
	snap.scrollHeight = scroller.scrollHeight;
	snap.clientHeight = scroller.clientHeight;
	snap.pendingEndPin = false;
	snap.reversed = reversed;
}

function restore(scroller: HTMLElement, snap: Snapshot): boolean {
	if (!scroller.isConnected || scroller.clientHeight === 0) return false;
	if (scroller.dataset.restoring !== undefined) return false;
	const reversed = isReversed(scroller);
	if (snap.atEnd) {
		const target = endTop(scroller);
		if (Math.abs(scroller.scrollTop - target) <= AT_END) return false;
		scroller.scrollTop = target;
		syncRestored(scroller, snap, reversed);
		return true;
	}
	if (snap.anchor !== undefined) {
		const box = scroller.getBoundingClientRect();
		if (box.height > 0) {
			const row = findAnchorRow(scroller, snap.anchor);
			if (row !== null) {
				const rowBox = row.getBoundingClientRect();
				if (rowBox.height > 0) {
					const delta = rowBox.top - box.top - snap.anchor.offset;
					if (Math.abs(delta) < 1) return false;
					scroller.scrollTop += delta;
					syncRestored(scroller, snap, reversed);
					return true;
				}
			}
		}
	}
	const min = reversed ? Math.min(0, scroller.clientHeight - scroller.scrollHeight) : 0;
	const max = reversed ? 0 : Math.max(0, scroller.scrollHeight - scroller.clientHeight);
	const target = Math.max(min, Math.min(max, snap.scrollTop));
	if (Math.abs(scroller.scrollTop - target) < 1) return false;
	scroller.scrollTop = target;
	syncRestored(scroller, snap, reversed);
	return true;
}

function scrollersIn(node: ParentNode, win: typeof globalThis): HTMLElement[] {
	const found: HTMLElement[] = [];
	if (isHtmlElement(node, win) && node.matches(SCROLLER)) found.push(node);
	for (const el of node.querySelectorAll<HTMLElement>(SCROLLER)) found.push(el);
	return found;
}

/**
 * Watches `doc` for transcript scrollers and restores their reading position whenever a layout reparenting or
 * `display: none` hide/show resets `scrollTop`. Returns a cleanup function that disconnects all observers and listeners.
 */
export function keepTranscriptScroll(doc: Document = document): () => void {
	const win = (doc.defaultView ?? globalThis) as typeof globalThis;
	const snapshots = new WeakMap<HTMLElement, Snapshot>();
	const contentToScroller = new WeakMap<Element, HTMLElement>();
	const tracked = new Set<HTMLElement>();

	const cancelRealign = (snap: Snapshot) => {
		snap.realignLeft = 0;
		if (snap.realignFrame === 0) return;
		win.cancelAnimationFrame(snap.realignFrame);
		snap.realignFrame = 0;
	};

	const armRealign = (scroller: HTMLElement, snap: Snapshot) => {
		cancelRealign(snap);
		snap.realignLeft = REALIGN_FRAMES;
		const tick = () => {
			snap.realignFrame = 0;
			if (!scroller.isConnected) {
				snap.realignLeft = 0;
				return;
			}
			if (scroller.clientHeight === 0) {
				snap.hidden = true;
				snap.realignLeft = 0;
				return;
			}
			restore(scroller, snap);
			snap.realignLeft -= 1;
			if (snap.realignLeft > 0) snap.realignFrame = win.requestAnimationFrame(tick);
		};
		snap.realignFrame = win.requestAnimationFrame(tick);
	};

	const hasRecentScrollInput = (snap: Snapshot): boolean =>
		snap.lastUserInputAt > 0 && now() - snap.lastUserInputAt <= RESET_GUARD_MS;

	const preserveAtEndOnGrowth = (scroller: HTMLElement, snap: Snapshot): boolean => {
		if (!snap.atEnd || snap.pendingEndPin || isReversed(scroller) || hasRecentScrollInput(snap)) return false;
		const t = now();
		const grew = scroller.scrollHeight > snap.scrollHeight;
		const recentGrowth = !grew && snap.lastGrowthAt > 0 && t - snap.lastGrowthAt <= RESET_GUARD_MS && fromEnd(scroller) > AT_END;
		if (!grew && !recentGrowth) return false;
		if (scroller.scrollTop < snap.scrollTop - AT_END) return false;
		if (grew) snap.lastGrowthAt = t;
		snap.scrollHeight = scroller.scrollHeight;
		snap.clientHeight = scroller.clientHeight;
		snap.scrollTop = scroller.scrollTop;
		snap.fromStart = fromStart(scroller);
		return true;
	};

	const isUnexpectedJump = (scroller: HTMLElement, snap: Snapshot): boolean => {
		// Safari <27 column-reverse (`data-reversed`) scrollers have 0 at the end (handled by reparent/unhide restore)
		// and never hit PlainList's `write(1)` path (`plain-list.tsx:378`, skipped when `s.fallback === true`).
		if (isReversed(scroller)) return false;
		if (scroller.dataset.restoring !== undefined || scroller.dataset.scrollWanted !== undefined) return false;
		const curFromStart = fromStart(scroller);
		const snapFromStart = snap.fromStart;
		if (snapFromStart <= AT_END) return false;
		// Still at the bottom (e.g. PlainList `TRIM_PAST` trimmed 70+ rows above while pinned to end).
		if (snap.atEnd && isAtEnd(scroller)) return false;

		const drop = snapFromStart - curFromStart;
		if (drop <= AT_END) return false;

		// Subtract legitimate decreases caused by content shrinking (TRIM_PAST, folded machine notes, openui raw-code
		// collapse) or the viewport growing (composer clearing attachments after send).
		const heightShrink = Math.max(0, snap.scrollHeight - scroller.scrollHeight);
		const clientGrowth = Math.max(0, scroller.clientHeight - snap.clientHeight);
		const unexplainedDrop = drop - heightShrink - clientGrowth;
		if (unexplainedDrop <= AT_END) return false;

		const t = now();
		// Yield to explicit jump-to-top actions (Home, Cmd/Ctrl+ArrowUp, direct scrollbar click/drag).
		if (snap.lastJumpToTopAt > 0 && t - snap.lastJumpToTopAt <= RESET_GUARD_MS) return false;
		// Yield to ruddir-composer-qol in-chat search/bookmark smooth jump.
		if (scroller.querySelector("[data-qol-jump-highlight]") !== null) return false;
		// Yield to a newly triggered PlainList reveal steering jump (e.g. search result / citation link).
		const revealEl = scroller.querySelector<HTMLElement>("[data-reveal-entry]");
		const revealId = revealEl?.dataset.revealEntry;
		if (revealId !== undefined && revealId !== snap.seenRevealEntry) {
			snap.seenRevealEntry = revealId;
			snap.allowRevealUntil = t + REVEAL_GUARD_MS;
		} else if (revealId === undefined) {
			snap.seenRevealEntry = undefined;
		}
		if (snap.allowRevealUntil > t) return false;

		const hitStart = curFromStart <= AT_END;
		const nearStart = curFromStart <= Math.max(400, scroller.clientHeight);
		const bigRelativeDrop = unexplainedDrop >= snapFromStart * 0.5 && snapFromStart >= scroller.clientHeight;

		const hasRecentScrollInput = snap.lastUserInputAt > 0 && t - snap.lastUserInputAt <= RESET_GUARD_MS;
		if (hasRecentScrollInput) {
			// Even right after an upward wheel tick, ArrowUp/PageUp, or touch drag, a single event cannot
			// legitimately teleport scrollTop to near the start or by >50% past the bounded single-step distance.
			if (snap.lastMaxStep !== undefined && unexplainedDrop > snap.lastMaxStep && (hitStart || nearStart || bigRelativeDrop)) {
				return true;
			}
			return false;
		}

		// With NO recent scroll-up user input at all:
		// 1. Any reset to the very start (`0`, PlainList's `write(1)` at `plain-list.tsx:380`, or `<= AT_END`).
		if (hitStart) return true;
		// 2. Any large non-zero upward teleport landing near the start or dropping >=50% of scrollTop
		//    (e.g. scroll anchoring / content-visibility / focus jump from 8000 to 42 or 200 without user input).
		const minNoInputJump = Math.max(MIN_NO_INPUT_JUMP_PX, scroller.clientHeight * 0.5);
		return unexplainedDrop >= minNoInputJump && (nearStart || bigRelativeDrop);
	};

	const restoreIfNeeded = (scroller: HTMLElement, snap: Snapshot) => {
		if (scroller.clientHeight === 0) {
			snap.hidden = true;
			return;
		}
		snap.hidden = false;
		if (restore(scroller, snap)) armRealign(scroller, snap);
	};

	let resizeObserver: ResizeObserver | undefined;

	const syncContentObserver = (scroller: HTMLElement, snap: Snapshot) => {
		const content = scroller.firstElementChild;
		if (content === snap.observedContent) return;
		if (snap.observedContent !== null) {
			resizeObserver?.unobserve(snap.observedContent);
			contentToScroller.delete(snap.observedContent);
		}
		snap.observedContent = content;
		if (content !== null) {
			contentToScroller.set(content, scroller);
			resizeObserver?.observe(content);
		}
	};

	resizeObserver =
		typeof win.ResizeObserver === "undefined"
			? undefined
			: new win.ResizeObserver((entries) => {
					const seen = new Set<HTMLElement>();
					for (const entry of entries) {
						const target = entry.target;
						const scroller =
							isHtmlElement(target, win) && snapshots.has(target) ? target : contentToScroller.get(target);
						if (scroller === undefined || seen.has(scroller)) continue;
						seen.add(scroller);
						const snap = snapshots.get(scroller);
						if (snap === undefined) continue;
						syncContentObserver(scroller, snap);
						if (scroller.clientHeight === 0) {
							snap.hidden = true;
							continue;
						}
						if (snap.hidden) {
							snap.hidden = false;
							if (restore(scroller, snap)) armRealign(scroller, snap);
						} else if (snap.realignFrame !== 0) {
							restore(scroller, snap);
						} else if (isUnexpectedJump(scroller, snap)) {
							if (restore(scroller, snap)) armRealign(scroller, snap);
						} else if (!snap.pendingEndPin) {
							// If pinned at end and content just grew (e.g. async openui images) before PlainList.pin()
							// ran — even if scroll anchoring nudged scrollTop forward — keep `atEnd = true` while updating
							// dimensions so a subsequent reset still restores to the new bottom.
							if (!preserveAtEndOnGrowth(scroller, snap)) {
								capture(scroller, snap, win);
							}
						}
					}
				});

	const track = (scroller: HTMLElement) => {
		const existing = snapshots.get(scroller);
		if (existing !== undefined) {
			if (!tracked.has(scroller)) {
				tracked.add(scroller);
				resizeObserver?.observe(scroller);
			}
			syncContentObserver(scroller, existing);
			// Already known: appearing in addedNodes means the scroller or an ancestor was reparented in the DOM.
			restoreIfNeeded(scroller, existing);
			return;
		}
		const hidden = scroller.clientHeight === 0;
		// A freshly mounted scroller sitting at 0 before PlainList pins it to the end should stay marked `atEnd`.
		const pendingEndPin =
			!hidden && !isReversed(scroller) && scroller.scrollTop === 0 && scroller.scrollHeight > scroller.clientHeight;
		const snap: Snapshot = {
			scrollTop: scroller.scrollTop,
			fromStart: fromStart(scroller),
			scrollHeight: scroller.scrollHeight,
			clientHeight: scroller.clientHeight,
			atEnd: true,
			pendingEndPin,
			reversed: isReversed(scroller),
			anchor: undefined,
			hidden,
			observedContent: null,
			realignFrame: 0,
			realignLeft: 0,
			lastUserInputAt: 0,
			lastMaxStep: undefined,
			lastJumpToTopAt: 0,
			lastGrowthAt: 0,
			touchStartY: undefined,
			seenRevealEntry: undefined,
			allowRevealUntil: 0,
		};
		snapshots.set(scroller, snap);
		tracked.add(scroller);
		resizeObserver?.observe(scroller);
		syncContentObserver(scroller, snap);
		if (!snap.hidden && !pendingEndPin) capture(scroller, snap, win);
	};

	const pruneDisconnected = () => {
		for (const scroller of tracked) {
			if (scroller.isConnected) continue;
			tracked.delete(scroller);
			resizeObserver?.unobserve(scroller);
			const snap = snapshots.get(scroller);
			if (snap !== undefined) {
				if (snap.observedContent !== null) {
					resizeObserver?.unobserve(snap.observedContent);
					contentToScroller.delete(snap.observedContent);
					snap.observedContent = null;
				}
				cancelRealign(snap);
			}
		}
	};

	const recordScrollUpInput = (snap: Snapshot, t: number, maxStep: number | undefined) => {
		if (maxStep === undefined) {
			snap.lastMaxStep = undefined;
		} else if (snap.lastUserInputAt > 0 && t - snap.lastUserInputAt <= INPUT_COALESCE_MS && snap.lastMaxStep !== undefined) {
			snap.lastMaxStep = Math.max(snap.lastMaxStep, maxStep);
		} else {
			snap.lastMaxStep = maxStep;
		}
		snap.lastUserInputAt = t;
		cancelRealign(snap);
	};

	const onScroll = (event: Event) => {
		const target = event.target;
		if (!isHtmlElement(target, win) || !target.matches(SCROLLER)) return;
		const snap = snapshots.get(target);
		if (snap === undefined) {
			track(target);
			return;
		}
		syncContentObserver(target, snap);
		if (target.clientHeight === 0) {
			snap.hidden = true;
			return;
		}
		if (snap.hidden) {
			snap.hidden = false;
			if (restore(target, snap)) armRealign(target, snap);
			return;
		}
		if (snap.realignFrame !== 0) {
			// Guard against a late browser reset or PlainList write(1) across realign frames after restore/reparent/unhide.
			if (snap.atEnd ? fromEnd(target) > AT_END : isUnexpectedJump(target, snap)) {
				restore(target, snap);
			}
			return;
		}
		if (isUnexpectedJump(target, snap)) {
			// Guard against delayed/attribute-less resets to 0, PlainList's `write(1)`, and non-zero upward teleports.
			if (restore(target, snap)) armRealign(target, snap);
			return;
		}
		if (preserveAtEndOnGrowth(target, snap)) return;
		capture(target, snap, win);
	};

	const onMediaLoad = (event: Event) => {
		const target = event.target;
		if (!isElement(target, win) || target.tagName !== "IMG") return;
		const scroller = target.closest<HTMLElement>(SCROLLER);
		if (scroller === null) return;
		const snap = snapshots.get(scroller);
		if (snap === undefined || snap.hidden || isReversed(scroller)) return;
		if (scroller.dataset.restoring !== undefined || scroller.dataset.scrollWanted !== undefined) return;
		if (isUnexpectedJump(scroller, snap)) {
			if (restore(scroller, snap)) armRealign(scroller, snap);
			return;
		}
		if (preserveAtEndOnGrowth(scroller, snap)) {
			// Guard the next few frames after an async image expands in case PlainList or the browser resets scrollTop.
			armRealign(scroller, snap);
		}
	};

	const onUserInput = (type: (typeof USER_INPUT)[number], event: Event) => {
		const target = event.target;
		if (!isElement(target, win)) return;
		const scroller = target.closest<HTMLElement>(SCROLLER);
		if (scroller === null) return;
		const snap = snapshots.get(scroller);
		if (snap === undefined) return;
		const t = now();

		if (type === "pointerdown") {
			// Only clicks directly on the scroller element (scrollbar thumb/track), not buttons/images/accordions/text
			// inside transcript rows (such as openui blocks), count as scrolling to the top.
			if (target !== scroller) return;
			snap.lastUserInputAt = t;
			snap.lastJumpToTopAt = t;
			snap.lastMaxStep = undefined;
			cancelRealign(snap);
			return;
		}
		if (type === "keydown") {
			const keyEvent = event as KeyboardEvent;
			if (typeof keyEvent.key === "string") {
				const isShiftSpace = keyEvent.key === " " && keyEvent.shiftKey;
				if (!SCROLL_UP_KEYS.has(keyEvent.key) && !isShiftSpace) return;
				if (keyEvent.key === "Home" || (keyEvent.key === "ArrowUp" && (keyEvent.metaKey || keyEvent.ctrlKey))) {
					snap.lastUserInputAt = t;
					snap.lastJumpToTopAt = t;
					snap.lastMaxStep = undefined;
					cancelRealign(snap);
					return;
				}
				const maxStep =
					keyEvent.key === "ArrowUp"
						? Math.max(scroller.clientHeight, 300)
						: Math.max(scroller.clientHeight * 1.5, 600);
				recordScrollUpInput(snap, t, maxStep);
				return;
			}
			recordScrollUpInput(snap, t, undefined);
			return;
		}
		if (type === "wheel") {
			const deltaY = (event as WheelEvent).deltaY;
			// Scrolling down can never legitimately jump the scroller toward the start.
			if (typeof deltaY === "number" && deltaY > 0) return;
			const maxStep =
				typeof deltaY === "number" && Number.isFinite(deltaY)
					? Math.max(scroller.clientHeight * 1.5, Math.abs(deltaY) * 6)
					: undefined;
			recordScrollUpInput(snap, t, maxStep);
			return;
		}
		if (type === "touchstart") {
			// A bare tap on a button/image/openui card is NOT a scroll gesture; wait for actual downward finger drag.
			const touchY = "touches" in event ? (event as TouchEvent).touches?.[0]?.clientY : undefined;
			snap.touchStartY = typeof touchY === "number" ? touchY : undefined;
			return;
		}
		if (type === "touchmove") {
			const touchY = "touches" in event ? (event as TouchEvent).touches?.[0]?.clientY : undefined;
			if (typeof touchY === "number" && snap.touchStartY !== undefined) {
				const dy = touchY - snap.touchStartY;
				// Finger moving down scrolls content up toward the start.
				if (dy <= 4) return;
				recordScrollUpInput(snap, t, Math.max(scroller.clientHeight * 2, dy * 8));
				return;
			}
			if (!("touches" in event)) {
				recordScrollUpInput(snap, t, undefined);
			}
			return;
		}
		// touchend / touchcancel
		snap.touchStartY = undefined;
	};

	const mutationObserver = new win.MutationObserver((records) => {
		let checkVisibility = false;
		let sawRemoval = false;
		const reparentedOrNew = new Set<HTMLElement>();

		for (const record of records) {
			if (record.type === "attributes") {
				checkVisibility = true;
				continue;
			}
			// Ignore mutations inside an existing transcript scroller (streaming tokens, rows, etc.).
			if (isElement(record.target, win) && record.target.closest(SCROLLER) !== null) continue;
			if (record.removedNodes.length > 0) sawRemoval = true;
			if (record.addedNodes.length === 0) continue;
			for (const node of record.addedNodes) {
				if (!isElement(node, win)) continue;
				for (const scroller of scrollersIn(node, win)) reparentedOrNew.add(scroller);
			}
		}

		for (const scroller of reparentedOrNew) track(scroller);

		if (checkVisibility) {
			for (const scroller of tracked) {
				if (!scroller.isConnected) continue;
				const snap = snapshots.get(scroller);
				if (snap === undefined) continue;
				if (scroller.clientHeight === 0) {
					snap.hidden = true;
				} else if (snap.hidden) {
					snap.hidden = false;
					if (restore(scroller, snap)) armRealign(scroller, snap);
				}
			}
		}

		if (sawRemoval) pruneDisconnected();
	});

	for (const scroller of scrollersIn(doc, win)) track(scroller);

	if (doc.body !== null) {
		mutationObserver.observe(doc.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["hidden", "data-pane-kept", "data-zoomed"],
		});
	}
	doc.addEventListener("scroll", onScroll, { capture: true, passive: true });
	doc.addEventListener("load", onMediaLoad, { capture: true, passive: true });
	const inputListeners = USER_INPUT.map((type) => [type, (event: Event) => onUserInput(type, event)] as const);
	for (const [type, fn] of inputListeners) doc.addEventListener(type, fn, { capture: true, passive: true });

	return () => {
		mutationObserver.disconnect();
		resizeObserver?.disconnect();
		doc.removeEventListener("scroll", onScroll, { capture: true });
		doc.removeEventListener("load", onMediaLoad, { capture: true });
		for (const [type, fn] of inputListeners) doc.removeEventListener(type, fn, { capture: true });
		for (const scroller of tracked) {
			const snap = snapshots.get(scroller);
			if (snap !== undefined) {
				if (snap.observedContent !== null) {
					contentToScroller.delete(snap.observedContent);
					snap.observedContent = null;
				}
				cancelRealign(snap);
			}
		}
		tracked.clear();
	};
}
