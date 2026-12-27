// The deck on top of MyBrain: Pi's requests that wait for Owner, one card at a time, answered where they stand. The rows,
// who may answer and the forms are Pi Roam's and the asking plugins' own, as in Needs Me; this only stacks them. With
// nothing waiting there is no deck.

import type { RequestId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ChevronLeftIcon, ChevronRightIcon, ErrorLine, ExpandLessIcon, ExpandMoreIcon, LockIcon, NeurologyIcon, RequestSheet, useLinks, useMessages, useRequest } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type PointerEvent as Pressed, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LensValue } from "./contract.ts";
import { type Asked, cue, dragOf, onTop, stepped, swiped, type Waits } from "./deck.ts";
import styles from "./deck.module.css";
import { NeedsMeLink } from "./live.tsx";
import { messages } from "./messages.ts";
import { useSteadyPress } from "./press.ts";

export type Deck = {
	readonly active: string | undefined;
	/** Which way the last card came. */
	readonly way: 1 | -1;
	readonly step: (by: 1 | -1) => void;
	/** Puts a card on top, and the deck out. */
	readonly to: (id: string) => void;
	readonly tucked: boolean;
	readonly tuck: (tucked: boolean) => void;
};

/** Tucked away stays so when the lens changes, which draws the page anew. */
let tuckedHere = false;

export function useDeck(rows: readonly Waits[]): Deck {
	const ids = rows.map(({ id }) => id as string);
	const [{ list, active, way }, set] = useState<{ list: readonly string[]; active: string | undefined; way: 1 | -1 }>({ list: ids, active: ids[0], way: 1 });
	const [tucked, setTucked] = useState(tuckedHere);
	const top = onTop(list, ids, active);
	if (list.join() !== ids.join()) set({ list: ids, active: top, way });
	const tuck = (next: boolean) => {
		tuckedHere = next;
		setTucked(next);
	};
	return {
		active: top,
		way,
		step: (by) => set({ list: ids, active: stepped(ids, top, by), way: by }),
		to: (id) => {
			set({ list: ids, active: id, way: 1 });
			tuck(false);
		},
		tucked,
		tuck,
	};
}

const WHEEL_STEP = 60;
/** A trackpad rolls on after the fingers are gone: the next swipe starts once it has been still this long. */
const WHEEL_REST_MS = 180;

export function NeedsDeck({
	deck,
	asked,
	hidden,
	lens,
	setLens,
	nameOf,
	onNode,
	onSettled,
	page,
}: {
	readonly deck: Deck;
	readonly asked: Asked;
	/** Not here, but kept with what is half written in it. */
	readonly hidden: boolean;
	readonly lens: LensValue;
	readonly setLens: (lens: LensValue) => void;
	readonly nameOf: (slug: string) => string | undefined;
	readonly onNode: (slug: string) => void;
	/** A card is answered, declined or closed, here or anywhere else. */
	readonly onSettled: (request: RequestId) => void;
	/** The page whose keys the deck hears. */
	readonly page: RefObject<HTMLElement | null>;
}) {
	const { t } = useMessages(messages);
	const { rows } = asked;
	const { active, tucked } = deck;
	const pile = useRef<HTMLDivElement>(null);
	const had = useRef(false);
	const at = rows.findIndex(({ id }) => id === active);
	/** A card once shown stays drawn behind the others, so that a half-written answer is still there. */
	const [drawn, setDrawn] = useState<ReadonlySet<string>>(new Set());
	if (active !== undefined && !drawn.has(active)) setDrawn(new Set([...drawn, active]));

	const many = rows.length > 1;
	const step = useRef(deck.step);
	useLayoutEffect(() => {
		step.current = deck.step;
	});

	useEffect(() => {
		if (hidden || tucked) return;
		const pressed = (event: KeyboardEvent) => {
			const stage = page.current;
			// Another pane's keys are its own, and a page out of sight hears none.
			if (stage === null || !(event.target === document.body || stage.contains(event.target as Node)) || !stage.checkVisibility()) return;
			const says = cue(event);
			if (says === undefined) return;
			if (typeof says === "number") {
				const choice = pile.current?.querySelectorAll<HTMLInputElement>("[data-deck-card]:not([hidden]) [data-ruddir-choice]")[says - 1];
				if (choice === undefined || choice.disabled) return;
				choice.click();
			} else if (many) step.current(says === "next" ? 1 : -1);
			else return;
			event.preventDefault();
		};
		document.addEventListener("keydown", pressed);
		return () => document.removeEventListener("keydown", pressed);
	}, [hidden, tucked, many, page]);

	// Two fingers sideways on a trackpad. React's own wheel handler can't keep the browser from going back a page.
	useEffect(() => {
		const element = pile.current;
		if (element === null || !many) return;
		let sum = 0;
		let done = false;
		let last = 0;
		const rolled = (event: WheelEvent) => {
			if (Math.abs(event.deltaX) <= Math.abs(event.deltaY) || event.ctrlKey) return;
			event.preventDefault();
			if (event.timeStamp - last > WHEEL_REST_MS) {
				sum = 0;
				done = false;
			}
			last = event.timeStamp;
			sum += event.deltaX;
			if (done || Math.abs(sum) < WHEEL_STEP) return;
			done = true;
			step.current(sum > 0 ? 1 : -1);
		};
		element.addEventListener("wheel", rolled, { passive: false });
		return () => element.removeEventListener("wheel", rolled);
	}, [many]);

	const drag = useDrag(pile, many, step);

	// An answered card takes the focus with it: the keyboard goes on at the next one.
	// biome-ignore lint/correctness/useExhaustiveDependencies: when another card is on top
	useLayoutEffect(() => {
		if (!had.current || (document.activeElement !== document.body && document.activeElement !== null)) return;
		pile.current?.querySelector<HTMLElement>("[data-deck-card]:not([hidden])")?.focus({ preventScroll: true });
	}, [active]);

	const count = Math.max(asked.count, rows.length);
	return (
		<section
			aria-label={t("needsYou")}
			className={styles.deck}
			data-ruddir-deck={count}
			data-tucked={tucked ? "" : undefined}
			hidden={hidden}
			onBlur={(event) => {
				// Gone with its card isn't left.
				if (event.relatedTarget !== null) had.current = event.currentTarget.contains(event.relatedTarget);
			}}
			onFocus={() => {
				had.current = true;
			}}
		>
			<div className={styles.bar}>
				<button aria-expanded={!tucked} className={styles.tuck} data-deck-tuck="" onClick={() => deck.tuck(!tucked)} type="button">
					<i aria-hidden="true" />
					{t("needYou", count)}
					{tucked ? <ExpandMoreIcon aria-hidden="true" /> : <ExpandLessIcon aria-hidden="true" />}
				</button>
				{tucked || !many ? null : (
					<>
						<span aria-live="polite" className={styles.count} data-deck-count="">
							{t("cardOf", at + 1, count)}
						</span>
						<button aria-label={t("cardBefore")} className={styles.step} data-deck-prev="" onClick={() => deck.step(-1)} onPointerDown={(event) => event.stopPropagation()} title={t("cardBefore")} type="button">
							<ChevronLeftIcon aria-hidden="true" />
						</button>
						<button aria-label={t("cardAfter")} className={styles.step} data-deck-next="" onClick={() => deck.step(1)} onPointerDown={(event) => event.stopPropagation()} title={t("cardAfter")} type="button">
							<ChevronRightIcon aria-hidden="true" />
						</button>
					</>
				)}
			</div>
			<div className={styles.pile} data-behind={Math.min(2, rows.length - 1)} hidden={tucked} ref={pile} {...drag}>
				{rows
					.filter(({ id }) => id === active || drawn.has(id))
					.map((row) => (
						<DeckCard
							key={row.id}
							lens={lens}
							name={row.node === undefined ? undefined : nameOf(row.node)}
							onNode={onNode}
							onSettled={onSettled}
							row={row}
							setLens={setLens}
							top={row.id === active}
							way={deck.way}
						/>
					))}
			</div>
		</section>
	);
}

/** Drags the pile's top card sideways: with a finger from anywhere, with a mouse by its head, as its words can be marked. */
function useDrag(pile: RefObject<HTMLDivElement | null>, many: boolean, step: RefObject<Deck["step"]>) {
	const end = useRef<() => void>(undefined);
	const dragged = useRef(false);
	useEffect(() => () => end.current?.(), []);
	const onPointerDown = useCallback(
		(event: Pressed<HTMLDivElement>) => {
			dragged.current = false;
			const from = event.target as Element;
			if (!many || !event.isPrimary || event.button !== 0 || end.current !== undefined) return;
			if (from.closest('textarea, select, input:not([type="checkbox"], [type="radio"])')) return;
			if (event.pointerType === "mouse" && from.closest("[data-deck-body]")) return;
			const card = pile.current?.querySelector<HTMLElement>("[data-deck-card]:not([hidden])");
			if (card == null) return;
			const { clientX, clientY, pointerId, timeStamp } = event;
			const moved = (next: PointerEvent) => {
				if (next.pointerId !== pointerId) return;
				const dx = next.clientX - clientX;
				if (!dragged.current) {
					const means = dragOf(dx, next.clientY - clientY);
					if (means === "scroll") end.current?.();
					if (means !== "swipe") return;
					dragged.current = true;
					card.dataset.dragged = "";
				}
				next.preventDefault();
				card.style.transform = `translateX(${dx}px) rotate(${dx / 90}deg)`;
			};
			const up = (next: PointerEvent) => {
				if (next.pointerId !== pointerId) return;
				end.current?.();
				const by = dragged.current ? swiped(next.clientX - clientX, card.clientWidth, next.timeStamp - timeStamp) : undefined;
				if (by !== undefined) step.current(by);
			};
			const cancel = (next: PointerEvent) => {
				if (next.pointerId === pointerId) end.current?.();
			};
			const ending = new AbortController();
			const { signal } = ending;
			document.addEventListener("pointermove", moved, { signal });
			document.addEventListener("pointerup", up, { signal });
			document.addEventListener("pointercancel", cancel, { signal });
			end.current = () => {
				ending.abort();
				end.current = undefined;
				card.style.transform = "";
				delete card.dataset.dragged;
			};
		},
		[many, pile, step],
	);
	return {
		onPointerDown,
		// A swipe that began on a button isn't a press on it.
		onClickCapture: (event: { readonly detail: number; preventDefault(): void; stopPropagation(): void }) => {
			if (!dragged.current || event.detail === 0) return;
			dragged.current = false;
			event.preventDefault();
			event.stopPropagation();
		},
	};
}

/** These forms stop a press on a button that just moved themselves; the others have it done here. */
const STEADY = new Set(["ruddir.inbox.ask", "ruddir.approvals.rule2", "ruddir.approvals.send"]);
const AGENT_SUFFIX = "'s agent";

function DeckCard({
	row,
	name,
	top,
	way,
	lens,
	setLens,
	onNode,
	onSettled,
}: {
	readonly row: Waits;
	readonly name: string | undefined;
	readonly top: boolean;
	readonly way: 1 | -1;
	readonly lens: LensValue;
	readonly setLens: (lens: LensValue) => void;
	readonly onNode: (slug: string) => void;
	readonly onSettled: (request: RequestId) => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { request, node, id } = row;
	// In All Mine a card once open stays open, as when the pulse can't be read for a moment. Work Only opens none.
	const [shown, setShown] = useState(request !== undefined);
	if (request !== undefined && !shown) setShown(true);
	const open = lens === "all" && shown;
	const [whole, setWhole] = useState(false);
	const [cut, setCut] = useState(false);
	const asker = request?.asker.endsWith(AGENT_SUFFIX) ? request.asker.slice(0, -AGENT_SUFFIX.length) : request?.asker;
	return (
		<article className={styles.card} data-deck-card={id} data-way={way} hidden={!top} tabIndex={-1}>
			<header className={styles.head}>
				{open ? null : <LockIcon aria-hidden="true" />}
				{request === undefined || !open ? null : (
					<>
						<a className={styles.from} draggable={false} href={links.href({ kind: "workspace", workspace: request.workspace as WorkspaceId }, { kind: "app", app: CodingApp })} title={t("openChat")}>
							{asker}
						</a>
						<time dateTime={new Date(request.raisedAt).toISOString()}>
							<TimeAgo at={request.raisedAt} />
						</time>
					</>
				)}
				<span className={styles.space} />
				{open && (cut || whole) ? (
					<button aria-expanded={whole} className={styles.whole} data-deck-whole="" onClick={() => setWhole(!whole)} type="button">
						{t(whole ? "lessWords" : "allWords")}
					</button>
				) : null}
				{node === undefined || name === undefined ? null : (
					<button aria-label={t("showInBrain", name)} className={styles.node} data-deck-node={node} onClick={() => onNode(node)} title={t("showInBrain", name)} type="button">
						<NeurologyIcon aria-hidden="true" />
						<span>{name}</span>
					</button>
				)}
			</header>
			{open ? (
				<Answerable onSettled={onSettled} request={id} setCut={setCut} whole={whole} />
			) : (
				<div className={styles.shut} data-deck-shut="">
					<p>{t(lens === "work" ? "someRequest" : "privateRequest")}</p>
					<button className={styles.show} onClick={() => (lens === "work" ? setLens("all") : setShown(true))} type="button">
						{t(lens === "work" ? "showInAll" : "showHere")}
					</button>
				</div>
			)}
		</article>
	);
}

/** The forms known here in their small shape, with their details folded, and without the line that only says they wait. */
function small(state: ReturnType<typeof useRequest>): ReturnType<typeof useRequest> {
	const { shown } = state;
	if (shown === undefined) return state;
	const { waiting: _, ...rest } = shown;
	return { ...state, shown: rest, renderForm: () => state.renderForm(() => {}) };
}

const CLAMPED = "h2, h2 span, p";
/** Why Pi's agent recommends its answer: behind "Show all", as its pill says what it recommends. */
const NOTE = "[data-compact] > p:not([role])";

/** Tells whether the deck's style keeps any of a request's words back, so that nobody approves what can't be read in full. */
function useCut(at: RefObject<HTMLElement | null>, whole: boolean, setCut: (cut: boolean) => void): void {
	useEffect(() => {
		const element = at.current;
		if (element === null || whole) return;
		const look = () => {
			// Behind another card nothing has a size.
			if (element.getClientRects().length === 0) return;
			const clamped = [...element.querySelectorAll<HTMLElement>(CLAMPED)].some((each) => each.scrollHeight > each.clientHeight + 2 && getComputedStyle(each).webkitLineClamp !== "none");
			setCut(clamped || element.querySelector(NOTE) !== null);
		};
		const sizes = new ResizeObserver(look);
		sizes.observe(element);
		const changes = new MutationObserver(look);
		changes.observe(element, { childList: true, subtree: true, characterData: true });
		look();
		return () => {
			sizes.disconnect();
			changes.disconnect();
		};
	}, [at, whole, setCut]);
}

/** The whole request with its own plugin's form, as Needs Me shows it but smaller. */
function Answerable({
	request,
	whole,
	setCut,
	onSettled,
}: {
	readonly request: RequestId;
	/** With every word, however tall. */
	readonly whole: boolean;
	readonly setCut: (cut: boolean) => void;
	readonly onSettled: (request: RequestId) => void;
}) {
	const { t } = useMessages(messages);
	const state = useRequest(request);
	const { view } = state;
	const settled = view !== undefined && (view.outcome !== null || view.youAnswered || view.youDeclined === true);
	useEffect(() => {
		if (settled) onSettled(request);
	}, [settled, request, onSettled]);
	const own = state.shown !== undefined && STEADY.has(state.shown.type);
	const press = useSteadyPress(own ? undefined : "button");
	const words = useRef<HTMLDivElement>(null);
	useCut(words, whole, setCut);
	if (state.unavailable) return <p className={styles.quiet}>{t("requestGone")}</p>;
	return (
		<div className={styles.body} data-deck-body="" data-whole={whole ? "" : undefined} ref={press.guard}>
			{state.failed ? (
				<>
					<ErrorLine text={t("requestFailed")} />
					<button className={styles.show} onClick={state.retry} type="button">
						{t("tryAgain")}
					</button>
				</>
			) : (
				// The card's head says who asks.
				<div className={styles.sheet} ref={words}>
					<RequestSheet requester={<></>} state={own ? small(state) : state} />
				</div>
			)}
			{state.shown === undefined || state.supported ? null : <NeedsMeLink className={styles.show}>{t("openRequest")}</NeedsMeLink>}
			{press.stopped ? (
				<p className={styles.quiet} role="status">
					{t("pressAgain")}
				</p>
			) : null}
		</div>
	);
}
