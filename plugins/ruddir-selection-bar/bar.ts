// What the bar says and where it stands: no DOM, so `~/.config/pi/tests/ruddir-selection-bar.test.mjs` runs it in Node.

export const PROMPTS = {
	explain: "Explain this clearly.",
	improve: "Suggest a sharper, better version of this.",
	why: "Why? Give the reasoning behind this.",
	challenge: "Challenge this: what is weak, wrong or missing, and what would you do instead?",
} as const;

/** `text` as a Markdown quote, with the blank line that ends it. */
export function quoted(text: string): string {
	return `${text.replace(/^/gm, "> ")}\n\n`;
}

/** The message sent for `prompt` about the selected `text`. */
export function messageOf(text: string, prompt: string): string {
	return quoted(text) + prompt.trim();
}

/** The native composer quote chip (`plugins/transcript/chips.tsx`), sent as a full Markdown blockquote on submit. */
export type QuoteChip = {
	readonly kind: "quote";
	readonly id: string;
	readonly label: string;
	readonly text: string;
};

/** How many code points a quote chip shows before "…": sleek inline pill (~36–42 chars). */
export const MAX_QUOTE_LABEL = 38;

/** Single-line plain label truncated cleanly on code points with "…" (never inside a surrogate pair). */
export function quoteLabel(text: string, max = MAX_QUOTE_LABEL): string {
	const flat = text.replace(/\s+/g, " ").trim();
	let end = 0;
	let count = 0;
	for (const point of flat) {
		if (count === max) return `${flat.slice(0, end).trimEnd()}…`;
		end += point.length;
		count += 1;
	}
	return flat;
}

/** A truncated quote chip that preserves the full quoted text for submission and tooltip preview. */
export function quoteChip(text: string, id: string): QuoteChip {
	return { kind: "quote", id, label: quoteLabel(text), text: text.trim() };
}

/** Composer content for Quote: the inline truncated chip, followed by a space (and optional typed note). */
export function quoteContent(text: string, id: string, note = ""): readonly (string | QuoteChip)[] {
	const chip = quoteChip(text, id);
	const trimmed = note.trim();
	return trimmed === "" ? [chip, " "] : [chip, ` ${trimmed} `];
}

/** The note Queue note adds to the draft: the quote, what was typed about it, and room for the next one. */
export function noteOf(text: string, note: string): string {
	return quoted(text) + (note.trim() === "" ? "" : `${note.trim()}\n\n`);
}

export type Box = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
export type Size = { readonly width: number; readonly height: number };

/** The space kept to the edges of what is visible. */
export const MARGIN = 8;

/**
 * Where the bar's top left corner goes: centred right below the selection (`lines`: its boxes, top to bottom), above it
 * where there is no room below, and always inside `view`. It stays inside its `pane` too, where the pane is wide enough.
 */
export function place(lines: readonly Box[], bar: Size, pane: Box, view: Box, gap: number): { left: number; top: number } {
	const first = lines[0]!;
	const last = lines.at(-1)!;
	const left = Math.min(...lines.map((line) => line.left));
	const right = Math.max(...lines.map((line) => line.right));
	const inPane = { left: Math.max(pane.left, view.left), right: Math.min(pane.right, view.right) };
	const across = inPane.right - inPane.left >= bar.width + 2 * MARGIN ? inPane : view;
	const below = last.bottom + gap;
	const above = first.top - gap - bar.height;
	const fits = below + bar.height <= view.bottom - MARGIN;
	return {
		left: clamp((left + right - bar.width) / 2, across.left + MARGIN, across.right - MARGIN - bar.width),
		top: clamp(!fits && above >= view.top + MARGIN ? above : below, view.top + MARGIN, view.bottom - MARGIN - bar.height),
	};
}

/** `value` between `min` and `max`; `min` where they cross. */
function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(value, max));
}
