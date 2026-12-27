// The Work page: one header and the deck of what waits for Owner over the Brain, Live and the board, and a project's thread beside or over them. The chosen
// project stays chosen from one view to the other.

import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { CloseIcon, ErrorLine, LockIcon, NeurologyIcon, SearchIcon, useAction, useMessages, ViewColumn2Icon, MonitoringIcon } from "@earendil-works/pi-roam/v1/web";
import { type MouseEvent, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { Active, type Scope, ScopeSwitch } from "./active.tsx";
import { type AroundProps, Brain } from "./brain.tsx";
import { copyText } from "./copy.ts";
import type { JumpSuggestionValue, LensValue, ProjectModeUndoValue, WorkProjectValue } from "./contract.ts";
import { type Board, type Ghosts, type Held, type StageLabel, usePulse, useSize, useSuggested, useWaiting } from "./live.tsx";
import { type Asked, askedOf } from "./deck.ts";
import { NeedsDeck, useDeck } from "./deck.tsx";
import { Live } from "./live-view.tsx";
import { messages } from "./messages.ts";
import { activeNodes, gates, inOrder, middle, need, NO_PULSE, openItems, openPulse, pathTo, reference, type Star, unplaced, workers } from "./model.ts";
import { Path, type SetPinned, Unplaced, Ways } from "./nav.tsx";
import { Plex } from "./plex.tsx";
import { isOpen } from "./nodes.ts";
import { ProjectThread, type SetMode, type SetParent } from "./thread.tsx";
import styles from "./workspace.module.css";

export type View = "brain" | "live" | "board";

/** Below this the page is laid out as on a phone. */
const PHONE = 600;
/** From this width on the Brain stands around its middle; below, it stands under it. */
const GRAPH = 760;
/** From this width on, what is live stands beside the Brain instead of over it. */
const BESIDE = 980;
/** From this width on, a project's thread stands beside Live instead of over it. */
const WIDE = 860;
const SAID_MS = 10_000;
const COPIED_MS = 1_800;
const FOUND = 6;
/** How many past thoughts there are to go back to. */
const TRAIL = 8;

const NOTHING_ASKED: Asked = { rows: [], count: 0 };

const threadWidth = (stage: number) => Math.min(460, Math.max(300, Math.round(stage * 0.38)));

export function Workspace({
	at,
	data,
	held,
	lens,
	setLens,
	board,
	stageLabel,
}: {
	/** The view that shows and how much of the Brain, kept beyond this page's lens. */
	readonly at: RefObject<{ view: View; scope: Scope }>;
	readonly data: Board;
	readonly held: Held;
	readonly lens: LensValue;
	readonly setLens: (lens: LensValue) => void;
	/** The board, with the item a press asked it to open; each press counts, the same item's too. */
	readonly board: (item: { readonly id: string } | undefined) => ReactNode;
	readonly stageLabel: StageLabel;
}) {
	const { t } = useMessages(messages);
	const { projects, items } = data;
	// The board alone shows the ideas, but its count of them has to be right the moment it opens.
	void data.ideas;
	const write = held.can.write;
	const action = useAction(held);
	const [view, setView] = useState<View>(at.current.view);
	const [scope, setScopeNow] = useState<Scope>(at.current.scope);
	/** The board, once opened, keeps its filter and half-written forms. */
	const [opened, setOpened] = useState(at.current.view === "board");
	const [item, setItem] = useState<{ readonly id: string }>();
	const [selected, setSelected] = useState<string>();
	const [threadOpen, setThreadOpen] = useState(false);
	/** The projects that were in the middle of the Brain before this one. */
	const [trail, setTrail] = useState<readonly string[]>([]);
	const [query, setQuery] = useState("");
	const [searching, setSearching] = useState(false);
	const [said, setSaid] = useState<{ readonly text: string; readonly undo?: ProjectModeUndoValue }>();
	/** What the last copy came to; its words stay while they fade. */
	const [copied, setCopied] = useState<{ readonly text: string; readonly shown: boolean }>();
	const root = useRef<HTMLDivElement>(null);
	const size = useSize(root);

	const { waiting, settled } = useWaiting();
	const read = usePulse(held, data, lens, view !== "board");
	const pulse = useMemo(() => openPulse(typeof read === "string" ? NO_PULSE : read, projects, items), [read, projects, items]);

	const asked = useMemo((): Asked | undefined => {
		// Which chat belongs to a private project isn't known before the pulse.
		if (waiting === "loading" || read === "loading") return NOTHING_ASKED;
		return waiting === "unknown" ? undefined : askedOf(waiting, pulse.running, projects, lens, PI_WORKSPACE);
	}, [waiting, read, pulse, projects, lens]);
	const deck = useDeck((asked ?? NOTHING_ASKED).rows);
	const about = deck.tucked ? undefined : asked?.rows.find(({ id }) => id === deck.active)?.node;

	const requestsOf = useMemo(() => {
		const projectOf = new Map(pulse.running.map(({ sessionId, project }) => [sessionId, project]));
		const requests = (asked?.rows ?? []).flatMap(({ request }) => (request === undefined ? [] : [request]));
		return (slug: string) => requests.filter((request) => projectOf.get(request.workspace) === slug);
	}, [asked, pulse]);
	const stars = useMemo(
		() =>
			inOrder(projects).map(
				(project): Star => ({
					project,
					working: project.private ? 0 : workers(pulse, project.slug),
					asks: project.private ? 0 : requestsOf(project.slug).length + (project.mode !== "parked" && need(project) !== "" ? 1 : 0),
					items: openItems(project, items).length,
				}),
			),
		[projects, items, pulse, requestsOf],
	);
	const active = useMemo(() => activeNodes(stars, pulse, items, Date.now()), [stars, pulse, items]);

	const project = projects.find(({ slug }) => slug === selected);
	/** What the Brain has in its middle. */
	const center = project ?? middle(projects);
	const graph = size.w >= GRAPH;
	const suggested = useSuggested(held, projects, lens, view === "brain" && scope === "all" && write !== undefined ? center?.slug : undefined);
	const phone = size.w < PHONE;
	const beside = size.w >= (view === "brain" ? BESIDE : WIDE);
	const thread = threadOpen && view !== "board" ? project : undefined;
	const covered = thread !== undefined && !beside;

	useEffect(() => {
		if (said === undefined) return;
		const timer = setTimeout(() => setSaid(undefined), SAID_MS);
		return () => clearTimeout(timer);
	}, [said]);

	useEffect(() => {
		if (copied?.shown !== true) return;
		const timer = setTimeout(() => setCopied({ ...copied, shown: false }), COPIED_MS);
		return () => clearTimeout(timer);
	}, [copied]);

	const copyNode = (of: WorkProjectValue) =>
		void copyText(reference(of)).then((ok) => setCopied({ text: ok ? t("copiedNode", of.slug) : t("notCopied"), shown: true }));
	/** A right-click on any node copies its reference; anywhere else, and in a field, it stays the browser's. */
	const onNodeMenu = (event: MouseEvent<HTMLElement>) => {
		const at = event.target as Element;
		if (at.closest("input, textarea, dialog") !== null) return;
		const slug = at.closest<HTMLElement>("[data-copy-node]")?.dataset.copyNode;
		const node = projects.find((each) => each.slug === slug);
		if (node === undefined) return;
		event.preventDefault();
		copyNode(node);
	};

	const show = (next: View) => {
		if (next === view) {
			// The view's own tab leads back from a thread that covers it.
			if (covered) setThreadOpen(false);
			return;
		}
		setView(next);
		at.current.view = next;
		setQuery("");
		if (next === "board") setOpened(true);
		else if (size.w < (next === "brain" ? BESIDE : WIDE)) setThreadOpen(false);
	};
	const setScope = (next: Scope) => {
		setScopeNow(next);
		at.current.scope = next;
	};
	const openItem = (id: string) => {
		setItem({ id });
		show("board");
	};
	const openProject = (slug: string) => {
		setSelected(slug);
		setThreadOpen(true);
	};
	/** Puts a node in the middle, with its gates: also from Active, which shows none. */
	const recenter = (slug: string) => {
		setScope("all");
		if (center === undefined || slug === center.slug) return;
		setTrail([...trail.filter((each) => each !== center.slug && each !== slug), center.slug].slice(-TRAIL));
		setSelected(slug);
	};
	/** Back to a past thought: what came after it is forgotten. */
	const backTo = (slug: string) => {
		setScope("all");
		setTrail(trail.slice(0, trail.indexOf(slug)));
		setSelected(slug);
	};
	const closeThread = () => {
		setThreadOpen(false);
		const back = `[data-project="${CSS.escape(selected ?? "")}"], [data-star="${CSS.escape(selected ?? "")}"]`;
		requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(back)?.focus({ preventScroll: true }));
	};

	const setMode: SetMode | undefined =
		write === undefined
			? undefined
			: (of, mode) => {
					if (of.mode === mode) return;
					void action
						.run((ctx) => write.setProjectMode({ slug: of.slug, mode }, ctx))
						.then((reply) => {
							if (reply.kind !== "done") return;
							const { demotedFocus, undo } = reply.value;
							const { name } = of;
							const text =
								mode === "parked" ? t("saidParked", name)
								: mode === "moving" ? t("saidMoving", name)
								: demotedFocus === undefined || !projects.some(({ slug }) => slug === demotedFocus.slug) ? t("saidFocus", name)
								: t("saidFocusFrom", name, demotedFocus.name);
							setSaid({ undo, text });
						});
				};
	const setPinned: SetPinned | undefined =
		write === undefined ? undefined : (of: WorkProjectValue, pinned) => void action.run((ctx) => write.setPinned({ slug: of.slug, pinned }, ctx));
	const setParent: SetParent | undefined =
		write === undefined
			? undefined
			: (of, parent) =>
					void action
						.run((ctx) => write.setParent({ slug: of.slug, parent }, ctx))
						.then((reply) => {
							if (reply.kind !== "done") return;
							const shows = (each: WorkProjectValue) => !each.private && isOpen(each.zone);
							const change = shows(of) === shows(reply.value) ? "" : t(shows(of) ? "saidShut" : "saidOpen");
							setSaid({ text: `${t("saidPlace", of.name, projects.find(({ slug }) => slug === parent)?.name ?? "")} ${change}`.trim() });
						});
	/** After a press its button is gone: the keyboard goes on at the next ghost, else in the middle. */
	const onward = () =>
		requestAnimationFrame(() => {
			if (document.activeElement !== document.body) return;
			const at = root.current;
			(at?.querySelector<HTMLElement>("[data-ghost] button") ?? at?.querySelector<HTMLElement>("[data-place=center] button, [data-ruddir-live]"))?.focus({ preventScroll: true });
		});
	const ghosts: Ghosts | undefined =
		write === undefined || center === undefined
			? undefined
			: {
					// The board tells of a kept one before the answer does.
					list: suggested.list.filter(({ to }) => !gates(center.slug, projects).jumps.some(({ project }) => project.slug === to)),
					keep: ({ to, name, suggestedKind }: JumpSuggestionValue) =>
						void action
							.run((ctx) => write.keepJump({ slug: center.slug, to, kind: suggestedKind, lens }, ctx))
							.then((reply) => {
								if (reply.kind !== "done") return;
								suggested.put(reply.value);
								setSaid({ text: t("keptJump", name) });
								onward();
							}),
					dismiss: ({ to }: JumpSuggestionValue) =>
						void action
							.run((ctx) => write.dismissJump({ slug: center.slug, to, lens }, ctx))
							.then((reply) => {
								if (reply.kind !== "done") return;
								suggested.put(reply.value);
								onward();
							}),
				};
	const undo = (back: ProjectModeUndoValue) => {
		if (write === undefined) return;
		void action
			.run((ctx) => write.undoProjectMode(back, ctx))
			.then((reply) => {
				if (reply.kind === "done") setSaid({ text: t("undone") });
			});
	};

	const around = (of: WorkProjectValue): AroundProps => ({
		center: of,
		lit: about,
		projects,
		stars,
		live: threadOpen,
		pulseUnknown: read === "unknown",
		setPinned,
		ghosts,
		onCenter: recenter,
		onLive: () => (threadOpen ? closeThread() : openProject(of.slug)),
	});

	/** What nobody has put anywhere shows where the middle isn't under anything either, except what stands around it. */
	const loose = useMemo(() => {
		if (center === undefined) return [];
		const { parents, jumps } = gates(center.slug, projects);
		return parents.length > 0 ? [] : unplaced(projects).filter(({ slug }) => slug !== center.slug && !jumps.some(({ project }) => project.slug === slug));
	}, [center, projects]);

	const words = query.trim().toLowerCase();
	const found = words === "" ? undefined : stars.filter(({ project: { name } }) => name.toLowerCase().includes(words)).slice(0, FOUND);
	const pick = (slug: string) => {
		setQuery("");
		setSearching(false);
		toNode(slug);
	};
	const searchable = view !== "board";
	/** The node a card is about, in the middle of the Brain. */
	const toNode = (slug: string) => {
		if (view !== "brain") show("brain");
		setQuery("");
		if (!beside) setThreadOpen(false);
		recenter(slug);
	};
	// Another card on top, by Owner's hand: what it is about comes into sight. A new request changes none.
	const onDeck = useRef(deck.active);
	useEffect(() => {
		const before = onDeck.current;
		onDeck.current = deck.active;
		if (before === undefined || before === deck.active || view !== "brain" || scope === "active" || about === undefined || covered || center === undefined) return;
		const { parents, children, jumps } = gates(center.slug, projects);
		if (![center, ...parents, ...children, ...jumps.map((jump) => jump.project)].some(({ slug }) => slug === about)) recenter(about);
	});

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: Escape goes back from whatever has the focus in here
		<div
			className={styles.stage}
			data-ruddir-workspace={view}
			data-size={size.w >= WIDE ? "wide" : phone ? "phone" : "mid"}
			onContextMenu={onNodeMenu}
			onKeyDown={(event) => {
				if (event.key !== "Escape" || event.defaultPrevented) return;
				if (query !== "") setQuery("");
				else if (thread !== undefined) closeThread();
				else return;
				event.stopPropagation();
			}}
			ref={root}
		>
			<header className={styles.top}>
				{/* biome-ignore lint/a11y/useSemanticElements: a fieldset can't be laid out as a row */}
				<div aria-label={t("views")} className={styles.tabs} role="group">
					{(
						[
							["brain", <NeurologyIcon aria-hidden="true" key="brain" />],
							["live", <MonitoringIcon aria-hidden="true" key="live" />],
						] as const
					).map(([each, icon]) => (
						<button aria-pressed={view === each} data-ruddir-work-view={each} key={each} onClick={() => show(each)} type="button">
							{icon}
							{t(each)}
						</button>
					))}
				</div>
				{searchable && (!phone || searching) ? (
					<div className={styles.search} role="search">
						<SearchIcon aria-hidden="true" />
						<input
							aria-label={t("searchProjects")}
							autoComplete="off"
							// biome-ignore lint/a11y/noAutofocus: on a phone the field shows because its button was pressed
							autoFocus={phone}
							onChange={(event) => setQuery(event.target.value)}
							onKeyDown={(event) => {
								const first = found?.[0];
								if (event.key === "Enter" && first !== undefined && !event.nativeEvent.isComposing) pick(first.project.slug);
							}}
							placeholder={t("searchProjects")}
							type="text"
							value={query}
						/>
						{query === "" && !phone ? null : (
							<button
								aria-label={t("clearSearch")}
								onClick={() => {
									setQuery("");
									setSearching(false);
								}}
								type="button"
							>
								<CloseIcon aria-hidden="true" />
							</button>
						)}
						{found === undefined ? null : (
							<ul className={styles.found}>
								{found.length === 0 ? <li className={styles.dim}>{t("noMatch", query.trim())}</li> : null}
								{found.map(({ project: { slug, name } }) => (
									<li key={slug}>
										<button data-found={slug} onClick={() => pick(slug)} type="button">
											{name}
										</button>
									</li>
								))}
							</ul>
						)}
					</div>
				) : null}
				<LensSwitch lens={lens} phone={phone} setLens={setLens} />
				<span className={styles.space} />
				{searchable && phone && !searching ? (
					<button aria-label={t("searchProjects")} className={styles.icon} onClick={() => setSearching(true)} type="button">
						<SearchIcon aria-hidden="true" />
					</button>
				) : null}
				<button aria-label={t("board")} aria-pressed={view === "board"} className={styles.icon} data-ruddir-work-view="board" onClick={() => show("board")} title={t("board")} type="button">
					<ViewColumn2Icon aria-hidden="true" />
				</button>
			</header>
			{asked === undefined || asked.rows.length === 0 ? null : (
				<NeedsDeck
					asked={asked}
					deck={deck}
					hidden={view === "board"}
					lens={lens}
					nameOf={(slug) => projects.find((each) => each.slug === slug)?.name}
					onNode={toNode}
					onSettled={settled}
					page={root}
					setLens={setLens}
				/>
			)}
			<div className={styles.body}>
				<div className={styles.main} inert={covered}>
					{view === "live" ? (
						<Live
							askedUnknown={asked === undefined}
							items={items}
							known={read === "loading" || read === "unknown" ? read : "yes"}
							onNode={toNode}
							onOpenItem={openItem}
							onProject={openProject}
							pulse={pulse}
							selected={selected}
							stageLabel={stageLabel}
							stars={stars}
						/>
					) : null}
					{view === "brain" && size.w > 0 ? (
						center === undefined ? (
							<div className={styles.none}>
								<h2>{t("noProjects")}</h2>
								<p>{t("noProjectsHint")}</p>
							</div>
						) : (
							<div className={styles.brain}>
								<Ways center={center.slug} crumbs={phone ? 2 : 6} onBackTo={backTo} onGo={recenter} projects={projects} setPinned={setPinned} trail={trail}>
									<ScopeSwitch scope={scope} setScope={setScope} />
								</Ways>
								{scope === "active" ? (
									<Active lit={about} nodes={active} onOpen={recenter} pulseUnknown={read === "unknown"} />
								) : (
									<>
										<Path onGo={recenter} path={graph ? pathTo(center.slug, projects).slice(0, -1) : pathTo(center.slug, projects)} />
										{graph ? <Brain {...around(center)} /> : <Plex key={center.slug} {...around(center)} />}
										<Unplaced nodes={loose} onGo={recenter} />
									</>
								)}
							</div>
						)
					) : null}
					{opened ? (
						<div className={styles.boardRoom} hidden={view !== "board"}>
							{board(item)}
						</div>
					) : null}
				</div>
				{thread === undefined ? null : (
					<ProjectThread
						items={items}
						key={thread.slug}
						onBrain={view === "brain" ? undefined : () => show("brain")}
						onClose={closeThread}
						onCopy={copyNode}
						onOpenItem={openItem}
						onRequest={(id) => {
							deck.to(id);
							if (!beside) closeThread();
						}}
						onProject={(slug) => {
							if (view === "brain") recenter(slug);
							else setSelected(slug);
						}}
						project={thread}
						projects={projects}
						pulse={pulse}
						pulseUnknown={read === "unknown"}
						requests={requestsOf(thread.slug)}
						setMode={setMode}
						setParent={setParent}
						setPinned={setPinned}
						stageLabel={stageLabel}
						width={beside ? threadWidth(size.w) : undefined}
					/>
				)}
			</div>
			<div className={styles.said} data-shown={said === undefined && action.error === undefined ? undefined : ""}>
				<ErrorLine text={action.error} />
				<span role="status">{said?.text}</span>
				{said?.undo === undefined ? null : (
					<button onClick={() => undo(said.undo!)} type="button">
						{t("undo")}
					</button>
				)}
			</div>
			<div className={styles.copied} data-ruddir-copied="" data-shown={copied?.shown === true ? "" : undefined} role="status">
				{copied?.text}
			</div>
		</div>
	);
}

/** Who may look: Owner alone, or anyone he works with. A phone has room for the one that is on. */
function LensSwitch({ lens, phone, setLens }: { readonly lens: LensValue; readonly phone: boolean; readonly setLens: (lens: LensValue) => void }) {
	const { t } = useMessages(messages);
	if (phone)
		return (
			<button
				aria-label={t(lens === "work" ? "lensToAll" : "lensToWork")}
				className={styles.lens}
				data-lens={lens}
				onClick={() => setLens(lens === "work" ? "all" : "work")}
				type="button"
			>
				{lens === "all" ? <LockIcon aria-hidden="true" /> : null}
				{t(lens === "work" ? "workShort" : "allShort")}
			</button>
		);
	return (
		// biome-ignore lint/a11y/useSemanticElements: a fieldset can't be laid out as a row
		<div aria-label={t("lens")} className={styles.tabs} role="group">
			{(["all", "work"] as const).map((each) => (
				<button aria-pressed={lens === each} data-lens={each} key={each} onClick={() => setLens(each)} type="button">
					{t(each === "all" ? "allMine" : "workOnly")}
				</button>
			))}
		</div>
	);
}
