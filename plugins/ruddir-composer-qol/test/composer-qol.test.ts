import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	aggregateLedgerUsage,
	computeCacheStats,
	extractLastTurnUsage,
	formatDesktopMeterLabel,
	formatHitRate,
	formatMeterTitle,
	formatTokens,
} from "../cache-meter.ts";
import {
	clearStash,
	type DraftStashMap,
	previewStash,
	restoreDraft,
	shouldStashShortcut,
	stashDraft,
	stashKey,
} from "../draft-stash.ts";
import {
	bookmarkStorageKey,
	entryIdFromAnchor,
	isBookmarked,
	loadBookmarksFromStorage,
	parseStoredBookmarks,
	removeBookmark,
	saveBookmarksToStorage,
	type SearchableMessage,
	searchMessages,
	shouldSearchShortcut,
	stepMatchIndex,
	toggleBookmark,
} from "../search-bookmarks.ts";

describe("cache-meter", () => {
	it("aggregates model buckets and ignores tool buckets", () => {
		const counts = aggregateLedgerUsage({
			models: {
				"claude-sonnet": { input: 1000, cacheRead: 9000, cacheWrite: 500, output: 300 },
				"gemini-flash": { input: 200, cacheRead: 800, cacheWrite: 0, output: 100 },
			},
			tools: {
				search: { input: 50000, cacheRead: 0, cacheWrite: 0, output: 0 },
			},
		});
		assert.deepEqual(counts, { input: 1200, cacheRead: 9800, cacheWrite: 500, output: 400 });
	});

	it("handles missing or malformed ledger values safely", () => {
		assert.deepEqual(aggregateLedgerUsage(null), { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
		assert.deepEqual(aggregateLedgerUsage({ models: { a: { input: -5, cacheRead: Number.NaN } } }), {
			input: 0,
			cacheRead: 0,
			cacheWrite: 0,
			output: 0,
		});
	});

	it("extracts newest assistant message with prompt tokens", () => {
		const last = extractLastTurnUsage([
			{ model: [{ role: "assistant", usage: { input: 100, cacheRead: 400, cacheWrite: 0, output: 50 } }] },
			{ model: [{ role: "user" }] },
			{ model: [{ role: "assistant", usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } }] },
		]);
		assert.deepEqual(last, { input: 100, cacheRead: 400, cacheWrite: 0, output: 50 });

		const newer = extractLastTurnUsage([
			{ model: [{ role: "assistant", usage: { input: 100, cacheRead: 400, cacheWrite: 0, output: 50 } }] },
			{ model: [{ role: "assistant", usage: { input: 20, cacheRead: 980, cacheWrite: 0, output: 120 } }] },
		]);
		assert.deepEqual(newer, { input: 20, cacheRead: 980, cacheWrite: 0, output: 120 });
		assert.equal(extractLastTurnUsage([]), null);
	});

	it("computes hit rate, uncached, and totalPrompt accurately", () => {
		const stats = computeCacheStats({ input: 500, cacheRead: 9000, cacheWrite: 500, output: 200 });
		assert.equal(stats.uncached, 1000);
		assert.equal(stats.totalPrompt, 10000);
		assert.equal(stats.hitRate, 0.9);

		const empty = computeCacheStats({ input: 0, cacheRead: 0, cacheWrite: 0, output: 50 });
		assert.equal(empty.totalPrompt, 0);
		assert.equal(empty.hitRate, null);
	});

	it("formats token counts, hit rates, desktop labels, and titles", () => {
		assert.equal(formatTokens(0), "0");
		assert.equal(formatTokens(842), "842");
		assert.equal(formatTokens(1000), "1k");
		assert.equal(formatTokens(1250), "1.3k");
		assert.equal(formatTokens(15400), "15k");
		assert.equal(formatTokens(1_670_000), "1.67M");
		assert.equal(formatTokens(12_340_000), "12.3M");

		assert.equal(formatHitRate(null), "–");
		assert.equal(formatHitRate(0.924), "92%");
		assert.equal(formatHitRate(1.5), "100%");

		const session = computeCacheStats({ input: 10_000, cacheRead: 1_670_000, cacheWrite: 5_000, output: 4_000 });
		assert.equal(formatDesktopMeterLabel(session), "⚡ 99%");
		const last = computeCacheStats({ input: 500, cacheRead: 4500, cacheWrite: 0, output: 100 });
		const title = formatMeterTitle(session, last);
		assert.match(title, /15k uncached · 1\.67M cached \(99% hit\)/);
		assert.match(title, /Last turn: 500 uncached · 4\.5k cached \(90% hit\)/);
	});
});

describe("draft-stash", () => {
	it("matches Ctrl+S and Cmd+Shift+S without hijacking Cmd+S", () => {
		assert.equal(
			shouldStashShortcut({ key: "s", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }),
			true,
		);
		assert.equal(
			shouldStashShortcut({ key: "S", ctrlKey: false, metaKey: true, shiftKey: true, altKey: false }),
			true,
		);
		// Do NOT hijack plain macOS Cmd+S
		assert.equal(
			shouldStashShortcut({ key: "s", ctrlKey: false, metaKey: true, shiftKey: false, altKey: false }),
			false,
		);
		// Ignore Ctrl+Shift+S, Ctrl+Alt+S, IME composing, other keys
		assert.equal(
			shouldStashShortcut({ key: "s", ctrlKey: true, metaKey: false, shiftKey: true, altKey: false }),
			false,
		);
		assert.equal(
			shouldStashShortcut({ key: "s", ctrlKey: true, metaKey: false, shiftKey: false, altKey: true }),
			false,
		);
		assert.equal(
			shouldStashShortcut({ key: "s", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, isComposing: true }),
			false,
		);
		assert.equal(
			shouldStashShortcut({ key: "k", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }),
			false,
		);
	});

	it("handles stash, empty-restore, swap-restore, and clear transitions cleanly", () => {
		const key = stashKey("sess-1", "root");
		const initial: DraftStashMap = {};

		// Stashing empty/whitespace is a no-op
		const emptyStash = stashDraft(initial, key, "   \n  ", 100);
		assert.equal(emptyStash.action, "noop");
		assert.equal(emptyStash.nextMap, initial);

		// Stash a real draft
		const stashed = stashDraft(initial, key, "Long draft message", 200);
		assert.equal(stashed.action, "stashed");
		assert.equal(stashed.stashedText, "Long draft message");
		assert.deepEqual(stashed.nextMap[key], { text: "Long draft message", stashedAt: 200 });

		// Restore into empty composer clears stash and returns draft
		const restored = restoreDraft(stashed.nextMap, key, "", 300);
		assert.equal(restored.action, "restored");
		assert.equal(restored.restoredText, "Long draft message");
		assert.equal(key in restored.nextMap, false);

		// Restoring when nothing is stashed is a no-op
		const noopRestore = restoreDraft(restored.nextMap, key, "hello", 400);
		assert.equal(noopRestore.action, "noop");
		assert.equal(noopRestore.restoredText, null);

		// Swap-restore preserves both texts (no data loss!)
		const swapped = restoreDraft(stashed.nextMap, key, "Quick side question", 500);
		assert.equal(swapped.action, "swapped");
		assert.equal(swapped.restoredText, "Long draft message");
		assert.deepEqual(swapped.nextMap[key], { text: "Quick side question", stashedAt: 500 });

		// Clear removes stash entry
		const cleared = clearStash(swapped.nextMap, key);
		assert.equal(key in cleared, false);
		assert.equal(clearStash(cleared, key), cleared);
	});

	it("truncates stash previews nicely on a single line", () => {
		assert.equal(previewStash("  hello\n  world  "), "hello world");
		assert.equal(previewStash("a very long draft message that should be shortened neatly", 20), "a very long draft m…");
	});
});

describe("search-bookmarks", () => {
	const sampleMessages: SearchableMessage[] = [
		{ anchor: "entry:10", entryId: 10, role: "user", text: "Let's finalize the pricing tier for EdgePilot." },
		{
			anchor: "entry:11",
			entryId: 11,
			role: "assistant",
			text: "Agreed. For EdgePilot pricing we can start with a generous free tier and then a pro plan.",
		},
		{ anchor: "entry:15", entryId: 15, role: "user", text: "Sounds good — save that decision." },
		{ anchor: "entry:18", entryId: 18, role: "assistant", text: "Done. Decision logged for pricing." },
	];

	it("matches Cmd/Ctrl+Shift+F without hijacking plain Cmd/Ctrl+F", () => {
		assert.equal(
			shouldSearchShortcut({ key: "f", ctrlKey: true, metaKey: false, shiftKey: true, altKey: false }),
			true,
		);
		assert.equal(
			shouldSearchShortcut({ key: "F", ctrlKey: false, metaKey: true, shiftKey: true, altKey: false }),
			true,
		);
		// Never hijack native browser find
		assert.equal(
			shouldSearchShortcut({ key: "f", ctrlKey: false, metaKey: true, shiftKey: false, altKey: false }),
			false,
		);
		assert.equal(
			shouldSearchShortcut({ key: "f", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }),
			false,
		);
		// Ignore alt, composing, or other keys
		assert.equal(
			shouldSearchShortcut({ key: "f", ctrlKey: true, metaKey: false, shiftKey: true, altKey: true }),
			false,
		);
		assert.equal(
			shouldSearchShortcut({ key: "f", ctrlKey: true, metaKey: false, shiftKey: true, altKey: false, isComposing: true }),
			false,
		);
		assert.equal(
			shouldSearchShortcut({ key: "g", ctrlKey: true, metaKey: false, shiftKey: true, altKey: false }),
			false,
		);
	});

	it("parses entry IDs from valid Pi Roam scroll anchors only", () => {
		assert.equal(entryIdFromAnchor("entry:1"), 1);
		assert.equal(entryIdFromAnchor("entry:420"), 420);
		assert.equal(entryIdFromAnchor("entry:0"), null);
		assert.equal(entryIdFromAnchor("run:12"), null);
		assert.equal(entryIdFromAnchor("edge"), null);
		assert.equal(entryIdFromAnchor(undefined), null);
	});

	it("performs case-insensitive substring search with accurate highlight slices", () => {
		assert.deepEqual(searchMessages(sampleMessages, "   "), []);
		const matches = searchMessages(sampleMessages, "PRICING");
		assert.equal(matches.length, 3);
		assert.deepEqual(
			matches.map((m) => m.entryId),
			[10, 11, 18],
		);
		for (const m of matches) {
			const highlighted = m.snippet.slice(m.highlightStart, m.highlightEnd);
			assert.equal(highlighted.toLowerCase(), "pricing");
		}
	});

	it("wraps match navigation forward and backward cleanly", () => {
		assert.equal(stepMatchIndex(-1, 0, 1), -1);
		assert.equal(stepMatchIndex(0, 0, -1), -1);
		assert.equal(stepMatchIndex(-1, 3, 1), 0);
		assert.equal(stepMatchIndex(-1, 3, -1), 2);
		assert.equal(stepMatchIndex(0, 3, 1), 1);
		assert.equal(stepMatchIndex(2, 3, 1), 0);
		assert.equal(stepMatchIndex(0, 3, -1), 2);
	});

	it("adds, toggles, caps, and removes bookmarks", () => {
		const added1 = toggleBookmark(
			[],
			{ anchor: "entry:10", entryId: 10, role: "user", snippet: "Pricing decision" },
			100,
			2,
		);
		assert.equal(added1.action, "added");
		assert.equal(isBookmarked(added1.next, "entry:10"), true);

		const added2 = toggleBookmark(
			added1.next,
			{ anchor: "entry:11", entryId: 11, role: "assistant", snippet: "Free tier + pro plan" },
			200,
			2,
		);
		assert.deepEqual(
			added2.next.map((b) => b.anchor),
			["entry:11", "entry:10"],
		);

		// Enforces cap (newest first)
		const added3 = toggleBookmark(
			added2.next,
			{ anchor: "entry:18", entryId: 18, role: "assistant", snippet: "Logged" },
			300,
			2,
		);
		assert.deepEqual(
			added3.next.map((b) => b.anchor),
			["entry:18", "entry:11"],
		);

		// Toggling existing bookmark removes it
		const removed = toggleBookmark(
			added3.next,
			{ anchor: "entry:11", entryId: 11, role: "assistant", snippet: "Free tier + pro plan" },
			400,
			2,
		);
		assert.equal(removed.action, "removed");
		assert.deepEqual(
			removed.next.map((b) => b.anchor),
			["entry:18"],
		);

		assert.equal(removeBookmark(removed.next, "entry:999"), removed.next);
		assert.deepEqual(removeBookmark(removed.next, "entry:18"), []);
	});

	it("persists and defensively parses bookmarks per session/conversation", () => {
		const mem = new Map<string, string>();
		const fakeStorage = {
			getItem: (k: string) => mem.get(k) ?? null,
			setItem: (k: string, v: string) => {
				mem.set(k, v);
			},
		};

		const keyA = bookmarkStorageKey("sess-a", "root");
		const keyB = bookmarkStorageKey("sess-b", "root");

		const bmA = toggleBookmark([], { anchor: "entry:10", entryId: 10, role: "user", snippet: "Alpha" }, 100).next;
		assert.equal(saveBookmarksToStorage(fakeStorage, keyA, bmA), true);
		assert.deepEqual(loadBookmarksFromStorage(fakeStorage, keyA), bmA);
		assert.deepEqual(loadBookmarksFromStorage(fakeStorage, keyB), []);

		// Malformed JSON and invalid entries are safely ignored
		assert.deepEqual(parseStoredBookmarks("{not json"), []);
		const cleaned = parseStoredBookmarks(
			JSON.stringify([
				{ anchor: "entry:5", entryId: 5, role: "user", snippet: "Valid", createdAt: 1 },
				{ anchor: "entry:5", entryId: 5, role: "user", snippet: "Duplicate", createdAt: 2 },
				{ anchor: "run:3", snippet: "Invalid anchor" },
				null,
			]),
		);
		assert.equal(cleaned.length, 1);
		assert.equal(cleaned[0]?.anchor, "entry:5");
	});
});
