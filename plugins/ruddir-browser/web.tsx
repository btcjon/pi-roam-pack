import { defineFacet, Translations, uuidv7 } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ArrowBackIcon,
	CloseIcon,
	EditSquareIcon,
	KeyboardIcon,
	PublicIcon,
	plugin as webPlugin,
	RefreshIcon,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { composerPart, SessionParts, sidePart, type SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnnotateBar, AnnotateLayer, type AnnotateMode } from "./annotate.tsx";
import styles from "./browser.module.css";
import { act, followStream, inputSender, pauseStream, readTabs, resumeStream, takeSnapshot } from "./client.ts";
import type {
	AnnotateDraft,
	AnnotateNote,
	BrowserAction,
	BrowserFailure,
	BrowserTab,
	FrameEvent,
	FrameMeta,
	MapNode,
	NavEvent,
} from "./contract.ts";
import { DeliverPart, Outbox, OutboxStatus } from "./deliver.tsx";
import {
	addressFor,
	buttonName,
	keyAction,
	mapPoint,
	modifierMask,
	normalizeUrl,
	renumberNotes,
	resolveViewMode,
	searchTabs,
	streamSide,
	tabHost,
	tabInitial,
	type ViewMode,
	type ViewModeOverride,
	wheelPixels,
} from "./helpers.ts";
import { messages } from "./messages.ts";
import { buildPacketFiles, messageText } from "./packet.ts";

const browserWeb = webPlugin("ruddir.browser");
const BrowserPaneToken = browserWeb.sidePart<undefined>("aside");
/** In-memory only: may hold a screenshot of a signed-in page. */
const AnnotateDraftSlot = browserWeb.pageSlot<AnnotateDraft | undefined>("annotate-draft", { initial: undefined });

/** The tab last shown (persisted across reloads). */
const TAB_STORAGE = "ruddir.browser.tab";
/** From how many tabs on the menu can be searched. */
const SEARCH_FROM = 8;
/** How often the open panel reads the tabs again; it also keeps the tabs opened here alive. */
const TABS_MS = 60_000;
const NOTICE_MS = 7_000;
/** Streams that broke off are taken up again this often before the panel says so. */
const RETRIES = 3;
const RETRY_MS = 1_000;
/** Ignore tiny resize jitter so drag-resizing doesn't tear down the stream repeatedly. */
const RESIZE_THRESHOLD_PX = 16;
const RESIZE_DEBOUNCE_MS = 350;

type Status = "connecting" | "live" | "background" | "offline" | "direct";

export function BrowserPane(props: SidePartProps<undefined>) {
	const { session, conversation } = props;
	const convKey = `${session}/${conversation}`;
	const { t } = useMessages(messages);
	const sessionTabs = useSessionTabs();
	const paneShown = usePaneShown();
	const paneShownRef = useRef(paneShown);
	paneShownRef.current = paneShown;
	const [annotateDraft, setAnnotateDraft] = usePageSlot(AnnotateDraftSlot, convKey);
	const [, setOutbox] = usePageSlot(Outbox, convKey);
	const [outboxStatus, setOutboxStatus] = usePageSlot(OutboxStatus, convKey);
	const [tabs, setTabs] = useState<readonly BrowserTab[] | undefined>();
	const [selected, setSelected] = useState<string | undefined>(readTab);
	const [modeOverrides, setModeOverrides] = useState<Readonly<Record<string, ViewModeOverride>>>({});
	const [iframeKey, setIframeKey] = useState(0);
	const [failure, setFailure] = useState<BrowserFailure | undefined>();
	const [notice, setNotice] = useState<string | undefined>();
	const [status, setStatus] = useState<Status>("connecting");
	// A new tab stays here until it has an address: nothing opens on the Mac before.
	const [draft, setDraft] = useState(false);
	const [opening, setOpening] = useState<string | undefined>();
	const [busy, setBusy] = useState(0);
	const [listing, setListing] = useState(false);
	// Raised to start the stream again.
	const [attempt, setAttempt] = useState(0);
	const [hasFrame, setHasFrame] = useState(false);
	const [annotating, setAnnotating] = useState(() => annotateDraft !== undefined);
	const [annotateMode, setAnnotateMode] = useState<AnnotateMode>("element");
	const [readingSnapshot, setReadingSnapshot] = useState(false);
	const [sendingPacket, setSendingPacket] = useState(false);
	const [liveAnnounce, setLiveAnnounce] = useState("");
	const viewerRef = useRef<number>(0);
	const lastFrameRef = useRef<string | undefined>(undefined);
	const iframeRef = useRef<HTMLIFrameElement>(null);
	const pendingAnnotateRef = useRef<string | undefined>(undefined);
	const dirtyDirectRef = useRef<Set<string>>(new Set());
	const retries = useRef(0);
	const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const pill = useRef<HTMLButtonElement>(null);
	const pendingOutboxId = useRef<string | undefined>(undefined);
	const tab = tabs?.find((each) => each.id === selected);
	const blank = draft || (tabs !== undefined && tab === undefined);
	const modeOverride: ViewModeOverride = selected === undefined ? "auto" : (modeOverrides[selected] ?? "auto");
	const activeMode: ViewMode = blank || tab === undefined ? "aside" : resolveViewMode(tab.url, modeOverride);
	const isDirect = !blank && tab !== undefined && activeMode === "direct";
	const streamPaused = isDirect || !paneShown;

	const load = useCallback(async (prefer?: string, quiet = false) => {
		const answer = await readTabs();
		if (!answer.ok) {
			if (!quiet) setFailure(answer);
			return;
		}
		setFailure(undefined);
		setTabs(answer.tabs);
		const ownOrigin = window.location.origin;
		const firstExternal = answer.tabs.find((each) => !each.url.startsWith(ownOrigin))?.id;
		setSelected(
			(now) =>
				[prefer, now].find((id) => answer.tabs.some((each) => each.id === id)) ??
				firstExternal ??
				answer.tabs[0]?.id,
		);
	}, []);
	useEffect(() => {
		void load();
		const timer = setInterval(() => {
			if (!document.hidden && paneShownRef.current) void load(undefined, true);
		}, TABS_MS);
		return () => {
			clearInterval(timer);
			clearTimeout(retryTimer.current);
		};
	}, [load]);
	useEffect(() => {
		if (tab !== undefined) writeTab(tab.id);
	}, [tab]);
	useEffect(() => {
		if (notice === undefined) return;
		const timer = setTimeout(() => setNotice(undefined), NOTICE_MS);
		return () => clearTimeout(timer);
	}, [notice]);

	// Watch delivery feedback from DeliverPart.
	useEffect(() => {
		if (outboxStatus === undefined || outboxStatus.id !== pendingOutboxId.current) return;
		pendingOutboxId.current = undefined;
		setOutboxStatus(undefined);
		if (outboxStatus.status === "sent") {
			setAnnotateDraft(undefined);
			setAnnotating(false);
			if (viewerRef.current > 0) void resumeStream(viewerRef.current);
		} else if (outboxStatus.status === "staged") {
			setAnnotateDraft(undefined);
			setAnnotating(false);
			if (viewerRef.current > 0) void resumeStream(viewerRef.current);
			setNotice(t("annotateStaged"));
		} else {
			setNotice(t("annotateAttachFailed"));
		}
	}, [outboxStatus, setOutboxStatus, setAnnotateDraft, t]);

	const fetchSnapshot = useCallback(
		async (targetId: string, scroll?: { readonly x: number; readonly y: number }) => {
			setReadingSnapshot(true);
			const res = await takeSnapshot({
				targetId,
				viewer: viewerRef.current,
				...(scroll === undefined ? {} : { scroll }),
			});
			setReadingSnapshot(false);
			if (!res.ok) {
				setNotice(res.error);
				return;
			}
			const shotId = uuidv7();
			const shot = {
				id: shotId,
				picture: res.picture,
				viewport: res.viewport,
				scroll: res.scroll,
			};
			setAnnotateDraft((prev) => {
				if (prev !== undefined && prev.targetId === targetId && scroll !== undefined) {
					return {
						...prev,
						url: res.url,
						title: res.title,
						takenAt: res.takenAt,
						shots: [...prev.shots, shot],
						activeShotId: shotId,
						nodes: res.nodes,
						partial: res.partial,
					};
				}
				return {
					targetId,
					url: res.url,
					title: res.title,
					takenAt: res.takenAt,
					shots: [shot],
					activeShotId: shotId,
					nodes: res.nodes,
					partial: res.partial,
					notes: [],
				};
			});
		},
		[setAnnotateDraft],
	);

	const enterAnnotate = useCallback(() => {
		if (selected === undefined) return;
		if (isDirect) {
			pendingAnnotateRef.current = selected;
			setModeOverrides((prev) => ({ ...prev, [selected]: "aside" }));
			setListing(false);
			setNotice(t("annotateSwitchingAside"));
			if (tab !== undefined && dirtyDirectRef.current.has(tab.id)) {
				dirtyDirectRef.current.delete(tab.id);
				void act({ targetId: tab.id, actions: [{ kind: "navigate", url: tab.url }] });
			}
			return;
		}
		if (!hasFrame) return;
		setListing(false);
		setNotice(undefined);
		setAnnotateMode("element");
		setAnnotating(true);
		void fetchSnapshot(selected);
	}, [selected, isDirect, hasFrame, tab, fetchSnapshot, t]);

	const exitAnnotate = useCallback(() => {
		setAnnotating(false);
		setAnnotateDraft(undefined);
		setReadingSnapshot(false);
		if (viewerRef.current > 0) void resumeStream(viewerRef.current);
	}, [setAnnotateDraft]);

	const addNote = useCallback(
		(note: Omit<AnnotateNote, "id" | "n">): string | undefined => {
			const id = uuidv7();
			setAnnotateDraft((prev) => {
				if (prev === undefined || prev.notes.length >= 8) return prev;
				return {
					...prev,
					notes: [...prev.notes, { ...note, id, n: prev.notes.length + 1 }],
				};
			});
			return id;
		},
		[setAnnotateDraft],
	);

	const updateNote = useCallback(
		(id: string, text: string, node?: MapNode) => {
			setAnnotateDraft((prev) => {
				if (prev === undefined) return prev;
				return {
					...prev,
					notes: prev.notes.map((each) => {
						if (each.id !== id) return each;
						if (node === undefined) return { ...each, text };
						const rect: [number, number, number, number] = [...node.rect];
						return {
							...each,
							text,
							node,
							rect,
							docRect: [rect[0] + each.scroll[0], rect[1] + each.scroll[1], rect[2], rect[3]],
						};
					}),
				};
			});
		},
		[setAnnotateDraft],
	);

	const deleteNote = useCallback(
		(id: string) => {
			setAnnotateDraft((prev) => {
				if (prev === undefined) return prev;
				return {
					...prev,
					notes: renumberNotes(prev.notes.filter((each) => each.id !== id)),
				};
			});
		},
		[setAnnotateDraft],
	);

	const sendNotes = async () => {
		if (annotateDraft === undefined || annotateDraft.notes.length === 0 || sendingPacket) return;
		setSendingPacket(true);
		try {
			const activeShot = annotateDraft.shots.find((s) => s.id === annotateDraft.activeShotId) ?? annotateDraft.shots[0];
			const viewport: readonly [number, number] = activeShot?.viewport ?? [1280, 960];
			const files = await buildPacketFiles({
				tabId: annotateDraft.targetId,
				url: annotateDraft.url,
				title: annotateDraft.title,
				viewport,
				takenAt: annotateDraft.takenAt,
				shots: annotateDraft.shots,
				activeShotId: annotateDraft.activeShotId,
				notes: annotateDraft.notes,
			});
			const id = uuidv7();
			pendingOutboxId.current = id;
			setOutbox({
				id,
				text: messageText(annotateDraft.notes, annotateDraft.url),
				files,
			});
			const isNarrow = window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 620;
			if (isNarrow && sessionTabs !== undefined) {
				const transcript = sessionTabs.views.find((v) => v.kind === "transcript");
				if (transcript !== undefined) sessionTabs.show(transcript.pane);
			}
		} catch (error) {
			setNotice(error instanceof Error ? error.message : String(error));
		} finally {
			setSendingPacket(false);
		}
	};

	/** Does one of the bar's actions, saying why when it fails. */
	const run = useCallback(async (action: BrowserAction, targetId?: string) => {
		setNotice(undefined);
		setBusy((now) => now + 1);
		const answer = await act({ ...(targetId === undefined ? {} : { targetId }), actions: [action] });
		setBusy((now) => now - 1);
		if (!answer.ok) setNotice(answer.error);
		return answer;
	}, []);

	const show = useCallback((id: string) => {
		retries.current = 0;
		pendingAnnotateRef.current = undefined;
		setDraft(false);
		setHasFrame(false);
		setAnnotating(false);
		setAnnotateDraft(undefined);
		// What was known of the last tab doesn't hold for this one.
		setStatus("connecting");
		setSelected(id);
	}, [setAnnotateDraft]);
	const setViewMode = useCallback(
		(next: ViewMode) => {
			if (selected === undefined || tab === undefined) return;
			pendingAnnotateRef.current = undefined;
			setModeOverrides((prev) => ({ ...prev, [selected]: next }));
			if (next === "direct" && annotating) {
				setAnnotating(false);
				setAnnotateDraft(undefined);
			}
			if (next === "aside" && dirtyDirectRef.current.has(selected)) {
				dirtyDirectRef.current.delete(selected);
				void run({ kind: "navigate", url: tab.url }, selected);
			}
		},
		[selected, tab, annotating, setAnnotateDraft, run],
	);
	const openAt = async (url: string) => {
		setOpening(url);
		const answer = await run({ kind: "newTab", url });
		setOpening(undefined);
		if (!answer.ok) return;
		const id = answer.targetId;
		if (id === undefined) return void load();
		setTabs((now) => [{ id, url, title: tabHost(url) || url, own: true }, ...(now ?? [])]);
		show(id);
	};
	const go = (typed: string): boolean => {
		const url = addressFor(typed);
		if (url === undefined) {
			setNotice(t("addressInvalid"));
			return false;
		}
		if (blank || selected === undefined) void openAt(url);
		else {
			const nextMode = resolveViewMode(url, modeOverride);
			setTabs((now) => now?.map((each) => (each.id === selected ? { ...each, url } : each)));
			if (nextMode === "direct") {
				dirtyDirectRef.current.add(selected);
				setIframeKey((now) => now + 1);
			} else {
				dirtyDirectRef.current.delete(selected);
				void run({ kind: "navigate", url }, selected);
			}
		}
		return true;
	};
	const navigateBack = () => {
		if (isDirect) {
			try {
				iframeRef.current?.contentWindow?.history.back();
			} catch {
				// Cross-origin iframe blocks history traversal; switch to Aside if needed.
			}
			return;
		}
		void run({ kind: "back" }, selected);
	};
	const navigateForward = () => {
		if (isDirect) {
			try {
				iframeRef.current?.contentWindow?.history.forward();
			} catch {
				// Cross-origin iframe blocks history traversal; switch to Aside if needed.
			}
			return;
		}
		void run({ kind: "forward" }, selected);
	};
	const navigateReload = () => {
		if (isDirect) {
			setIframeKey((now) => now + 1);
			return;
		}
		void run({ kind: "reload" }, selected);
	};
	const close = async (id: string) => {
		const answer = await run({ kind: "closeTab" }, id);
		if (!answer.ok) return;
		const left = tabs?.filter((each) => each.id !== id) ?? [];
		setTabs(left);
		if (id === selected) setStatus("connecting");
		setSelected((now) => (now === id ? left[0]?.id : now));
	};
	const retry = () => {
		retries.current = 0;
		setFailure(undefined);
		setStatus("connecting");
		setAttempt((now) => now + 1);
		void load();
	};
	const newTab = () => {
		setListing(false);
		setNotice(undefined);
		setDraft(true);
	};

	const onNav = useCallback(
		(nav: NavEvent) => {
			setTabs((now) => {
				const prev = now?.find((each) => each.id === selected);
				if (prev !== undefined && nav.url !== "" && prev.url !== nav.url && annotating) {
					setAnnotating(false);
					setAnnotateDraft(undefined);
				}
				return now?.map((each) => (each.id === selected ? { ...each, ...nav, title: nav.title || nav.url } : each));
			});
		},
		[selected, annotating, setAnnotateDraft],
	);
	const onLive = useCallback((next: Status) => {
		if (next === "live" || next === "background") retries.current = 0;
		setStatus(next);
	}, []);
	const onPopup = useCallback(
		(id: string) => {
			show(id);
			void load(id);
		},
		[show, load],
	);
	const onEnd = useCallback(
		(ended: BrowserFailure | undefined) => {
			// The tab was closed on the Mac: the next one shows.
			if (ended === undefined) return void load();
			if (retries.current >= RETRIES) return setFailure(ended);
			retries.current++;
			clearTimeout(retryTimer.current);
			retryTimer.current = setTimeout(() => setAttempt((now) => now + 1), RETRY_MS);
		},
		[load],
	);
	const onHello = useCallback((viewer: number) => {
		viewerRef.current = viewer;
	}, []);
	const onFrame = useCallback(
		(base64: string) => {
			lastFrameRef.current = base64;
			setHasFrame(true);
			if (selected !== undefined && pendingAnnotateRef.current === selected && activeMode === "aside") {
				pendingAnnotateRef.current = undefined;
				setNotice(undefined);
				setAnnotateMode("element");
				setAnnotating(true);
				void fetchSnapshot(selected);
			}
		},
		[selected, activeMode, fetchSnapshot],
	);
	const none = blank || tab === undefined || failure !== undefined;
	const connecting = failure === undefined && tabs === undefined;
	const waiting = failure === undefined && !isDirect && (busy > 0 || connecting || (!blank && status === "connecting"));
	const shown: Status = failure !== undefined ? "offline" : isDirect ? "direct" : blank && !connecting ? "live" : status;
	const count = tabs?.length ?? 0;

	const activeShot =
		annotateDraft?.shots.find((s) => s.id === annotateDraft.activeShotId) ?? annotateDraft?.shots[0];

	return (
		<div className={styles.root}>
			{annotating ? (
				<AnnotateBar
					mode={annotateMode}
					noteCount={annotateDraft?.notes.length ?? 0}
					reading={readingSnapshot}
					sending={sendingPacket}
					onMode={setAnnotateMode}
					onCancel={exitAnnotate}
					onSend={() => void sendNotes()}
				/>
			) : (
				<div className={styles.toolbar} data-busy={waiting}>
					<Tool label={t("back")} disabled={none} onClick={navigateBack}>
						<ArrowBackIcon />
					</Tool>
					<Tool label={t("forward")} disabled={none} onClick={navigateForward}>
						<span className={styles.flipped}>
							<ArrowBackIcon />
						</span>
					</Tool>
					<Tool label={t("reload")} disabled={none} onClick={navigateReload}>
						<RefreshIcon />
					</Tool>
					<Address
						key={blank ? "new" : selected}
						url={blank ? (opening ?? "") : (tab?.url ?? "")}
						disabled={tabs === undefined || failure !== undefined || opening !== undefined}
						fresh={draft}
						onOpen={go}
					/>
					<div className={styles.viewToggle} role="group" aria-label={t("viewMode")}>
						<button
							type="button"
							className={styles.viewBtn}
							aria-pressed={activeMode === "direct"}
							title={t("modeDirectHint")}
							disabled={none}
							onClick={() => setViewMode("direct")}
						>
							{t("modeDirect")}
						</button>
						<button
							type="button"
							className={styles.viewBtn}
							aria-pressed={activeMode === "aside"}
							title={t("modeAsideHint")}
							disabled={none}
							onClick={() => setViewMode("aside")}
						>
							{t("modeAside")}
						</button>
					</div>
					<button
						type="button"
						className={styles.tool}
						aria-label={isDirect ? t("annotateViaAside") : t("annotate")}
						title={isDirect ? t("annotateViaAside") : t("annotate")}
						aria-pressed={annotating}
						disabled={none || (!isDirect && !hasFrame)}
						onClick={enterAnnotate}
					>
						<EditSquareIcon />
					</button>
					<button
						ref={pill}
						type="button"
						className={styles.pill}
						aria-label={t("tabCount", count)}
						title={blank ? t("newTab") : tab?.title || t("tabs")}
						aria-haspopup="dialog"
						aria-expanded={listing}
						disabled={tabs === undefined}
						onClick={() => {
							setListing(!listing);
							if (!listing) void load(undefined, true);
						}}
					>
						<span className={styles.pillTitle}>{blank ? t("newTab") : tab?.title || t("untitled")}</span>
						<span className={styles.count}>{count}</span>
					</button>
					<span className={styles.wide}>
						<Tool label={t("newTab")} disabled={tabs === undefined} onClick={newTab}>
							<AddIcon />
						</Tool>
					</span>
				</div>
			)}
			<span className={styles.hidden} role="status">
				{liveAnnounce || t(`status-${shown}`)}
			</span>
			<div className={styles.main}>
				{notice !== undefined && (
					<p className={styles.notice} role="alert">
						{notice}
					</p>
				)}
				{failure !== undefined ? (
					<div className={styles.state} role="alert">
						<strong>
							{t(
								failure.code === "offline"
									? "offlineTitle"
									: failure.code === "approval"
										? "approvalTitle"
										: "failedTitle",
							)}
						</strong>
						<p>{failure.error}</p>
						{failure.code === "approval" && <p>{t("approvalHelp")}</p>}
						<button type="button" className={styles.action} onClick={retry}>
							{t("retry")}
						</button>
					</div>
				) : tabs === undefined ? (
					<div className={styles.state}>
						<strong>{t("connecting")}</strong>
					</div>
				) : opening !== undefined ? (
					<div className={styles.state} role="status">
						<strong>{t("opening", tabHost(opening) || opening)}</strong>
					</div>
				) : tab === undefined || draft ? (
					<div className={styles.state}>
						<strong>{t("newTab")}</strong>
						<p>{t("newTabHelp")}</p>
					</div>
				) : (
					<>
						{!isDirect && status === "background" && !annotating && (
							<div className={styles.background}>
								<span>{t("front")}</span>
								<button type="button" className={styles.action} onClick={() => void openAt(tab.url)}>
									{t("openCopy")}
								</button>
							</div>
						)}
						{isDirect && (
							<iframe
								key={`${tab.id}:${iframeKey}`}
								ref={iframeRef}
								className={styles.directFrame}
								src={normalizeUrl(tab.url) ?? tab.url}
								title={tab.title || tabHost(tab.url) || tab.url}
								sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
								allow="clipboard-read; clipboard-write; fullscreen"
								referrerPolicy="no-referrer-when-downgrade"
							/>
						)}
						<Stage
							key={tab.id}
							targetId={tab.id}
							attempt={attempt}
							frozen={annotating}
							paused={streamPaused}
							hidden={isDirect}
							onHello={onHello}
							onFrame={onFrame}
							onNav={onNav}
							onStatus={onLive}
							onEnd={onEnd}
							onNotice={setNotice}
							onPopup={onPopup}
						/>
						{annotating && (
							<AnnotateLayer
								shot={activeShot}
								nodes={annotateDraft?.nodes ?? []}
								notes={annotateDraft?.notes ?? []}
								mode={annotateMode}
								reading={readingSnapshot}
								fallbackPicture={lastFrameRef.current}
								onAddNote={addNote}
								onUpdateNote={updateNote}
								onDeleteNote={deleteNote}
								onScrollSnapshot={(scroll) => {
									if (selected !== undefined) void fetchSnapshot(selected, scroll);
								}}
								onAnnounce={setLiveAnnounce}
								onClose={exitAnnotate}
							/>
						)}
					</>
				)}
				{listing && tabs !== undefined && (
					<TabMenu
						tabs={tabs}
						selected={blank ? undefined : selected}
						onSelect={(id) => {
							setListing(false);
							if (blank || id !== selected) show(id);
						}}
						onOpen={newTab}
						onClose={(id) => void close(id)}
						onDismiss={() => {
							setListing(false);
							pill.current?.focus();
						}}
					/>
				)}
			</div>
		</div>
	);
}

function readTab(): string | undefined {
	try {
		return localStorage.getItem(TAB_STORAGE) ?? undefined;
	} catch {
		return undefined;
	}
}

function writeTab(id: string): void {
	try {
		localStorage.setItem(TAB_STORAGE, id);
	} catch {
		// Without storage it holds until the pane closes.
	}
}

/** Every tab, under the bar: those opened here (the panel closes them) before those of the Mac (it doesn't). */
function TabMenu(props: {
	readonly tabs: readonly BrowserTab[];
	readonly selected: string | undefined;
	readonly onSelect: (id: string) => void;
	readonly onOpen: () => void;
	readonly onClose: (id: string) => void;
	readonly onDismiss: () => void;
}) {
	const { tabs, selected } = props;
	const { t } = useMessages(messages);
	const [query, setQuery] = useState("");
	const menu = useRef<HTMLDivElement>(null);
	const searchable = tabs.length > SEARCH_FROM || query !== "";
	const listed = searchTabs(tabs, query);
	const own = listed.filter((each) => each.own === true);
	const mac = listed.filter((each) => each.own !== true);
	useEffect(() => {
		const at = menu.current;
		at?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: "nearest" });
		// On a phone the keyboard would cover the list.
		const first = matchMedia("(pointer: coarse)").matches ? undefined : at?.querySelector("input");
		(first ?? at)?.focus({ preventScroll: true });
	}, []);
	const row = (each: BrowserTab) => {
		const title = each.title || t("untitled");
		const host = tabHost(each.url);
		return (
			<div key={each.id} className={styles.tab} data-selected={each.id === selected}>
				<button
					type="button"
					className={styles.tabName}
					aria-pressed={each.id === selected}
					title={title}
					onClick={() => props.onSelect(each.id)}
				>
					<span className={styles.initial} aria-hidden="true">
						{tabInitial(each)}
					</span>
					<span className={styles.tabText}>
						<span className={styles.tabTitle}>{title}</span>
						{host !== "" && host !== title && <span className={styles.host}>{host}</span>}
					</span>
				</button>
				{each.own === true && (
					<button
						type="button"
						className={styles.tabClose}
						aria-label={t("closeTab", title)}
						title={t("closeTab", title)}
						onClick={() => props.onClose(each.id)}
					>
						<CloseIcon />
					</button>
				)}
			</div>
		);
	};
	return (
		<>
			<div className={styles.scrim} onPointerDown={props.onDismiss} />
			<div
				ref={menu}
				className={styles.menu}
				role="dialog"
				aria-label={t("tabs")}
				tabIndex={-1}
				onKeyDown={(event) => {
					if (event.key !== "Escape") return;
					event.stopPropagation();
					if (query !== "") setQuery("");
					else props.onDismiss();
				}}
			>
				<div className={styles.menuTop}>
					{searchable && (
						<input
							type="text"
							className={styles.search}
							aria-label={t("searchTabs")}
							placeholder={t("searchTabs")}
							value={query}
							autoCapitalize="off"
							autoComplete="off"
							spellCheck={false}
							onChange={(event) => setQuery(event.currentTarget.value)}
							onKeyDown={(event) => {
								const first = own[0] ?? mac[0];
								if (event.key === "Enter" && query !== "" && first !== undefined) props.onSelect(first.id);
							}}
						/>
					)}
					<button type="button" className={styles.newTab} onClick={props.onOpen}>
						<AddIcon />
						{t("newTab")}
					</button>
				</div>
				<div className={styles.list}>
					{own.length > 0 && <p className={styles.group}>{t("ownTabs")}</p>}
					{own.map(row)}
					{mac.length > 0 && <p className={styles.group}>{t("macTabs")}</p>}
					{mac.map(row)}
					{listed.length === 0 && query !== "" && <p className={styles.group}>{t("noMatch")}</p>}
				</div>
			</div>
		</>
	);
}

function Tool(props: {
	readonly label: string;
	readonly disabled?: boolean;
	readonly onClick: () => void;
	readonly children: ReactNode;
}) {
	return (
		<button
			type="button"
			className={styles.tool}
			aria-label={props.label}
			title={props.label}
			disabled={props.disabled}
			onClick={props.onClick}
		>
			{props.children}
		</button>
	);
}

/** The address: the page's own, until the person types another. `fresh`: a new tab, ready to type in. */
function Address(props: {
	readonly url: string;
	readonly disabled: boolean;
	readonly fresh: boolean;
	/** Whether it was one to open. */
	readonly onOpen: (typed: string) => boolean;
}) {
	const { t } = useMessages(messages);
	const [typed, setTyped] = useState<string | undefined>();
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (props.fresh) input.current?.focus({ preventScroll: true });
	}, [props.fresh]);
	return (
		<form
			className={styles.address}
			onSubmit={(event) => {
				event.preventDefault();
				if (!props.onOpen(typed ?? props.url)) return;
				setTyped(undefined);
				input.current?.blur();
			}}
		>
			<input
				ref={input}
				aria-label={t("address")}
				placeholder={t("addressHint")}
				value={typed ?? (props.url === "about:blank" ? "" : props.url)}
				disabled={props.disabled}
				autoCapitalize="off"
				autoComplete="off"
				autoCorrect="off"
				spellCheck={false}
				inputMode="url"
				enterKeyHint="go"
				onFocus={(event) => event.currentTarget.select()}
				onChange={(event) => setTyped(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.key !== "Escape") return;
					event.stopPropagation();
					setTyped(undefined);
					event.currentTarget.blur();
				}}
			/>
		</form>
	);
}

const HOVER_MS = 120;
const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/u.test(navigator.platform);

/** The tab's picture and the input over it: streams while it is mounted and this page shows. */
function Stage(props: {
	readonly targetId: string;
	/** Another starts the stream again; the last picture stays meanwhile. */
	readonly attempt: number;
	/** When true (Annotate mode), stage is inert and sends no input or resize RPCs. */
	readonly frozen: boolean;
	/** When true (Direct iframe mode or side panel hidden), soft-pauses the stream so 0 RPCs burn. */
	readonly paused: boolean;
	/** When true (Direct iframe mode), hides the canvas stage without unmounting it. */
	readonly hidden: boolean;
	readonly onHello: (viewer: number) => void;
	readonly onFrame: (base64: string) => void;
	readonly onNav: (nav: NavEvent) => void;
	readonly onStatus: (status: Status) => void;
	readonly onEnd: (failure: BrowserFailure | undefined) => void;
	readonly onNotice: (notice: string | undefined) => void;
	readonly onPopup: (id: string) => void;
}) {
	const { targetId, attempt, frozen, paused, hidden, onHello, onFrame, onNav, onStatus, onEnd, onNotice, onPopup } = props;
	const { t } = useMessages(messages);
	const stage = useRef<HTMLDivElement>(null);
	const canvas = useRef<HTMLCanvasElement>(null);
	const keyboard = useRef<HTMLTextAreaElement>(null);
	const meta = useRef<FrameMeta | undefined>(undefined);
	const viewerRef = useRef(0);
	const touch = useRef<{ readonly x: number; readonly y: number } | undefined>(undefined);
	const touched = useRef(false);
	const frozenRef = useRef(frozen);
	frozenRef.current = frozen;
	const pausedRef = useRef(paused);
	pausedRef.current = paused;
	const callbacksRef = useRef({ onHello, onFrame, onNav, onStatus, onEnd, onPopup });
	callbacksRef.current = { onHello, onFrame, onNav, onStatus, onEnd, onPopup };
	const lastSizeRef = useRef<{ readonly width: number; readonly height: number } | undefined>(undefined);
	const [size, setSize] = useState<string | undefined>();
	const [showing, setShowing] = useState(!document.hidden);
	const [started, setStarted] = useState(!paused);
	const [hasFrame, setHasFrame] = useState(false);
	const [editing, setEditing] = useState(false);
	const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(hover.current), []);
	const rawSend = useMemo(() => inputSender(targetId, (failure) => onNotice(failure.error)), [targetId, onNotice]);
	const send = useCallback(
		(action: BrowserAction) => {
			if (frozenRef.current || pausedRef.current) return;
			rawSend(action);
		},
		[rawSend],
	);

	// Don't open an Aside stream at all while starting in Direct iframe mode or hidden.
	useEffect(() => {
		if (!paused && !started) setStarted(true);
	}, [paused, started]);

	// Soft-pause / resume the warm SSE stream instead of tearing it down on hide or mode switch.
	useEffect(() => {
		const viewer = viewerRef.current;
		if (viewer <= 0) return;
		if (paused) void pauseStream(viewer);
		else if (!frozenRef.current) void resumeStream(viewer);
	}, [paused]);

	useEffect(() => {
		const follow = () => setShowing(!document.hidden);
		document.addEventListener("visibilitychange", follow);
		return () => document.removeEventListener("visibilitychange", follow);
	}, []);

	useEffect(() => {
		const at = stage.current;
		if (at === null) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const measure = () => {
			if (frozenRef.current || pausedRef.current) return;
			// Ignore hidden 0x0 measurements so keeping the panel mounted never resizes the tab to fallback dimensions.
			if (at.clientWidth <= 0 || at.clientHeight <= 0) return;
			const nextW = streamSide(at.clientWidth, 1280);
			const nextH = streamSide(at.clientHeight, 960);
			const prev = lastSizeRef.current;
			if (
				prev !== undefined &&
				Math.abs(nextW - prev.width) < RESIZE_THRESHOLD_PX &&
				Math.abs(nextH - prev.height) < RESIZE_THRESHOLD_PX
			) {
				return;
			}
			lastSizeRef.current = { width: nextW, height: nextH };
			// The page is laid out at this size: a phone gets the site's phone layout.
			setSize(`${nextW}x${nextH}`);
		};
		measure();
		const watch = new ResizeObserver(() => {
			clearTimeout(timer);
			timer = setTimeout(measure, RESIZE_DEBOUNCE_MS);
		});
		watch.observe(at);
		return () => {
			clearTimeout(timer);
			watch.disconnect();
		};
	}, [paused]);

	useEffect(() => {
		if (!started || size === undefined || !showing) return;
		const [width = 0, height = 0] = size.split("x").map(Number);
		const ended = new AbortController();
		let background = false;
		let drawing = false;
		let next: FrameEvent | undefined;
		const draw = async () => {
			if (drawing) return;
			drawing = true;
			while (next !== undefined && !ended.signal.aborted) {
				const frame = next;
				next = undefined;
				try {
					const bytes = Uint8Array.from(atob(frame.data), (char) => char.charCodeAt(0));
					const picture = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
					const on = canvas.current;
					if (on !== null && !ended.signal.aborted) {
						if (on.width !== picture.width) on.width = picture.width;
						if (on.height !== picture.height) on.height = picture.height;
						on.getContext("2d")?.drawImage(picture, 0, 0);
						meta.current = frame;
						setHasFrame(true);
						setEditing(frame.editing === true);
						callbacksRef.current.onFrame(frame.data);
						callbacksRef.current.onStatus(background ? "background" : "live");
					}
					picture.close();
				} catch {
					// A picture that can't be read: the next one replaces it.
				}
			}
			drawing = false;
		};
		callbacksRef.current.onStatus("connecting");
		void followStream(
			targetId,
			{ width, height },
			{
				hello: ({ viewer }) => {
					viewerRef.current = viewer;
					callbacksRef.current.onHello(viewer);
					if (pausedRef.current || frozenRef.current) void pauseStream(viewer);
				},
				frame: (frame) => {
					next = frame;
					void draw();
				},
				nav: (nav) => callbacksRef.current.onNav(nav),
				visibility: ({ visible }) => {
					background = visible;
					if (visible) callbacksRef.current.onStatus("background");
				},
				popup: ({ targetId: id }) => callbacksRef.current.onPopup(id),
			},
			ended.signal,
		).then((failure) => {
			if (!ended.signal.aborted) callbacksRef.current.onEnd(failure);
		});
		return () => {
			viewerRef.current = 0;
			ended.abort();
		};
		// biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is when, not what; callbacks live in `callbacksRef`.
	}, [started, targetId, attempt, size, showing]);

	const pointAt = (event: { readonly clientX: number; readonly clientY: number }, clamp: boolean) => {
		if (canvas.current === null || meta.current === undefined) return undefined;
		return mapPoint({ x: event.clientX, y: event.clientY }, canvas.current.getBoundingClientRect(), meta.current, clamp);
	};

	const mouse = (event: MouseEvent, type: "mousePressed" | "mouseReleased" | "mouseMoved") => {
		const point = pointAt(event, type === "mouseReleased" || (type === "mouseMoved" && event.buttons !== 0));
		if (point === undefined) return;
		send({
			kind: "mouse",
			type,
			...point,
			button:
				type === "mouseMoved"
					? event.buttons & 1 ? "left" : event.buttons & 2 ? "right" : event.buttons & 4 ? "middle" : "none"
					: buttonName(event.button),
			buttons: event.buttons,
			modifiers: modifierMask(event),
			...(type === "mouseMoved" ? {} : { clickCount: Math.min(3, Math.max(1, event.detail)) }),
		});
	};

	useEffect(() => {
		const at = stage.current;
		if (at === null) return;
		// React's wheel listener is passive: it couldn't keep the pane from scrolling.
		const wheel = (event: WheelEvent) => {
			event.preventDefault();
			const frame = meta.current;
			if (canvas.current === null || frame === undefined) return;
			const point = mapPoint({ x: event.clientX, y: event.clientY }, canvas.current.getBoundingClientRect(), frame);
			if (point === undefined) return;
			send({
				kind: "mouse",
				type: "mouseWheel",
				...point,
				deltaX: wheelPixels(event.deltaX, event.deltaMode, frame.deviceWidth),
				deltaY: wheelPixels(event.deltaY, event.deltaMode, frame.deviceHeight),
				modifiers: modifierMask(event),
			});
		};
		at.addEventListener("wheel", wheel, { passive: false });
		return () => at.removeEventListener("wheel", wheel);
	}, [send]);

	/** A finger's drag scrolls; its tap comes as the mouse events the browser makes of it. */
	const drag = (event: PointerEvent) => {
		const from = touch.current;
		if (event.pointerType !== "touch" || from === undefined) return;
		const [now, before] = [pointAt(event, true), pointAt({ clientX: from.x, clientY: from.y }, true)];
		touch.current = { x: event.clientX, y: event.clientY };
		if (now === undefined || before === undefined) return;
		send({ kind: "mouse", type: "mouseWheel", ...now, deltaX: before.x - now.x, deltaY: before.y - now.y });
	};

	const key = (event: KeyboardEvent, type: "keyDown" | "keyUp") => {
		if (event.nativeEvent.isComposing || event.key === "Process") return;
		if (event.key === "Escape" && event.shiftKey) {
			keyboard.current?.blur();
			event.stopPropagation();
			return;
		}
		const action = keyAction(event, type, MAC);
		if (action === undefined) return;
		event.preventDefault();
		event.stopPropagation();
		send(action);
		// A Mac's browser tells of no key let go while Cmd is held.
		if (type === "keyDown" && event.metaKey && action.kind === "key") send({ ...action, type: "keyUp" });
	};

	/** What the keys didn't bring: a paste, an input method, a phone's keyboard. */
	const typed = () => {
		const at = keyboard.current;
		if (at === null || at.value === "") return;
		send({ kind: "text", text: at.value.slice(0, 20_000) });
		at.value = "";
	};

	return (
		<div
			ref={stage}
			className={hidden ? `${styles.stage} ${styles.stageHidden}` : styles.stage}
			data-frozen={frozen}
			inert={frozen || hidden}
			onPointerDown={(event) => {
				if (event.target !== event.currentTarget && event.target !== canvas.current) return;
				event.currentTarget.setPointerCapture(event.pointerId);
				touched.current = event.pointerType === "touch";
				if (event.pointerType === "touch") touch.current = { x: event.clientX, y: event.clientY };
			}}
			onPointerMove={drag}
			onPointerUp={() => {
				touch.current = undefined;
			}}
			onPointerCancel={() => {
				touch.current = undefined;
			}}
			onMouseDown={(event) => {
				event.preventDefault();
				clearTimeout(hover.current);
				// A tap raises a phone's keyboard only where the person asks for it.
				if (!touched.current) keyboard.current?.focus({ preventScroll: true });
				mouse(event, "mousePressed");
			}}
			onMouseUp={(event) => mouse(event, "mouseReleased")}
			onMouseMove={(event) => {
				clearTimeout(hover.current);
				if (event.buttons !== 0) mouse(event, "mouseMoved");
				else if (!touched.current) {
					// Where the pointer rests, menus open; every move on the way would only hold up what follows.
					const at = event;
					hover.current = setTimeout(() => mouse(at, "mouseMoved"), HOVER_MS);
				}
			}}
			onMouseLeave={() => clearTimeout(hover.current)}
			onContextMenu={(event) => event.preventDefault()}
		>
			<canvas ref={canvas} className={styles.picture} />
			{!hasFrame && (
				<div className={styles.loadingOverlay} role="status" aria-live="polite">
					<span className={styles.spinner} aria-hidden="true" />
					<strong>{t("loadingFrame")}</strong>
				</div>
			)}
			{editing && (
				<button
					type="button"
					className={styles.type}
					aria-label={t("type")}
					onMouseDown={(event) => event.stopPropagation()}
					onMouseUp={(event) => event.stopPropagation()}
					onClick={() => keyboard.current?.focus({ preventScroll: true })}
				>
					<KeyboardIcon />
				</button>
			)}
			<textarea
				ref={keyboard}
				className={styles.keyboard}
				aria-label={t("stage")}
				autoCapitalize="off"
				autoComplete="off"
				autoCorrect="off"
				spellCheck={false}
				onKeyDown={(event) => key(event, "keyDown")}
				onKeyUp={(event) => key(event, "keyUp")}
				onCompositionEnd={typed}
				onInput={(event) => {
					if (!(event.nativeEvent as InputEvent).isComposing) typed();
				}}
			/>
		</div>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: BrowserPaneToken,
			title: messages.message("title"),
			icon: PublicIcon,
			component: BrowserPane,
			// Kept mounted across side-panel switches; soft-pauses the stream while hidden.
			keepMounted: true,
		}),
	]);
	composerPart(self, { slot: "below", part: browserWeb.id("deliver"), component: DeliverPart });
	self.contribute(Translations, messages.translations);
});
