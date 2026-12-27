// What the Work page reads live besides the board itself: its pulse (activity and Pi's sessions) and Pi's request inbox;
// and the ways to both.

import { type KindName, PI_WORKSPACE, type RequestId, RequestInbox, type RequestView, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import {
	ChevronRightIcon,
	PageConnection,
	plugin,
	type ThingViewProps,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useRegistry,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { BolderIdeaValue, JumpSuggestionValue, LensValue, PulseSessionValue, WorkBoardKind, WorkItemValue, WorkProjectValue } from "./contract.ts";
import { messages } from "./messages.ts";
import type { Pulse } from "./model.ts";
import styles from "./workspace.module.css";

/** The board held, whatever of it is read. */
export type Held = ThingViewProps<typeof WorkBoardKind>["held"];
/** What of the board shows: all of it, or what the server lets through the work lens. */
export type Board = { readonly projects: readonly WorkProjectValue[]; readonly items: readonly WorkItemValue[]; readonly ideas: readonly BolderIdeaValue[] };
export type StageLabel = Record<WorkItemValue["stage"], string>;

const REVISION = ["revision"] as const;
const INFO = ["info"] as const;
/** The page has no word of its own when a session starts or ends, so it asks again this often while it is seen. */
const PULSE_MS = 15_000;
const ACTIVITY = 200;
/** The most the Inbox gives in one read. */
const REQUESTS = 100;

const LENS = "ruddir.work.lens";
/** The lens where the browser keeps nothing. */
let lensHere: LensValue = "all";
const lensTold = new Set<() => void>();
function lensNow(): LensValue {
	try {
		return localStorage.getItem(LENS) === "work" ? "work" : lensHere;
	} catch {
		return lensHere;
	}
}
function setLens(lens: LensValue): void {
	lensHere = lens;
	try {
		localStorage.setItem(LENS, lens);
	} catch {
		// The lens lasts as long as the page.
	}
	for (const tell of lensTold) tell();
}
function onLens(tell: () => void): () => void {
	// Another tab or window that changed it.
	const told = (event: StorageEvent) => {
		if (event.key !== LENS) return;
		lensHere = event.newValue === "work" ? "work" : "all";
		tell();
	};
	lensTold.add(tell);
	addEventListener("storage", told);
	return () => {
		lensTold.delete(tell);
		removeEventListener("storage", told);
	};
}

/** Who may look: the same in every Work view of this browser, and after a reload, so that a shared screen stays safe. */
export const useLens = (): readonly [LensValue, (lens: LensValue) => void] => [useSyncExternalStore(onLens, lensNow, lensNow), setLens];

/** The board's pulse: `undefined` until it was read, and after a read that failed. */
export function usePulse(held: Held, { projects, items }: Board, lens: LensValue, seen: boolean): Pulse | "loading" | "unknown" {
	const read = held.can.read;
	const { overlap } = useAction(held);
	const [pulse, setPulse] = useState<Pulse | "loading" | "unknown">("loading");
	// biome-ignore lint/correctness/useExhaustiveDependencies: a change on the board is a change of its activity
	useEffect(() => {
		if (read === undefined || !seen) return;
		let current = true;
		const look = () => {
			if (document.hidden) return;
			void overlap((ctx) => read.getPulse({ limit: ACTIVITY, lens }, ctx)).then((reply) => {
				if (current) setPulse(reply.kind === "done" ? reply.value : "unknown");
			});
		};
		look();
		const timer = setInterval(look, PULSE_MS);
		document.addEventListener("visibilitychange", look);
		return () => {
			current = false;
			clearInterval(timer);
			document.removeEventListener("visibilitychange", look);
		};
	}, [read, overlap, seen, lens, projects, items]);
	return pulse;
}

/** The ghost jumps of the node in the middle, and what Owner may do with each. */
export type Ghosts = {
	readonly list: readonly JumpSuggestionValue[];
	readonly keep: (ghost: JumpSuggestionValue) => void;
	readonly dismiss: (ghost: JumpSuggestionValue) => void;
};

/** What the server suggests for `slug` (none: nothing is asked), and how to put in what it answered to a press. */
export function useSuggested(held: Held, projects: Board["projects"], lens: LensValue, slug: string | undefined) {
	const read = held.can.read;
	const { overlap } = useAction(held);
	const [got, setGot] = useState<{ readonly of: string; readonly list: readonly JumpSuggestionValue[] }>();
	/** What an answer belongs to: one for another node or lens never shows. */
	const of = `${lens} ${slug}`;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a change on the board changes what is suggested
	useEffect(() => {
		if (read === undefined || slug === undefined) return;
		let current = true;
		void overlap((ctx) => read.suggestJumps({ slug, lens }, ctx)).then((reply) => {
			// Only a hint: where it can't be read, there is none.
			if (current) setGot({ of, list: reply.kind === "done" ? reply.value : [] });
		});
		return () => {
			current = false;
		};
	}, [read, overlap, slug, lens, projects]);
	const list = slug !== undefined && got?.of === of ? got.list.filter(({ to }) => projects.some((each) => each.slug === to)) : [];
	return { list, put: (next: readonly JumpSuggestionValue[]) => setGot({ of, list: next }) };
}

export type Requests = { readonly rows: readonly RequestView[]; readonly count: number };
export type Waiting = Requests | "loading" | "unknown";

/**
 * Pi's requests the reader may answer, the newest first as in Needs Me, and how many. The Inbox tells of every change, but
 * reading the whole list anew can take seconds: Pi asks each asking chat first. So a card that learns by itself that it is
 * settled takes itself out with `settled`, and no read that began earlier brings it back.
 */
export function useWaiting(): { readonly waiting: Waiting; readonly settled: (request: RequestId) => void } {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const inbox = hold.kind === "ready" ? hold.held : undefined;
	const revision = inbox?.data.revision;
	const connection = useRegistry(PageConnection);
	const connected = connection === undefined || connection === "connected";
	const { overlap } = useAction(inbox);
	const [waiting, setWaiting] = useState<Waiting>("loading");
	const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
	const settled = useCallback((request: RequestId) => setGone((before) => (before.has(request) ? before : new Set([...before, request]))), []);
	const [looks, setLooks] = useState(0);
	useEffect(() => {
		const look = () => {
			if (!document.hidden) setLooks((before) => before + 1);
		};
		document.addEventListener("visibilitychange", look);
		return () => document.removeEventListener("visibilitychange", look);
	}, []);
	/** The reads in their order: one counts unless a later one is in already, so that many changes in a row starve none. */
	const reads = useRef({ begun: 0, shown: 0 });
	// biome-ignore lint/correctness/useExhaustiveDependencies: `revision` and `looks` tell to read again
	useEffect(() => {
		if (inbox === undefined || !connected) return;
		const nth = ++reads.current.begun;
		void overlap(async (ctx) => {
			const [page, count] = await Promise.all([inbox.plain.actionablePage({ limit: REQUESTS }, ctx), inbox.plain.count({}, ctx)]);
			return { rows: page.rows, count };
		}).then((reply) => {
			// One that failed says something only as the last.
			if (nth < reads.current.shown || (reply.kind !== "done" && nth < reads.current.begun)) return;
			reads.current.shown = nth;
			setWaiting(reply.kind === "done" ? reply.value : "unknown");
		});
	}, [inbox, connected, overlap, revision, looks]);
	const left = useMemo((): Waiting => {
		if (typeof waiting === "string") return waiting;
		const rows = waiting.rows.filter(({ request }) => !gone.has(request));
		return { rows, count: waiting.count - (waiting.rows.length - rows.length) };
	}, [waiting, gone]);
	return { waiting: hold.kind === "failed" || hold.kind === "unavailable" ? "unknown" : left, settled };
}

/** Needs Me, of the plugin `ruddir.inbox`: beside a chat its pane, elsewhere its own page. */
const NEEDS_ME = { kind: "ruddir.inbox.feed" as KindName, pane: plugin("ruddir.inbox").sidePart<undefined>("side-feed") };

/** To Needs Me: beside the chat where there is one; any other press stays the link's own. */
export function NeedsMeLink({ className, label, children }: { readonly className: string | undefined; readonly label?: string; readonly children: ReactNode }) {
	const links = useLinks();
	const side = useSessionSide();
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const things = useThings(PI_WORKSPACE);
	const workspace = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const feed = things.kind === "ready" ? things.rows.find((row) => row.kind === NEEDS_ME.kind)?.thing : undefined;
	if (workspace === undefined) return null;
	// Without the plugin, Pi's own Inbox.
	const href =
		feed === undefined
			? links.href({ kind: "workspace", workspace }, { kind: "app", app: CodingApp, piece: ["~inbox"] })
			: links.href({ kind: "thing", workspace, thing: feed }, { kind: "app", app: CodingApp });
	return (
		<a
			aria-label={label}
			className={className}
			data-ruddir-needs-me=""
			href={href}
			onClick={(event) => {
				if (side === undefined || feed === undefined || event.button !== 0) return;
				if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
				event.preventDefault();
				side.open(NEEDS_ME.pane);
			}}
		>
			{children}
		</a>
	);
}

/** The size of an element, for what the style sheet can't know. */
export function useSize(at: RefObject<HTMLElement | null>): { readonly w: number; readonly h: number } {
	const [size, setSize] = useState({ w: 0, h: 0 });
	useLayoutEffect(() => {
		const element = at.current;
		if (element === null) return;
		const look = () =>
			setSize((before) =>
				before.w === element.clientWidth && before.h === element.clientHeight ? before : { w: element.clientWidth, h: element.clientHeight },
			);
		look();
		if (typeof ResizeObserver === "undefined") return;
		const sizes = new ResizeObserver(look);
		sizes.observe(element);
		return () => sizes.disconnect();
	}, [at]);
	return size;
}

/** A session, a press away. */
export function SessionLink({ session, about }: { readonly session: PulseSessionValue; readonly about?: string | undefined }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const state = t(session.state === "working" ? "atWork" : "idle");
	return (
		<a
			className={styles.session}
			data-ruddir-session={session.sessionId}
			data-state={session.state}
			href={links.href({ kind: "workspace", workspace: session.sessionId as WorkspaceId }, { kind: "app", app: CodingApp })}
		>
			<b>{session.name}</b>
			<span>{about === undefined ? state : `${state} · ${about}`}</span>
			<em>
				{t("open")}
				<ChevronRightIcon aria-hidden="true" />
			</em>
		</a>
	);
}

