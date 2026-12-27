// Pure draft stash / restore state machine and shortcut matcher for ruddir-composer-qol.

export type DraftStashEntry = {
	readonly text: string;
	readonly stashedAt: number;
};

export type DraftStashMap = Readonly<Record<string, DraftStashEntry>>;

export type KeyEventLike = {
	readonly key: string;
	readonly ctrlKey: boolean;
	readonly metaKey: boolean;
	readonly shiftKey: boolean;
	readonly altKey: boolean;
	readonly isComposing?: boolean;
};

export type StashResult = {
	readonly nextMap: DraftStashMap;
	readonly action: "stashed" | "noop";
	readonly stashedText: string | null;
};

export type RestoreResult = {
	readonly nextMap: DraftStashMap;
	readonly action: "restored" | "swapped" | "noop";
	readonly restoredText: string | null;
};

/** Stable per-conversation key for stashed drafts. */
export function stashKey(session: string, conversation: string): string {
	return `${session}/${conversation}`;
}

/**
 * Matches draft-stash shortcut without hijacking macOS Cmd+S:
 * - Windows/Linux/Desktop: `Ctrl+S` (no Shift/Alt/Meta)
 * - macOS-safe alternative: `Cmd+Shift+S` (no Ctrl/Alt)
 */
export function shouldStashShortcut(event: KeyEventLike): boolean {
	if (event.isComposing) return false;
	if (event.key.toLowerCase() !== "s") return false;
	if (event.altKey) return false;
	// Ctrl+S (Windows/Linux or explicit Ctrl on Mac)
	if (event.ctrlKey && !event.metaKey && !event.shiftKey) return true;
	// Cmd+Shift+S (macOS-friendly, avoids browser Save Page)
	if (event.metaKey && event.shiftKey && !event.ctrlKey) return true;
	return false;
}

/**
 * Stashes `currentText` under `key`.
 * No-op if `currentText` is empty/whitespace-only.
 */
export function stashDraft(
	map: DraftStashMap,
	key: string,
	currentText: string,
	now: number = Date.now(),
): StashResult {
	if (currentText.trim().length === 0) {
		return { nextMap: map, action: "noop", stashedText: null };
	}
	return {
		nextMap: { ...map, [key]: { text: currentText, stashedAt: now } },
		action: "stashed",
		stashedText: currentText,
	};
}

/**
 * Restores the stashed draft for `key`:
 * - If nothing is stashed -> `"noop"`.
 * - If current composer is empty -> restores stashed text and removes stash (`"restored"`).
 * - If current composer has non-empty text -> swaps current text into stash and puts
 *   previously stashed text into the composer (`"swapped"`), so no text is ever lost.
 */
export function restoreDraft(
	map: DraftStashMap,
	key: string,
	currentText: string,
	now: number = Date.now(),
): RestoreResult {
	const existing = map[key];
	if (!existing || existing.text.length === 0) {
		return { nextMap: map, action: "noop", restoredText: null };
	}
	if (currentText.trim().length === 0) {
		const nextMap: Record<string, DraftStashEntry> = { ...map };
		delete nextMap[key];
		return { nextMap, action: "restored", restoredText: existing.text };
	}
	return {
		nextMap: { ...map, [key]: { text: currentText, stashedAt: now } },
		action: "swapped",
		restoredText: existing.text,
	};
}

/** Clears the stashed draft for `key` if present. */
export function clearStash(map: DraftStashMap, key: string): DraftStashMap {
	if (!(key in map)) return map;
	const nextMap: Record<string, DraftStashEntry> = { ...map };
	delete nextMap[key];
	return nextMap;
}

/** Short single-line preview for the mobile/desktop restore pill. */
export function previewStash(text: string, maxLen: number = 36): string {
	const single = text.replace(/\s+/g, " ").trim();
	if (single.length <= maxLen) return single;
	return `${single.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}
