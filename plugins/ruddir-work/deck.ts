// What the deck of waiting requests works out apart from the page, so that plain node tests it: which card is on top,
// what a key means, when a drag is a swipe, and which node of the Brain a card is about.

import type { RequestId, RequestView, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { LensValue, PulseSessionValue, WorkProjectValue } from "./contract.ts";
import { isPlace, namesPrivate } from "./model.ts";

/** The card `by` places on from the one on top, round and round. */
export function stepped(ids: readonly string[], active: string | undefined, by: 1 | -1): string | undefined {
	const at = ids.indexOf(active ?? "");
	return at < 0 ? ids[0] : ids[(at + by + ids.length) % ids.length];
}

/**
 * The card on top once the list is another one: the same while it waits, wherever new ones put it, so that none slips
 * under a finger. When it is answered, the one that came after it, else the new last.
 */
export function onTop(before: readonly string[], now: readonly string[], active: string | undefined): string | undefined {
	if (active !== undefined && now.includes(active)) return active;
	const at = before.indexOf(active ?? "");
	if (at < 0) return now[0];
	return before.slice(at + 1).find((id) => now.includes(id)) ?? now.at(-1);
}

type Key = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "defaultPrevented" | "isComposing" | "target">;
const FIELDS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** What a key says to the deck: a card on or back, or the nth choice. Nothing in a field, or with another key held. */
export function cue(event: Key): "next" | "prev" | number | undefined {
	if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined;
	const target = event.target as Partial<Element> | null;
	if (target?.closest?.(FIELDS)) return undefined;
	if (event.key === "ArrowRight") return "next";
	if (event.key === "ArrowLeft") return "prev";
	return /^[1-9]$/u.test(event.key) ? Number(event.key) : undefined;
}

/** Whether a finger that moved this far means the deck, the scroll, or nothing yet. */
export function dragOf(dx: number, dy: number): "swipe" | "scroll" | undefined {
	if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.5) return "swipe";
	return Math.abs(dy) > 10 ? "scroll" : undefined;
}

/** Where a swipe that ends here goes: to the left is on. A short one goes back, unless it was a flick. */
export function swiped(dx: number, width: number, ms: number): 1 | -1 | undefined {
	const far = Math.abs(dx) > Math.min(90, width * 0.25);
	const flick = Math.abs(dx) > 30 && Math.abs(dx) / Math.max(1, ms) > 0.5;
	return far || flick ? (dx < 0 ? 1 : -1) : undefined;
}

const escaped = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

/**
 * The node a request is about: the first one its words name, else the project of the chat that asks. `projects` is what
 * the lens shows. A locked node is never named here, and a realm's or a short everyday name in a sentence isn't one.
 */
export function nodeFor(text: string, project: string | undefined, projects: readonly WorkProjectValue[]): string | undefined {
	const open = projects.filter((each) => !each.private);
	let found: { readonly slug: string; readonly at: number; readonly length: number } | undefined;
	for (const node of open) {
		if (isPlace(node)) continue;
		for (const name of [node.name, node.slug]) {
			const known = name === node.slug ? name.includes("-") : name.length >= 6 || /\p{Lu}.*\p{Lu}|\p{N}/u.test(name);
			if (!known) continue;
			// One word on its own is a name only as it is written.
			const at = text.search(new RegExp(String.raw`(?<![\p{L}\p{N}])${escaped(name)}(?![\p{L}\p{N}])`, /[\s-]/u.test(name) ? "iu" : "u"));
			if (at < 0) continue;
			if (found === undefined || at < found.at || (at === found.at && name.length > found.length)) found = { slug: node.slug, at, length: name.length };
		}
	}
	return found?.slug ?? open.find(({ slug }) => slug === project)?.slug;
}

/** A request as the lens lets it show: without `request`, only that it waits. */
export type Waits = {
	readonly id: RequestId;
	readonly request: RequestView | undefined;
	/** The node of the Brain it is about. */
	readonly node: string | undefined;
};
/** Pi's requests as the page tells them: how many, and the newest. */
export type Asked = { readonly rows: readonly Waits[]; readonly count: number };

/**
 * Pi's requests without a word about a private project: from its chats, or naming it. `running`: the chats the lens
 * shows, without a private project's; `pi`: the root, whose own requests are nobody's chat.
 */
export function askedOf(
	waiting: { readonly rows: readonly RequestView[]; readonly count: number },
	running: readonly PulseSessionValue[],
	projects: readonly WorkProjectValue[],
	lens: LensValue,
	pi: WorkspaceId,
): Asked {
	const projectOf = new Map(running.map(({ sessionId, project }) => [sessionId as string, project]));
	if (lens === "work") {
		// The page doesn't know what the lens hides, so it can't tell what a request's words name: only that one waits.
		const rows = waiting.rows
			.filter(({ workspace }) => projectOf.has(workspace))
			.map(({ request, workspace }) => ({ id: request, request: undefined, node: nodeFor("", projectOf.get(workspace), projects) }));
		return { rows, count: rows.length };
	}
	const says = namesPrivate(projects);
	const closed = projects.some((each) => each.private);
	return {
		count: waiting.count,
		rows: waiting.rows.map((request) => {
			const text = `${String(request.description)} ${request.why}`;
			// A chat the pulse doesn't tell of (it failed, or the chat is newer) could be a private project's: its request stays shut.
			const unsure = closed && request.workspace !== pi && !projectOf.has(request.workspace);
			return unsure || says(`${text} ${String(request.asker)}`)
				? { id: request.request, request: undefined, node: undefined }
				: { id: request.request, request, node: nodeFor(text, projectOf.get(request.workspace), projects) };
		}),
	};
}
