// ruddir-composer-qol: High-leverage single-conversation QoL features in Pi Roam:
// 1. Live prompt-cache hit meter pill in the composer footer (desktop + iPhone widths).
// 2. Ctrl+S / Cmd+Shift+S (and mobile tap pill) draft stash & restore.
// 3. Cmd/Ctrl+Shift+F (and compact footer button) in-chat search + per-conversation bookmarks.

import "./qol.css";
import { arr, defineFacet, num, obj, type SessionId, str } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { Popover, useHeld, usePageSlot, usePopup } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { composerQolPlugin } from "./plugin.ts";
import {
	aggregateLedgerUsage,
	type CacheStats,
	computeCacheStats,
	type EntryLike,
	extractLastTurnUsage,
	formatExactTokens,
	formatHitRate,
	formatMeterTitle,
	formatTokens,
	type UsageLedgerLike,
} from "./cache-meter.ts";
import {
	clearStash,
	type DraftStashEntry,
	type DraftStashMap,
	previewStash,
	restoreDraft,
	shouldStashShortcut,
	stashDraft,
	stashKey,
} from "./draft-stash.ts";
import {
	type BookmarkEntry,
	bookmarkStorageKey,
	entryIdFromAnchor,
	isBookmarked,
	loadBookmarksFromStorage,
	type MessageRole,
	removeBookmark,
	saveBookmarksToStorage,
	type SearchableMessage,
	searchMessages,
	shouldSearchShortcut,
	stepMatchIndex,
	toggleBookmark,
	truncateText,
} from "./search-bookmarks.ts";

const web = composerQolPlugin;

const VIEW_READ = ["view"] as const;

type StoredStashItem = {
	readonly key: string;
	readonly text: string;
	readonly stashedAt: number;
};

const StashSlot = web.pageSlot<readonly StoredStashItem[]>("stashed-drafts", {
	initial: [],
	stored: {
		version: 1,
		evict: "last",
		schema: arr(obj({ key: str(), text: str(), stashedAt: num() })),
	},
});

function listToMap(items: readonly StoredStashItem[]): DraftStashMap {
	const out: Record<string, DraftStashEntry> = {};
	for (const item of items) {
		out[item.key] = { text: item.text, stashedAt: item.stashedAt };
	}
	return out;
}

function mapToList(map: DraftStashMap): StoredStashItem[] {
	return Object.entries(map).map(([key, entry]) => ({
		key,
		text: entry.text,
		stashedAt: entry.stashedAt,
	}));
}

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "footer", part: web.id("cache-meter"), component: CacheMeterPart });
	composerPart(self, { slot: "footer", part: web.id("draft-stash"), component: DraftStashPart });
	composerPart(self, { slot: "footer", part: web.id("search-nav"), component: SearchNavPart });
});

/* -------------------------------------------------------------------------- */
/* 1. Live prompt-cache hit meter pill (desktop + mobile)                     */
/* -------------------------------------------------------------------------- */

function CacheMeterPart({ where: { session, conversation } }: ComposerButtonProps) {
	if (session === undefined || conversation === undefined) return null;
	return <CacheMeterBadge conversation={conversation} session={session} />;
}

type ViewShape = {
	readonly docs?: Readonly<Record<string, unknown>>;
	readonly entries?: readonly EntryLike[];
};

function CacheMeterBadge({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const hold = useHeld(AgentConversation, { session, conversation }, VIEW_READ);
	const popup = usePopup();
	const [tab, setTab] = useState<"session" | "last">("session");

	const { sessionStats, lastStats } = useMemo(() => {
		if (hold.kind !== "ready") return { sessionStats: null, lastStats: null };
		const view = hold.held.data.view as ViewShape | undefined;
		const ledger = view?.docs?.["pi.usage"] as UsageLedgerLike | undefined;
		const sessionCounts = aggregateLedgerUsage(ledger);
		const computedSession = computeCacheStats(sessionCounts);
		const lastCounts = extractLastTurnUsage(view?.entries);
		const computedLast = lastCounts ? computeCacheStats(lastCounts) : null;
		return { sessionStats: computedSession, lastStats: computedLast };
	}, [hold]);

	if (!sessionStats || sessionStats.totalPrompt === 0) return null;

	const active: CacheStats = tab === "last" && lastStats && lastStats.totalPrompt > 0 ? lastStats : sessionStats;
	const title = formatMeterTitle(sessionStats, lastStats);

	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				aria-label={`Cache hit rate ${formatHitRate(sessionStats.hitRate)}. ${formatTokens(sessionStats.uncached)} uncached, ${formatTokens(sessionStats.cacheRead)} cached`}
				className="qol-cache-pill"
				data-qol-cache-active=""
				data-qol-cache-pill=""
				title={title}
				type="button"
			>
				<span className="qol-cache-desktop-only qol-cache-uncached">{formatTokens(sessionStats.uncached)}</span>
				<span aria-hidden className="qol-cache-desktop-only qol-cache-bolt">
					⚡
				</span>
				<span className="qol-cache-desktop-only qol-cache-cached">{formatTokens(sessionStats.cacheRead)}</span>
				<span className="qol-cache-rate">{formatHitRate(sessionStats.hitRate)}</span>
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="end" side="top" sideOffset={6}>
					<Popover.Popup data-qol-cache-popover="">
						<div className="qol-cache-popover">
							<div className="qol-cache-tabs" role="tablist">
								<button
									aria-pressed={tab === "session"}
									className="qol-cache-tab"
									onClick={() => setTab("session")}
									type="button"
								>
									Session
								</button>
								<button
									aria-pressed={tab === "last"}
									className="qol-cache-tab"
									disabled={!lastStats}
									onClick={() => setTab("last")}
									type="button"
								>
									Last turn
								</button>
							</div>
							<div className="qol-cache-head">
								<h3 className="qol-cache-title">{tab === "last" && lastStats ? "Last turn cache" : "Session cache"}</h3>
								<span className="qol-cache-big">{formatHitRate(active.hitRate)}</span>
							</div>
							<dl className="qol-cache-rows">
								<div className="qol-cache-row">
									<dt>Read from cache</dt>
									<dd title={formatExactTokens(active.cacheRead)}>{formatTokens(active.cacheRead)}</dd>
								</div>
								<div className="qol-cache-row">
									<dt>Written to cache</dt>
									<dd title={formatExactTokens(active.cacheWrite)}>{formatTokens(active.cacheWrite)}</dd>
								</div>
								<div className="qol-cache-row">
									<dt>Uncached input</dt>
									<dd title={formatExactTokens(active.input)}>{formatTokens(active.input)}</dd>
								</div>
								<div className="qol-cache-row">
									<dt>Total prompt</dt>
									<dd title={formatExactTokens(active.totalPrompt)}>{formatTokens(active.totalPrompt)}</dd>
								</div>
								<div className="qol-cache-row">
									<dt>Output tokens</dt>
									<dd title={formatExactTokens(active.output)}>{formatTokens(active.output)}</dd>
								</div>
							</dl>
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/* -------------------------------------------------------------------------- */
/* 2. Ctrl+S / Cmd+Shift+S + tap draft stash & restore                        */
/* -------------------------------------------------------------------------- */

function getComposerRoot(anchor: HTMLElement | null): HTMLElement | null {
	return anchor?.closest<HTMLElement>("[data-composer]") ?? null;
}

function getComposerEditor(root: HTMLElement | null): HTMLElement | HTMLTextAreaElement | null {
	if (!root) return null;
	return root.querySelector<HTMLElement | HTMLTextAreaElement>(
		"[data-composer-field] [contenteditable='true'], [data-composer-field] textarea",
	);
}

function readEditorText(editor: HTMLElement | HTMLTextAreaElement | null): string {
	if (!editor) return "";
	if (editor instanceof HTMLTextAreaElement) return editor.value;
	return (editor.innerText ?? editor.textContent ?? "").replace(/\u00a0/g, " ");
}

function clearEditor(editor: HTMLElement | HTMLTextAreaElement | null): void {
	if (!editor) return;
	if (editor instanceof HTMLTextAreaElement) {
		const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
		if (setter) setter.call(editor, "");
		else editor.value = "";
		editor.dispatchEvent(new Event("input", { bubbles: true }));
		return;
	}
	editor.focus();
	const selection = window.getSelection();
	if (selection) {
		const range = document.createRange();
		range.selectNodeContents(editor);
		selection.removeAllRanges();
		selection.addRange(range);
	}
	document.execCommand("delete", false);
}

function DraftStashPart({ where: { session, conversation }, insert, focus }: ComposerButtonProps) {
	if (session === undefined || conversation === undefined) return null;
	return <DraftStashControl conversation={conversation} focus={focus} insert={insert} session={session} />;
}

function DraftStashControl({
	session,
	conversation,
	insert,
	focus,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly insert: ComposerButtonProps["insert"];
	readonly focus: ComposerButtonProps["focus"];
}) {
	const anchorRef = useRef<HTMLSpanElement>(null);
	const [stored, setStored] = usePageSlot(StashSlot);
	const [hasDraft, setHasDraft] = useState(false);

	const key = stashKey(session, conversation);
	const map = useMemo(() => listToMap(stored), [stored]);
	const stashed = map[key];

	const syncHasDraft = useCallback(() => {
		const editor = getComposerEditor(getComposerRoot(anchorRef.current));
		setHasDraft(readEditorText(editor).trim().length > 0);
	}, []);

	const handleStashOrRestore = useCallback(() => {
		const root = getComposerRoot(anchorRef.current);
		const editor = getComposerEditor(root);
		const currentText = readEditorText(editor);

		if (currentText.trim().length > 0) {
			const res = stashDraft(map, key, currentText);
			if (res.action === "stashed") {
				setStored(mapToList(res.nextMap));
				clearEditor(editor);
				setHasDraft(false);
				focus();
			}
			return;
		}

		if (stashed) {
			const res = restoreDraft(map, key, currentText);
			if (res.action !== "noop" && res.restoredText !== null) {
				setStored(mapToList(res.nextMap));
				insert(res.restoredText);
				setHasDraft(true);
				focus();
			}
		}
	}, [focus, insert, key, map, setStored, stashed]);

	const handleRestoreClick = useCallback(() => {
		if (!stashed) return;
		const root = getComposerRoot(anchorRef.current);
		const editor = getComposerEditor(root);
		const currentText = readEditorText(editor);
		const res = restoreDraft(map, key, currentText);
		if (res.action === "noop" || res.restoredText === null) return;
		setStored(mapToList(res.nextMap));
		if (res.action === "swapped") {
			clearEditor(editor);
		}
		insert(res.restoredText);
		setHasDraft(true);
		focus();
	}, [focus, insert, key, map, setStored, stashed]);

	const handleClearClick = useCallback(() => {
		setStored(mapToList(clearStash(map, key)));
		focus();
	}, [focus, key, map, setStored]);

	useEffect(() => {
		const root = getComposerRoot(anchorRef.current);
		if (!root) return;

		syncHasDraft();

		const onKeyDown = (event: KeyboardEvent) => {
			if (!shouldStashShortcut(event)) return;
			event.preventDefault();
			event.stopPropagation();
			handleStashOrRestore();
		};

		const onInput = () => syncHasDraft();

		root.addEventListener("keydown", onKeyDown, true);
		root.addEventListener("input", onInput, true);
		root.addEventListener("keyup", onInput, true);
		return () => {
			root.removeEventListener("keydown", onKeyDown, true);
			root.removeEventListener("input", onInput, true);
			root.removeEventListener("keyup", onInput, true);
		};
	}, [handleStashOrRestore, syncHasDraft]);

	const showStashButton = !stashed && hasDraft;
	const showRestorePill = Boolean(stashed);

	return (
		<span className="qol-stash-wrap" ref={anchorRef}>
			{showRestorePill && stashed ? (
				<>
					<button
						aria-label={`Restore stashed draft: ${previewStash(stashed.text, 60)}`}
						className="qol-stash-pill"
						data-qol-stash-pill=""
						data-qol-stash-state="saved"
						onClick={handleRestoreClick}
						title={
							hasDraft
								? `Swap current draft with stashed:\n${stashed.text}`
								: `Restore stashed draft (Ctrl+S / Cmd+Shift+S):\n${stashed.text}`
						}
						type="button"
					>
						<span>{hasDraft ? "Swap" : "Restore"}</span>
						<span className="qol-stash-preview">“{previewStash(stashed.text, 24)}”</span>
					</button>
					<button
						aria-label="Discard stashed draft"
						className="qol-stash-clear"
						onClick={handleClearClick}
						title="Discard stashed draft"
						type="button"
					>
						×
					</button>
				</>
			) : showStashButton ? (
				<button
					aria-label="Stash draft (Ctrl+S / Cmd+Shift+S)"
					className="qol-stash-pill"
					data-qol-stash-pill=""
					data-qol-stash-state="ready"
					onClick={handleStashOrRestore}
					title="Stash draft for a quick side question (Ctrl+S / Cmd+Shift+S)"
					type="button"
				>
					Stash
				</button>
			) : null}
		</span>
	);
}

/* -------------------------------------------------------------------------- */
/* 3. Cmd/Ctrl+Shift+F + footer button: in-chat search & bookmarks            */
/* -------------------------------------------------------------------------- */

const PANE_SELECTOR = "[data-attach-drop]";
const SCROLLER_SELECTOR = "[data-transcript-scroller]";
const ENTRY_ROW_SELECTOR = '[data-row-key][data-scroll-anchor^="entry:"]';
const USER_MESSAGE_SELECTOR = "[data-transcript-user]";
const ANSWER_MESSAGE_SELECTOR = "[data-transcript-answer]";
const JUMP_HIGHLIGHT_ATTR = "data-qol-jump-highlight";
const JUMP_HIGHLIGHT_MS = 1600;
const RECENT_MESSAGES_LIMIT = 20;

function cssEscape(value: string): string {
	if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(value);
	return value.replace(/["\\]/g, "\\$&");
}

function getPaneRoot(anchor: HTMLElement | null): HTMLElement | null {
	return anchor?.closest<HTMLElement>(PANE_SELECTOR) ?? null;
}

function getScroller(pane: HTMLElement | null): HTMLElement | null {
	return pane?.querySelector<HTMLElement>(SCROLLER_SELECTOR) ?? null;
}

function isFirstVisiblePane(pane: HTMLElement): boolean {
	for (const candidate of document.querySelectorAll<HTMLElement>(PANE_SELECTOR)) {
		if (candidate.clientHeight > 0 && candidate.isConnected) {
			return candidate === pane;
		}
	}
	return false;
}

function scanLoadedMessages(pane: HTMLElement | null): SearchableMessage[] {
	const root = getScroller(pane) ?? pane;
	if (!root) return [];
	const rows = root.querySelectorAll<HTMLElement>(ENTRY_ROW_SELECTOR);
	const out: SearchableMessage[] = [];
	for (const row of rows) {
		const anchor = row.dataset.scrollAnchor;
		const entryId = entryIdFromAnchor(anchor);
		if (!anchor || entryId === null) continue;
		const userEl = row.querySelector(USER_MESSAGE_SELECTOR);
		const answerEl = userEl ? null : row.querySelector(ANSWER_MESSAGE_SELECTOR);
		const msgEl = userEl ?? answerEl;
		if (!msgEl) continue;
		const text = (msgEl.textContent ?? "").trim();
		if (!text) continue;
		const role: MessageRole = userEl ? "user" : "assistant";
		out.push({ anchor, entryId, role, text });
	}
	return out;
}

function getBrowserStorage(): Storage | null {
	try {
		return typeof window !== "undefined" ? window.localStorage : null;
	} catch {
		return null;
	}
}

function SearchNavPart({ where: { session, conversation } }: ComposerButtonProps) {
	if (session === undefined || conversation === undefined) return null;
	return <SearchNavControl conversation={conversation} key={`${session}/${conversation}`} session={session} />;
}

function SearchNavControl({
	session,
	conversation,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const anchorRef = useRef<HTMLSpanElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const highlightRef = useRef<{ row: HTMLElement | null; timer: number }>({ row: null, timer: 0 });
	const popup = usePopup();

	const storageKey = bookmarkStorageKey(session, conversation);
	const [tab, setTab] = useState<"search" | "bookmarks">("search");
	const [query, setQuery] = useState("");
	const [activeIndex, setActiveIndex] = useState(-1);
	const [loadedMessages, setLoadedMessages] = useState<readonly SearchableMessage[]>([]);
	const [bookmarks, setBookmarks] = useState<readonly BookmarkEntry[]>(() =>
		loadBookmarksFromStorage(getBrowserStorage(), storageKey),
	);

	// Reload bookmarks if storageKey changes (defensive even with key prop).
	useEffect(() => {
		setBookmarks(loadBookmarksFromStorage(getBrowserStorage(), storageKey));
	}, [storageKey]);

	const refreshMessages = useCallback(() => {
		const pane = getPaneRoot(anchorRef.current);
		setLoadedMessages(scanLoadedMessages(pane));
	}, []);

	// Scan transcript rows whenever the popover opens.
	useEffect(() => {
		if (!popup.open) return;
		refreshMessages();
		if (tab === "search") {
			const frame = requestAnimationFrame(() => inputRef.current?.focus());
			return () => cancelAnimationFrame(frame);
		}
	}, [popup.open, refreshMessages, tab]);

	// Clean up highlight timer on unmount.
	useEffect(() => {
		return () => {
			if (highlightRef.current.timer) clearTimeout(highlightRef.current.timer);
			highlightRef.current.row?.removeAttribute(JUMP_HIGHLIGHT_ATTR);
		};
	}, []);

	const jumpToAnchor = useCallback((anchor: string): boolean => {
		const pane = getPaneRoot(anchorRef.current);
		const scroller = getScroller(pane);
		if (!scroller || scroller.clientHeight === 0) return false;
		const row = scroller.querySelector<HTMLElement>(`[data-scroll-anchor="${cssEscape(anchor)}"]`);
		if (!row) return false;

		row.scrollIntoView({ block: "center", behavior: "smooth" });

		if (highlightRef.current.timer) {
			clearTimeout(highlightRef.current.timer);
		}
		highlightRef.current.row?.removeAttribute(JUMP_HIGHLIGHT_ATTR);
		row.setAttribute(JUMP_HIGHLIGHT_ATTR, "");
		const timer = window.setTimeout(() => {
			row.removeAttribute(JUMP_HIGHLIGHT_ATTR);
			if (highlightRef.current.row === row) {
				highlightRef.current.row = null;
				highlightRef.current.timer = 0;
			}
		}, JUMP_HIGHLIGHT_MS);
		highlightRef.current = { row, timer };
		return true;
	}, []);

	const matches = useMemo(() => searchMessages(loadedMessages, query), [loadedMessages, query]);

	// Reset active match index whenever the query or match count changes.
	useEffect(() => {
		if (!query.trim() || matches.length === 0) {
			setActiveIndex(-1);
		} else {
			setActiveIndex((prev) => (prev >= 0 && prev < matches.length ? prev : 0));
		}
	}, [query, matches.length]);

	const loadedAnchorSet = useMemo(() => new Set(loadedMessages.map((m) => m.anchor)), [loadedMessages]);

	const recentMessages = useMemo(() => {
		const slice = loadedMessages.slice(-RECENT_MESSAGES_LIMIT);
		return [...slice].reverse();
	}, [loadedMessages]);

	const handleStepMatch = useCallback(
		(delta: number) => {
			if (matches.length === 0) return;
			const nextIdx = stepMatchIndex(activeIndex, matches.length, delta);
			setActiveIndex(nextIdx);
			const target = matches[nextIdx];
			if (target) jumpToAnchor(target.anchor);
		},
		[activeIndex, jumpToAnchor, matches],
	);

	const handleToggleBookmark = useCallback(
		(item: { readonly anchor: string; readonly entryId: number; readonly role: MessageRole; readonly snippet: string }) => {
			setBookmarks((prev) => {
				const res = toggleBookmark(prev, item);
				saveBookmarksToStorage(getBrowserStorage(), storageKey, res.next);
				return res.next;
			});
		},
		[storageKey],
	);

	const handleRemoveBookmark = useCallback(
		(anchor: string) => {
			setBookmarks((prev) => {
				const next = removeBookmark(prev, anchor);
				if (next !== prev) saveBookmarksToStorage(getBrowserStorage(), storageKey, next);
				return next;
			});
		},
		[storageKey],
	);

	// Global Cmd/Ctrl+Shift+F shortcut (scoped to this pane so splits don't collide).
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (!shouldSearchShortcut(event)) return;
			const pane = getPaneRoot(anchorRef.current);
			if (!pane || pane.clientHeight === 0) return;
			const target = event.target;
			if (target instanceof Node) {
				const targetPane = target instanceof Element ? target.closest(PANE_SELECTOR) : null;
				if (targetPane && targetPane !== pane) return;
				if (!targetPane && !isFirstVisiblePane(pane)) return;
			} else if (!isFirstVisiblePane(pane)) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			setTab("search");
			popup.onOpenChange(true);
			refreshMessages();
			requestAnimationFrame(() => inputRef.current?.focus());
		};

		document.addEventListener("keydown", onKeyDown, true);
		return () => document.removeEventListener("keydown", onKeyDown, true);
	}, [popup, refreshMessages]);

	const hasQuery = query.trim().length > 0;
	const matchLabel = hasQuery ? `${matches.length === 0 ? 0 : activeIndex + 1} / ${matches.length}` : "";

	return (
		<span className="qol-search-wrap" ref={anchorRef}>
			<Popover.Root popup={popup}>
				<Popover.Trigger
					aria-label={
						bookmarks.length > 0
							? `Search messages and ${bookmarks.length} bookmarks`
							: "Search messages and bookmarks"
					}
					className="qol-search-pill"
					data-qol-search-pill=""
					title="Search & bookmarks (Cmd/Ctrl+Shift+F)"
					type="button"
				>
					<svg
						aria-hidden="true"
						className="qol-search-icon"
						fill="none"
						height="12"
						stroke="currentColor"
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth="2"
						viewBox="0 0 24 24"
						width="12"
					>
						<circle cx="11" cy="11" r="7" />
						<line x1="20" x2="16.2" y1="20" y2="16.2" />
					</svg>
					{bookmarks.length > 0 ? <span className="qol-search-bm-count">★ {bookmarks.length}</span> : null}
				</Popover.Trigger>
				<Popover.Portal>
					<Popover.Positioner align="end" side="top" sideOffset={6}>
						<Popover.Popup data-qol-search-popover="">
							<div className="qol-search-popover">
								<div className="qol-search-tabs" role="tablist">
									<button
										aria-selected={tab === "search"}
										className="qol-search-tab"
										onClick={() => setTab("search")}
										role="tab"
										type="button"
									>
										Search
									</button>
									<button
										aria-selected={tab === "bookmarks"}
										className="qol-search-tab"
										onClick={() => setTab("bookmarks")}
										role="tab"
										type="button"
									>
										Bookmarks{bookmarks.length > 0 ? ` (${bookmarks.length})` : ""}
									</button>
								</div>

								{tab === "search" ? (
									<div className="qol-search-body">
										<div className="qol-search-bar">
											<input
												aria-label="Search loaded messages"
												className="qol-search-input"
												data-qol-search-input=""
												onChange={(e) => {
													refreshMessages();
													setQuery(e.target.value);
												}}
												onKeyDown={(e) => {
													if (e.key === "Enter") {
														e.preventDefault();
														handleStepMatch(e.shiftKey ? -1 : 1);
													} else if (e.key === "ArrowDown") {
														e.preventDefault();
														handleStepMatch(1);
													} else if (e.key === "ArrowUp") {
														e.preventDefault();
														handleStepMatch(-1);
													}
												}}
												placeholder="Search loaded messages…"
												ref={inputRef}
												type="search"
												value={query}
											/>
											{hasQuery ? (
												<span className="qol-search-counter" data-qol-search-counter="">
													{matchLabel}
												</span>
											) : null}
											<button
												aria-label="Previous match"
												className="qol-search-step"
												disabled={matches.length === 0}
												onClick={() => handleStepMatch(-1)}
												title="Previous match (Shift+Enter / ↑)"
												type="button"
											>
												↑
											</button>
											<button
												aria-label="Next match"
												className="qol-search-step"
												disabled={matches.length === 0}
												onClick={() => handleStepMatch(1)}
												title="Next match (Enter / ↓)"
												type="button"
											>
												↓
											</button>
										</div>

										<div className="qol-search-list" role="list">
											{hasQuery ? (
												matches.length === 0 ? (
													<p className="qol-search-empty">No matches in loaded messages.</p>
												) : (
													matches.map((match, idx) => {
														const starred = isBookmarked(bookmarks, match.anchor);
														const before = match.snippet.slice(0, match.highlightStart);
														const hit = match.snippet.slice(match.highlightStart, match.highlightEnd);
														const after = match.snippet.slice(match.highlightEnd);
														return (
															<div
																className="qol-search-item"
																data-active={idx === activeIndex ? "" : undefined}
																key={match.anchor}
																role="listitem"
															>
																<button
																	className="qol-search-item-jump"
																	onClick={() => {
																		setActiveIndex(idx);
																		jumpToAnchor(match.anchor);
																	}}
																	type="button"
																>
																	<span className="qol-search-item-meta">
																		<span>{match.role === "user" ? "You" : "Assistant"}</span>
																		<span>#{match.entryId}</span>
																	</span>
																	<span className="qol-search-item-snippet">
																		{before}
																		<mark className="qol-search-mark">{hit}</mark>
																		{after}
																	</span>
																</button>
																<button
																	aria-label={starred ? "Remove bookmark" : "Bookmark message"}
																	aria-pressed={starred}
																	className="qol-search-star"
																	data-starred={starred ? "" : undefined}
																	onClick={() =>
																		handleToggleBookmark({
																			anchor: match.anchor,
																			entryId: match.entryId,
																			role: match.role,
																			snippet: match.text,
																		})
																	}
																	title={starred ? "Remove bookmark" : "Bookmark message"}
																	type="button"
																>
																	{starred ? "★" : "☆"}
																</button>
															</div>
														);
													})
												)
											) : recentMessages.length === 0 ? (
												<p className="qol-search-empty">No messages loaded yet.</p>
											) : (
												<>
													<div className="qol-search-hint">Recent messages — tap ★ to bookmark</div>
													{recentMessages.map((msg) => {
														const starred = isBookmarked(bookmarks, msg.anchor);
														return (
															<div className="qol-search-item" key={msg.anchor} role="listitem">
																<button
																	className="qol-search-item-jump"
																	onClick={() => jumpToAnchor(msg.anchor)}
																	type="button"
																>
																	<span className="qol-search-item-meta">
																		<span>{msg.role === "user" ? "You" : "Assistant"}</span>
																		<span>#{msg.entryId}</span>
																	</span>
																	<span className="qol-search-item-snippet">
																		{truncateText(msg.text, 100)}
																	</span>
																</button>
																<button
																	aria-label={starred ? "Remove bookmark" : "Bookmark message"}
																	aria-pressed={starred}
																	className="qol-search-star"
																	data-starred={starred ? "" : undefined}
																	onClick={() =>
																		handleToggleBookmark({
																			anchor: msg.anchor,
																			entryId: msg.entryId,
																			role: msg.role,
																			snippet: msg.text,
																		})
																	}
																	title={starred ? "Remove bookmark" : "Bookmark message"}
																	type="button"
																>
																	{starred ? "★" : "☆"}
																</button>
															</div>
														);
													})}
												</>
											)}
										</div>
									</div>
								) : (
									<div className="qol-search-list" role="list">
										{bookmarks.length === 0 ? (
											<p className="qol-search-empty">
												No bookmarks yet. Star a message from Search to jump back anytime.
											</p>
										) : (
											bookmarks.map((bm) => {
												const loaded = loadedAnchorSet.has(bm.anchor);
												return (
													<div
														className="qol-search-item"
														data-loaded={loaded ? "" : undefined}
														key={bm.anchor}
														role="listitem"
													>
														<button
															className="qol-search-item-jump"
															disabled={!loaded}
															onClick={() => jumpToAnchor(bm.anchor)}
															title={loaded ? "Jump to message" : "Not in loaded view — scroll up to load"}
															type="button"
														>
															<span className="qol-search-item-meta">
																<span>{bm.role === "user" ? "You" : "Assistant"}</span>
																<span>#{bm.entryId}</span>
																{!loaded ? <span className="qol-search-unloaded">Not loaded</span> : null}
															</span>
															<span className="qol-search-item-snippet">{bm.snippet}</span>
														</button>
														<button
															aria-label="Remove bookmark"
															className="qol-search-star"
															data-starred=""
															onClick={() => handleRemoveBookmark(bm.anchor)}
															title="Remove bookmark"
															type="button"
														>
															×
														</button>
													</div>
												);
											})
										)}
									</div>
								)}
							</div>
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
		</span>
	);
}
