// Pure in-chat search & bookmark helpers for ruddir-composer-qol.
// Zero runtime imports so plain `node --test` loads it directly.

export type MessageRole = "user" | "assistant";

export type SearchableMessage = {
	readonly anchor: string;
	readonly entryId: number;
	readonly role: MessageRole;
	readonly text: string;
};

export type SearchMatch = {
	readonly anchor: string;
	readonly entryId: number;
	readonly role: MessageRole;
	readonly text: string;
	/** Start offset of the first case-insensitive match inside `text`. */
	readonly matchIndex: number;
	readonly matchLength: number;
	/** Short single-line preview around the match. */
	readonly snippet: string;
	/** Highlight range within `snippet` (end exclusive). */
	readonly highlightStart: number;
	readonly highlightEnd: number;
};

export type BookmarkEntry = {
	readonly anchor: string;
	readonly entryId: number;
	readonly role: MessageRole;
	readonly snippet: string;
	readonly createdAt: number;
};

export type KeyEventLike = {
	readonly key: string;
	readonly ctrlKey: boolean;
	readonly metaKey: boolean;
	readonly shiftKey: boolean;
	readonly altKey: boolean;
	readonly isComposing?: boolean;
};

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

export const MAX_BOOKMARKS_PER_CONVERSATION = 100;
const BOOKMARK_STORAGE_PREFIX = "ruddir.qol.bookmarks:v1:";

/** Storage key scoped to a single session + conversation. */
export function bookmarkStorageKey(session: string, conversation: string): string {
	return `${BOOKMARK_STORAGE_PREFIX}${session}/${conversation}`;
}

/** Parses a numeric entry ID from a Pi Roam scroll anchor (`entry:42` -> `42`). */
export function entryIdFromAnchor(anchor: string | null | undefined): number | null {
	const match = /^entry:([1-9]\d*)$/.exec(anchor ?? "");
	if (!match) return null;
	const id = Number(match[1]);
	return Number.isSafeInteger(id) ? id : null;
}

/**
 * Matches `Cmd+Shift+F` (macOS) or `Ctrl+Shift+F` (desktop/Linux).
 * Never hijacks plain browser `Cmd+F` / `Ctrl+F`.
 */
export function shouldSearchShortcut(event: KeyEventLike): boolean {
	if (event.isComposing) return false;
	if (event.altKey) return false;
	if (!event.shiftKey) return false;
	if (!(event.ctrlKey || event.metaKey)) return false;
	return event.key.toLowerCase() === "f";
}

/** Collapses internal whitespace to single spaces for compact previews. */
export function normalizeText(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

/** Truncates text to at most `maxLen` characters with a trailing ellipsis. */
export function truncateText(text: string, maxLen = 110): string {
	const clean = normalizeText(text);
	if (clean.length <= maxLen) return clean;
	if (maxLen <= 1) return "…";
	return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

/** Builds a single-line snippet centered around `[matchIndex, matchIndex + matchLength)`. */
export function buildSnippet(
	text: string,
	matchIndex: number,
	matchLength: number,
	radius = 44,
): { readonly snippet: string; readonly highlightStart: number; readonly highlightEnd: number } {
	const rawStart = Math.max(0, matchIndex - radius);
	const rawEnd = Math.min(text.length, matchIndex + matchLength + radius);

	const prefix = rawStart > 0 ? "…" : "";
	const suffix = rawEnd < text.length ? "…" : "";

	const beforeRaw = text.slice(rawStart, matchIndex).replace(/\s+/g, " ");
	const hitRaw = text.slice(matchIndex, matchIndex + matchLength).replace(/\s+/g, " ");
	const afterRaw = text.slice(matchIndex + matchLength, rawEnd).replace(/\s+/g, " ");

	const before = rawStart === 0 ? beforeRaw.trimStart() : beforeRaw;
	const after = rawEnd === text.length ? afterRaw.trimEnd() : afterRaw;

	const snippet = `${prefix}${before}${hitRaw}${after}${suffix}`;
	const highlightStart = prefix.length + before.length;
	const highlightEnd = highlightStart + hitRaw.length;
	return { snippet, highlightStart, highlightEnd };
}

/** Case-insensitive substring search across loaded messages in transcript order. */
export function searchMessages(messages: readonly SearchableMessage[], query: string): SearchMatch[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return [];

	const matches: SearchMatch[] = [];
	for (const msg of messages) {
		const haystack = msg.text.toLowerCase();
		const matchIndex = haystack.indexOf(needle);
		if (matchIndex === -1) continue;
		const { snippet, highlightStart, highlightEnd } = buildSnippet(msg.text, matchIndex, needle.length);
		matches.push({
			anchor: msg.anchor,
			entryId: msg.entryId,
			role: msg.role,
			text: msg.text,
			matchIndex,
			matchLength: needle.length,
			snippet,
			highlightStart,
			highlightEnd,
		});
	}
	return matches;
}

/** Wraps match navigation index forward/backward (`-1` when list is empty). */
export function stepMatchIndex(current: number, total: number, delta: number): number {
	if (total <= 0) return -1;
	if (current < 0 || current >= total) {
		return delta >= 0 ? 0 : total - 1;
	}
	return (current + delta + total) % total;
}

/** Returns whether an anchor is currently bookmarked. */
export function isBookmarked(bookmarks: readonly BookmarkEntry[], anchor: string): boolean {
	return bookmarks.some((b) => b.anchor === anchor);
}

/**
 * Adds a bookmark (newest first, capped at `max`) or removes it if already present.
 */
export function toggleBookmark(
	bookmarks: readonly BookmarkEntry[],
	item: Omit<BookmarkEntry, "createdAt">,
	now: number = Date.now(),
	max: number = MAX_BOOKMARKS_PER_CONVERSATION,
): { readonly action: "added" | "removed"; readonly next: BookmarkEntry[] } {
	if (isBookmarked(bookmarks, item.anchor)) {
		return {
			action: "removed",
			next: bookmarks.filter((b) => b.anchor !== item.anchor),
		};
	}
	const entry: BookmarkEntry = {
		anchor: item.anchor,
		entryId: item.entryId,
		role: item.role,
		snippet: truncateText(item.snippet, 120),
		createdAt: now,
	};
	const cap = Math.max(1, max);
	const next = [entry, ...bookmarks.filter((b) => b.anchor !== item.anchor)].slice(0, cap);
	return { action: "added", next };
}

/** Removes a bookmark by anchor, returning the original array if absent. */
export function removeBookmark(bookmarks: readonly BookmarkEntry[], anchor: string): readonly BookmarkEntry[] {
	const next = bookmarks.filter((b) => b.anchor !== anchor);
	return next.length === bookmarks.length ? bookmarks : next;
}

/** Defensively parses and validates stored bookmark JSON. */
export function parseStoredBookmarks(
	raw: string | null | undefined,
	max: number = MAX_BOOKMARKS_PER_CONVERSATION,
): BookmarkEntry[] {
	if (!raw) return [];
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];

	const seen = new Set<string>();
	const out: BookmarkEntry[] = [];
	const cap = Math.max(1, max);

	for (const item of parsed) {
		if (!item || typeof item !== "object") continue;
		const rec = item as Partial<BookmarkEntry>;
		if (typeof rec.anchor !== "string" || !rec.anchor) continue;
		if (seen.has(rec.anchor)) continue;
		const entryId = typeof rec.entryId === "number" && Number.isSafeInteger(rec.entryId)
			? rec.entryId
			: entryIdFromAnchor(rec.anchor);
		if (entryId === null) continue;
		const role: MessageRole = rec.role === "user" ? "user" : "assistant";
		const snippet = typeof rec.snippet === "string" ? truncateText(rec.snippet, 120) : "";
		const createdAt = typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt) ? rec.createdAt : 0;
		seen.add(rec.anchor);
		out.push({ anchor: rec.anchor, entryId, role, snippet, createdAt });
		if (out.length >= cap) break;
	}
	return out;
}

/** Serializes bookmarks with cap applied. */
export function serializeStoredBookmarks(
	bookmarks: readonly BookmarkEntry[],
	max: number = MAX_BOOKMARKS_PER_CONVERSATION,
): string {
	return JSON.stringify(bookmarks.slice(0, Math.max(1, max)));
}

/** Loads bookmarks safely from `localStorage` (returns `[]` on failure). */
export function loadBookmarksFromStorage(
	storage: StorageLike | null | undefined,
	key: string,
	max: number = MAX_BOOKMARKS_PER_CONVERSATION,
): BookmarkEntry[] {
	if (!storage) return [];
	try {
		return parseStoredBookmarks(storage.getItem(key), max);
	} catch {
		return [];
	}
}

/** Saves bookmarks safely to `localStorage` (returns `false` on failure). */
export function saveBookmarksToStorage(
	storage: StorageLike | null | undefined,
	key: string,
	bookmarks: readonly BookmarkEntry[],
	max: number = MAX_BOOKMARKS_PER_CONVERSATION,
): boolean {
	if (!storage) return false;
	try {
		storage.setItem(key, serializeStoredBookmarks(bookmarks, max));
		return true;
	} catch {
		return false;
	}
}
