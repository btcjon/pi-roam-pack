// Toggles `data-composer-expanded="true"` on Pi Roam's `[data-composer-field]` so `composer-morph.css` can morph
// seamlessly between the compact 1-line capsule pill and the expanded multi-line card without flicker.

const FIELD_SELECTOR = "[data-composer-field]";
const FOOTER_SELECTOR = '[data-composer-footer], [class*="composer-module_footer"]';
const PROMPT_SELECTOR = '[data-message], [class*="composer-module_prompt"]';
const FORM_VALUE_SELECTOR = 'textarea[class*="composer-module_formValue"]';
const CONTROLS_SELECTOR = '[class*="composer-module_controls"]';
const CHIP_SELECTOR = "[data-chip-id]";
const EXPANDED_ATTR = "data-composer-expanded";

const PLAN_LABEL_REPLACEMENTS: readonly (readonly [RegExp, string])[] = [
	[/Google[\s\u00a0]+AI[\s\u00a0]+Ultra[\s\u00a0]+plan/gi, "Ultra"],
	[/Anthropic[\s\u00a0]+Claude[\s\u00a0]+plan/gi, "Claude"],
	[/OpenAI[\s\u00a0]+Codex[\s\u00a0]+plan/gi, "Codex"],
	[/\(([^()]+?)[\s\u00a0]+plan\)/gi, "($1)"],
	[/^([A-Za-z0-9 ._-]+?)[\s\u00a0]+plan$/i, "$1"],
];

/**
 * Shortens verbose provider plan labels such as `(Google AI Ultra plan)` or `Google AI Ultra plan` -> `Ultra`.
 * Handles both single text nodes, React-split `(` + text + `)` nodes, and non-breaking spaces.
 */
export function shortenPlanLabel(text: string): string {
	if (!/[\s\u00a0]plan\b/i.test(text)) return text;
	let next = text;
	for (const [pattern, replacement] of PLAN_LABEL_REPLACEMENTS) {
		next = next.replace(pattern, replacement);
	}
	return next;
}

/**
 * Updates text nodes inside `[data-composer-footer]` that contain verbose `" plan)"` labels.
 * Leaves DOM structure and unrelated text nodes untouched to stay safe with React reconciliation.
 */
function shortenFooterPlanLabels(root: ParentNode = document): void {
	const footers: Element[] = [];
	if (root instanceof Element && root.matches(FOOTER_SELECTOR)) {
		footers.push(root);
	}
	for (const el of root.querySelectorAll(FOOTER_SELECTOR)) {
		footers.push(el);
	}
	for (const footer of footers) {
		const walker = document.createTreeWalker(footer, NodeFilter.SHOW_TEXT);
		let node: Node | null = walker.nextNode();
		while (node !== null) {
			const original = node.nodeValue;
			if (original !== null && original.includes(" plan)")) {
				const shortened = shortenPlanLabel(original);
				if (shortened !== original) {
					node.nodeValue = shortened;
				}
			}
			node = walker.nextNode();
		}
	}
}

/** Matches the pill horizontal padding + flex gap in `composer-morph.css`. */
const PILL_GAP_PX = 8;
const PILL_FIELD_PAD_X_PX = 12; // 6px left + 6px right
const PILL_PROMPT_PAD_X_PX = 12; // 6px left + 6px right
const DEFAULT_HYSTERESIS_PX = 12;

export interface ComposerMetrics {
	readonly empty: boolean;
	readonly hasChips: boolean;
	readonly text: string;
	readonly currentlyExpanded: boolean;
	/** Rendered visual line count (>1 means wrapped in the current layout). */
	readonly lineCount: number;
	/** Single-line rendered text width in px (used to avoid collapse/expand flicker). */
	readonly textWidth?: number;
	/** Available horizontal width for text when collapsed in pill mode (px). */
	readonly availablePillWidth?: number;
	/** Buffer in px below `availablePillWidth` before collapsing back to pill mode. */
	readonly hysteresisPx?: number;
}

/**
 * Pure decision function for whether `[data-composer-field]` should show the expanded multi-line card.
 *
 * Rules:
 * - Chips present -> always expanded.
 * - Empty text with no chips -> always compact pill.
 * - Explicit newline (`\n`) -> always expanded.
 * - Wrapped past 1 visual line -> expand.
 * - Already expanded on 1 line -> only collapse once the text cleanly fits inside the pill width
 *   minus a small hysteresis buffer, preventing narrow-pill <-> wide-card flicker loops.
 */
export function shouldExpandComposer(metrics: ComposerMetrics): boolean {
	if (metrics.hasChips) return true;
	if (metrics.empty || metrics.text.length === 0) return false;
	if (metrics.text.includes("\n")) return true;
	if (metrics.lineCount > 1) return true;
	if (
		metrics.currentlyExpanded &&
		metrics.textWidth !== undefined &&
		metrics.availablePillWidth !== undefined &&
		metrics.availablePillWidth > 0
	) {
		const buffer = metrics.hysteresisPx ?? DEFAULT_HYSTERESIS_PX;
		return metrics.textWidth > metrics.availablePillWidth - buffer;
	}
	return false;
}

/** Reads canonical message text from Elanor's hidden form `<textarea>`, falling back to the prompt element. */
function readCanonicalText(field: Element, prompt: Element): string {
	const hidden = field.querySelector<HTMLTextAreaElement>(FORM_VALUE_SELECTOR);
	if (hidden !== null) return hidden.value;
	return (prompt.textContent ?? "").replace(/\u00a0/g, " ");
}

/** Parses line-height in px from computed styles, falling back safely to 20px. */
function readLineHeight(el: Element): number {
	const style = getComputedStyle(el);
	const lh = Number.parseFloat(style.lineHeight);
	if (Number.isFinite(lh) && lh > 0) return lh;
	const fs = Number.parseFloat(style.fontSize);
	return Number.isFinite(fs) && fs > 0 ? fs * 1.4 : 20;
}

/** Measures visual line count and single-line text width via Range rects (with scrollHeight fallback). */
function measurePromptLines(prompt: HTMLElement): { lineCount: number; textWidth: number | undefined } {
	const lineHeight = readLineHeight(prompt);
	try {
		const range = document.createRange();
		range.selectNodeContents(prompt);
		const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
		if (rects.length > 0) {
			const lineTops: number[] = [];
			let minLeft = Number.POSITIVE_INFINITY;
			let maxRight = Number.NEGATIVE_INFINITY;
			for (const r of rects) {
				if (r.left < minLeft) minLeft = r.left;
				if (r.right > maxRight) maxRight = r.right;
				if (!lineTops.some((top) => Math.abs(top - r.top) < lineHeight * 0.5)) {
					lineTops.push(r.top);
				}
			}
			const lineCount = Math.max(1, lineTops.length);
			return {
				lineCount,
				textWidth: lineCount === 1 ? Math.max(0, maxRight - minLeft) : undefined,
			};
		}
	} catch {
		// Fall back to height heuristic below.
	}
	const style = getComputedStyle(prompt);
	const padY = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
	const contentHeight = Math.max(0, prompt.scrollHeight - padY);
	const lineCount = contentHeight > lineHeight * 1.45 ? 2 : 1;
	return { lineCount, textWidth: undefined };
}

/** Estimates available horizontal width for text inside the collapsed pill based on current button widths. */
function measureAvailablePillWidth(field: HTMLElement): number {
	const controls = field.querySelector<HTMLElement>(CONTROLS_SELECTOR);
	let buttonsWidth = 0;
	let buttonCount = 0;
	if (controls !== null) {
		for (const btn of controls.querySelectorAll<HTMLElement>('button, [role="button"]')) {
			const rect = btn.getBoundingClientRect();
			if (rect.width <= 0 || rect.height <= 0) continue;
			buttonsWidth += rect.width;
			buttonCount += 1;
		}
	}
	const totalGaps = buttonCount * PILL_GAP_PX;
	return Math.max(0, field.clientWidth - PILL_FIELD_PAD_X_PX - PILL_PROMPT_PAD_X_PX - buttonsWidth - totalGaps);
}

/** Evaluates one `[data-composer-field]` and sets or removes `data-composer-expanded="true"`. */
export function syncComposerField(field: HTMLElement): boolean {
	const prompt = field.querySelector<HTMLElement>(PROMPT_SELECTOR);
	if (prompt === null) {
		field.removeAttribute(EXPANDED_ATTR);
		return false;
	}

	const currentlyExpanded = field.getAttribute(EXPANDED_ATTR) === "true";
	const hasChips = prompt.querySelector(CHIP_SELECTOR) !== null;
	const text = readCanonicalText(field, prompt);
	const empty = (field.hasAttribute("data-empty") || prompt.hasAttribute("data-empty")) && text.length === 0;

	let lineCount = 1;
	let textWidth: number | undefined;
	let availablePillWidth: number | undefined;

	if (!hasChips && !empty && !text.includes("\n")) {
		const measured = measurePromptLines(prompt);
		lineCount = measured.lineCount;
		textWidth = measured.textWidth;
		if (currentlyExpanded) {
			availablePillWidth = measureAvailablePillWidth(field);
		}
	}

	const expand = shouldExpandComposer({
		empty,
		hasChips,
		text,
		currentlyExpanded,
		lineCount,
		textWidth,
		availablePillWidth,
	});

	if (expand) {
		if (!currentlyExpanded) field.setAttribute(EXPANDED_ATTR, "true");
	} else if (currentlyExpanded) {
		field.removeAttribute(EXPANDED_ATTR);
	}
	return expand;
}

const CONTROL_SELECTOR = 'button, a, input, select, textarea, [role="button"], [data-chip-id]';

/**
 * Pure check for whether a primary-button press inside `[data-composer-field]` should manually focus the prompt.
 * Presses directly inside the `[contenteditable]` prompt must be left untouched so the browser places the caret
 * natively on the very first click with zero delay.
 */
export function shouldDelegateComposerFocus(
	target: { closest(selector: string): Element | null },
	prompt: { contains(node: unknown): boolean },
): boolean {
	if (target.closest(CONTROL_SELECTOR) !== null) return false;
	if (prompt.contains(target)) return false;
	return true;
}

/**
 * Keeps every `[data-composer-field]` on the page synced between 1-line capsule pill and expanded card.
 * Returns a cleanup function that disconnects observers and removes the attribute.
 */
export function keepComposerMorphed(): () => void {
	const tracked = new Set<HTMLElement>();
	let rafId = 0;

	const resizeObserver =
		typeof ResizeObserver === "function"
			? new ResizeObserver(() => {
					scheduleSync();
				})
			: null;

	const runSync = () => {
		rafId = 0;
		for (const field of [...tracked]) {
			if (!field.isConnected) {
				resizeObserver?.unobserve(field);
				tracked.delete(field);
				continue;
			}
			syncComposerField(field);
		}
		shortenFooterPlanLabels();
	};

	const scheduleSync = () => {
		if (rafId !== 0) return;
		rafId = requestAnimationFrame(runSync);
	};

	const registerFields = (root: ParentNode) => {
		const candidates: HTMLElement[] = [];
		if (root instanceof HTMLElement && root.matches(FIELD_SELECTOR)) {
			candidates.push(root);
		}
		for (const el of root.querySelectorAll<HTMLElement>(FIELD_SELECTOR)) {
			candidates.push(el);
		}
		for (const field of candidates) {
			if (tracked.has(field)) continue;
			tracked.add(field);
			resizeObserver?.observe(field);
			syncComposerField(field);
		}
	};

	const mutationObserver = new MutationObserver((records) => {
		let needsSync = false;
		for (const record of records) {
			if (record.type === "childList") {
				for (const node of record.addedNodes) {
					if (node instanceof Element) {
						registerFields(node);
						if (node.closest(FIELD_SELECTOR) || node.closest(FOOTER_SELECTOR) || node.querySelector(FOOTER_SELECTOR)) {
							needsSync = true;
						}
					}
				}
				if (
					record.target instanceof Element &&
					(record.target.closest(FIELD_SELECTOR) || record.target.closest(FOOTER_SELECTOR))
				) {
					needsSync = true;
				}
			} else if (record.type === "characterData") {
				const parent = record.target.parentElement;
				if (parent?.closest(FIELD_SELECTOR) || parent?.closest(FOOTER_SELECTOR)) {
					needsSync = true;
				}
			} else if (record.type === "attributes") {
				if (record.attributeName === EXPANDED_ATTR) continue;
				if (record.target instanceof Element && record.target.closest(FIELD_SELECTOR)) {
					needsSync = true;
				}
			}
		}
		if (needsSync) scheduleSync();
	});

	const onInput = (event: Event) => {
		if (event.target instanceof Element && event.target.closest(FIELD_SELECTOR)) {
			scheduleSync();
		}
	};

	const onMouseDown = (event: MouseEvent) => {
		if (event.button !== 0 || !(event.target instanceof Element)) return;
		const field = event.target.closest<HTMLElement>(FIELD_SELECTOR);
		if (field === null) return;
		const prompt = field.querySelector<HTMLElement>(PROMPT_SELECTOR);
		if (prompt === null || !shouldDelegateComposerFocus(event.target, prompt)) return;
		event.preventDefault();
		prompt.focus();
		const sel = window.getSelection();
		if (sel !== null && (sel.rangeCount === 0 || !prompt.contains(sel.anchorNode))) {
			const range = document.createRange();
			range.selectNodeContents(prompt);
			range.collapse(false);
			sel.removeAllRanges();
			sel.addRange(range);
		}
	};

	mutationObserver.observe(document.body, {
		childList: true,
		subtree: true,
		characterData: true,
		attributes: true,
		attributeFilter: ["data-empty", "data-chip-id"],
	});
	document.addEventListener("input", onInput, true);
	document.addEventListener("mousedown", onMouseDown, true);
	window.addEventListener("resize", scheduleSync, { passive: true });
	registerFields(document);
	shortenFooterPlanLabels();
	const lateFooterTimer = setTimeout(() => shortenFooterPlanLabels(), 500);

	return () => {
		clearTimeout(lateFooterTimer);
		if (rafId !== 0) cancelAnimationFrame(rafId);
		mutationObserver.disconnect();
		resizeObserver?.disconnect();
		document.removeEventListener("input", onInput, true);
		document.removeEventListener("mousedown", onMouseDown, true);
		window.removeEventListener("resize", scheduleSync);
		for (const field of tracked) {
			field.removeAttribute(EXPANDED_ATTR);
		}
		tracked.clear();
	};
}
