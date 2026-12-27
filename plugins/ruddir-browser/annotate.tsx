// Local Annotate overlay: 60fps hover highlight via SVG ref, click-to-pin, drag-to-box, numbered notes.
// Zero extra RPCs during hovering, pinning, drawing, or editing; scroll costs at most 1 RPC after 250 ms rest.

import { Popover } from "@earendil-works/elanor-react";
import { AddIcon, CloseIcon, ConfirmPopover, DeleteIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type KeyboardEvent,
	type PointerEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import styles from "./browser.module.css";
import {
	type AnnotateNote,
	type MapNode,
	MAX_NOTES,
	type StoredShot,
} from "./contract.ts";
import {
	boxCovers,
	chainAt,
	hitTest,
	nodeDisplayName,
	toDocument,
	toViewport,
	type TupleRect,
} from "./helpers.ts";
import { messages } from "./messages.ts";

export type AnnotateMode = "element" | "box";

const MIN_BOX_PX = 8;
const SCROLL_DEBOUNCE_MS = 250;
const INTERACTIVE_TAGS = new Set(["a", "button", "input", "select", "textarea", "h1", "h2", "h3", "h4"]);

/** Fits the page image inside `box` exactly like `object-fit: contain`. */
function fitContain(
	boxW: number,
	boxH: number,
	pageW: number,
	pageH: number,
): { left: number; top: number; width: number; height: number; scale: number } {
	if (!(boxW > 0 && boxH > 0 && pageW > 0 && pageH > 0)) {
		return { left: 0, top: 0, width: 0, height: 0, scale: 1 };
	}
	const scale = Math.min(boxW / pageW, boxH / pageH);
	const width = pageW * scale;
	const height = pageH * scale;
	return { left: (boxW - width) / 2, top: (boxH - height) / 2, width, height, scale };
}

export function AnnotateBar(props: {
	readonly mode: AnnotateMode;
	readonly noteCount: number;
	readonly reading: boolean;
	readonly sending: boolean;
	readonly onMode: (mode: AnnotateMode) => void;
	readonly onCancel: () => void;
	readonly onSend: () => void;
}) {
	const { mode, noteCount, reading, sending, onMode, onCancel, onSend } = props;
	const { t } = useMessages(messages);
	const cancelBtn = (
		<button type="button" className={styles.annotateBarBtn} onClick={noteCount === 0 ? onCancel : undefined}>
			<span className={styles.wide}>{t("annotateCancel")}</span>
			<span className={styles.narrowOnly}>
				<CloseIcon />
			</span>
		</button>
	);
	return (
		<div className={styles.annotateBar} data-busy={reading || sending} role="toolbar" aria-label={t("annotate")}>
			<div className={styles.modeToggle} role="group">
				<button
					type="button"
					className={styles.modeBtn}
					aria-pressed={mode === "element"}
					onClick={() => onMode("element")}
				>
					{t("annotateElement")}
				</button>
				<button
					type="button"
					className={styles.modeBtn}
					aria-pressed={mode === "box"}
					onClick={() => onMode("box")}
				>
					{t("annotateBox")}
				</button>
			</div>
			<span className={styles.annotateCount}>{t("annotateNotesCount", noteCount)}</span>
			<div className={styles.annotateBarSpacer} />
			{noteCount > 0 ? (
				<ConfirmPopover
					trigger={
						<button type="button" className={styles.annotateBarBtn} aria-label={t("annotateCancel")}>
							<span className={styles.wide}>{t("annotateCancel")}</span>
							<span className={styles.narrowOnly}>
								<CloseIcon />
							</span>
						</button>
					}
					title={t("annotateDiscardTitle", noteCount)}
					text={t("annotateDiscardText")}
					act={t("annotateDiscardAct")}
					onConfirm={async () => {
						onCancel();
					}}
				/>
			) : (
				cancelBtn
			)}
			<button
				type="button"
				className={styles.annotateSend}
				disabled={noteCount === 0 || reading || sending}
				onClick={onSend}
			>
				<span className={styles.wide}>{t("annotateSend")}</span>
				<span className={styles.narrowOnly}>{t("annotateSendCount", noteCount)}</span>
			</button>
		</div>
	);
}

export function AnnotateLayer(props: {
	readonly shot: StoredShot | undefined;
	readonly nodes: readonly MapNode[];
	readonly notes: readonly AnnotateNote[];
	readonly mode: AnnotateMode;
	readonly reading: boolean;
	readonly fallbackPicture?: string;
	readonly onAddNote: (note: Omit<AnnotateNote, "id" | "n">) => string | undefined;
	readonly onUpdateNote: (id: string, text: string, node?: MapNode) => void;
	readonly onDeleteNote: (id: string) => void;
	readonly onScrollSnapshot: (scroll: { readonly x: number; readonly y: number }) => void;
	readonly onAnnounce: (text: string) => void;
	readonly onClose: () => void;
}) {
	const { shot, nodes, notes, mode, reading, onAddNote, onUpdateNote, onDeleteNote, onScrollSnapshot, onAnnounce, onClose } = props;
	const { t } = useMessages(messages);
	const hostRef = useRef<HTMLDivElement>(null);
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const hoverRectRef = useRef<SVGRectElement>(null);
	const dragRectRef = useRef<SVGRectElement>(null);
	const hoverLabelRef = useRef<HTMLDivElement>(null);
	const rafRef = useRef<number>(0);
	const pointerPosRef = useRef<{ x: number; y: number } | undefined>(undefined);
	const dragStartRef = useRef<{ x: number; y: number; pointerId: number } | undefined>(undefined);
	const touchScrollRef = useRef<{ y: number; x: number } | undefined>(undefined);
	const scrollOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
	const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	const [hostSize, setHostSize] = useState({ width: 0, height: 0 });
	const [editingId, setEditingId] = useState<string | undefined>();
	const [editingPoint, setEditingPoint] = useState<{ x: number; y: number } | undefined>();
	const [isCompact, setIsCompact] = useState(
		() => typeof window !== "undefined" && (window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 620),
	);
	const [kbIndex, setKbIndex] = useState(-1);

	const pageW = shot?.viewport[0] ?? 1280;
	const pageH = shot?.viewport[1] ?? 960;
	const scroll = shot?.scroll ?? [0, 0];

	const fit = useMemo(
		() => fitContain(hostSize.width, hostSize.height, pageW, pageH),
		[hostSize.width, hostSize.height, pageW, pageH],
	);

	// Track container dimensions & touch/compact mode.
	useEffect(() => {
		const el = hostRef.current;
		if (el === null) return;
		const measure = () => {
			setHostSize({ width: el.clientWidth, height: el.clientHeight });
			setIsCompact(window.matchMedia("(pointer: coarse)").matches || el.clientWidth < 620);
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);

	// Draw frozen screenshot whenever `shot` changes.
	useEffect(() => {
		const picture = shot?.picture ?? props.fallbackPicture;
		const canvas = canvasRef.current;
		if (picture === undefined || canvas === null) return;
		let alive = true;
		const bytes = Uint8Array.from(atob(picture), (c) => c.charCodeAt(0));
		void createImageBitmap(new Blob([bytes], { type: "image/jpeg" }))
			.then((bitmap) => {
				if (!alive) {
					bitmap.close();
					return;
				}
				if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
				if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
				canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
				bitmap.close();
			})
			.catch(() => undefined);
		scrollOffsetRef.current = { x: 0, y: 0 };
		return () => {
			alive = false;
		};
	}, [shot?.picture, props.fallbackPicture]);

	// Escape closes the editor first, then exits Annotate.
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			if (editingId !== undefined) setEditingId(undefined);
			else onClose();
		};
		window.addEventListener("keydown", onKey, { capture: true });
		return () => window.removeEventListener("keydown", onKey, { capture: true });
	}, [editingId, onClose]);

	// Clear hover rect when switching modes or while reading.
	useEffect(() => {
		const rect = hoverRectRef.current;
		const label = hoverLabelRef.current;
		if (rect !== null) rect.setAttribute("visibility", "hidden");
		if (label !== null) label.style.opacity = "0";
	}, [mode, reading]);

	const toPageCoords = useCallback(
		(clientX: number, clientY: number): { x: number; y: number } | undefined => {
			const el = hostRef.current;
			if (el === null || fit.width <= 0 || fit.height <= 0) return undefined;
			const bounds = el.getBoundingClientRect();
			const x = (clientX - bounds.left - fit.left) / fit.scale;
			const y = (clientY - bounds.top - fit.top) / fit.scale;
			if (x < 0 || y < 0 || x > pageW || y > pageH) return undefined;
			return { x, y };
		},
		[fit, pageW, pageH],
	);

	// rAF-throttled hover highlight — zero React state updates per pointermove!
	const scheduleHover = useCallback(() => {
		if (rafRef.current !== 0) return;
		rafRef.current = requestAnimationFrame(() => {
			rafRef.current = 0;
			const rectEl = hoverRectRef.current;
			const labelEl = hoverLabelRef.current;
			const pos = pointerPosRef.current;
			if (rectEl === null || pos === undefined || reading || mode !== "element") {
				if (rectEl !== null) rectEl.setAttribute("visibility", "hidden");
				if (labelEl !== null) labelEl.style.opacity = "0";
				return;
			}
			const idx = hitTest(nodes, pos);
			if (idx < 0) {
				rectEl.setAttribute("visibility", "hidden");
				if (labelEl !== null) labelEl.style.opacity = "0";
				return;
			}
			const node = nodes[idx]!;
			const [x, y, w, h] = node.rect;
			rectEl.setAttribute("x", String(x));
			rectEl.setAttribute("y", String(y));
			rectEl.setAttribute("width", String(w));
			rectEl.setAttribute("height", String(h));
			rectEl.setAttribute("visibility", "visible");
			if (labelEl !== null) {
				labelEl.textContent = nodeDisplayName(node);
				labelEl.style.opacity = "1";
				labelEl.style.left = `${Math.max(4, Math.min(fit.width - 140, x * fit.scale))}px`;
				labelEl.style.top = `${Math.max(4, y * fit.scale - 24)}px`;
			}
		});
	}, [nodes, reading, mode, fit.scale, fit.width]);

	useEffect(() => () => {
		cancelAnimationFrame(rafRef.current);
		clearTimeout(scrollTimerRef.current);
	}, []);

	const scheduleScroll = useCallback(
		(dx: number, dy: number) => {
			if (reading || shot === undefined) return;
			scrollOffsetRef.current.x = Math.max(0, scroll[0] + dx);
			scrollOffsetRef.current.y = Math.max(0, scroll[1] + dy);
			clearTimeout(scrollTimerRef.current);
			scrollTimerRef.current = setTimeout(() => {
				onScrollSnapshot({ x: scrollOffsetRef.current.x, y: scrollOffsetRef.current.y });
			}, SCROLL_DEBOUNCE_MS);
		},
		[reading, shot, scroll, onScrollSnapshot],
	);

	// Wheel scrolls locally and schedules one debounced snapshot RPC.
	useEffect(() => {
		const el = hostRef.current;
		if (el === null) return;
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			const dx = event.deltaMode === 1 ? event.deltaX * 16 : event.deltaX;
			const dy = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
			scheduleScroll(dx, dy);
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	}, [scheduleScroll]);

	const pinNodeAt = (point: { x: number; y: number }) => {
		if (shot === undefined || reading) return;
		if (notes.length >= MAX_NOTES) {
			onAnnounce(t("annotateMaxNotes"));
			return;
		}
		const idx = hitTest(nodes, point);
		if (idx < 0) return;
		const node = nodes[idx]!;
		const rect: TupleRect = [...node.rect];
		const id = onAddNote({
			kind: "element",
			docRect: toDocument(rect, scroll),
			scroll: [...scroll],
			rect,
			text: "",
			snapshotId: shot.id,
			node,
		});
		if (id !== undefined) {
			setEditingId(id);
			setEditingPoint(point);
			onAnnounce(t("annotateAddedNote", notes.length + 1, nodeDisplayName(node)));
		}
	};

	const pinBox = (a: { x: number; y: number }, b: { x: number; y: number }) => {
		if (shot === undefined || reading) return;
		if (notes.length >= MAX_NOTES) {
			onAnnounce(t("annotateMaxNotes"));
			return;
		}
		const x = Math.round(Math.min(a.x, b.x));
		const y = Math.round(Math.min(a.y, b.y));
		const w = Math.round(Math.abs(b.x - a.x));
		const h = Math.round(Math.abs(b.y - a.y));
		const rect: TupleRect = [x, y, w, h];
		const covered = boxCovers(nodes, rect).slice(0, 6).map((n) => ({
			selector: n.selector,
			tag: n.tag,
			text: n.text,
		}));
		const id = onAddNote({
			kind: "box",
			docRect: toDocument(rect, scroll),
			scroll: [...scroll],
			rect,
			text: "",
			snapshotId: shot.id,
			covers: covered,
		});
		if (id !== undefined) {
			setEditingId(id);
			setEditingPoint({ x: x + w / 2, y: y + h / 2 });
			onAnnounce(t("annotateAddedNote", notes.length + 1, t("annotateBoxLabel")));
		}
	};

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		if (reading || shot === undefined) return;
		if ((event.target as HTMLElement).closest(`.${styles.noteBadge}, .${styles.noteEditor}`) !== null) return;
		const pt = toPageCoords(event.clientX, event.clientY);
		if (pt === undefined) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		if (event.pointerType === "touch" && mode === "element") {
			touchScrollRef.current = { x: event.clientX, y: event.clientY };
		}
		dragStartRef.current = { x: pt.x, y: pt.y, pointerId: event.pointerId };
	};

	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const pt = toPageCoords(event.clientX, event.clientY);
		if (event.pointerType !== "touch" && pt !== undefined) {
			pointerPosRef.current = pt;
			scheduleHover();
		}
		if (touchScrollRef.current !== undefined && event.pointerType === "touch" && mode === "element") {
			const dx = touchScrollRef.current.x - event.clientX;
			const dy = touchScrollRef.current.y - event.clientY;
			if (Math.abs(dy) > 10 || Math.abs(dx) > 10) {
				touchScrollRef.current = { x: event.clientX, y: event.clientY };
				dragStartRef.current = undefined;
				scheduleScroll(dx / Math.max(fit.scale, 0.25), dy / Math.max(fit.scale, 0.25));
			}
			return;
		}
		const start = dragStartRef.current;
		const dragEl = dragRectRef.current;
		if (start !== undefined && pt !== undefined && dragEl !== null) {
			const w = Math.abs(pt.x - start.x);
			const h = Math.abs(pt.y - start.y);
			if (w >= MIN_BOX_PX || h >= MIN_BOX_PX) {
				dragEl.setAttribute("x", String(Math.min(start.x, pt.x)));
				dragEl.setAttribute("y", String(Math.min(start.y, pt.y)));
				dragEl.setAttribute("width", String(w));
				dragEl.setAttribute("height", String(h));
				dragEl.setAttribute("visibility", "visible");
			}
		}
	};

	const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
		const start = dragStartRef.current;
		dragStartRef.current = undefined;
		touchScrollRef.current = undefined;
		if (dragRectRef.current !== null) dragRectRef.current.setAttribute("visibility", "hidden");
		if (start === undefined) return;
		const pt = toPageCoords(event.clientX, event.clientY) ?? { x: start.x, y: start.y };
		const w = Math.abs(pt.x - start.x);
		const h = Math.abs(pt.y - start.y);
		if (mode === "box" || w >= MIN_BOX_PX || h >= MIN_BOX_PX) {
			if (w >= MIN_BOX_PX || h >= MIN_BOX_PX) pinBox(start, pt);
			else pinNodeAt(pt);
		} else {
			pinNodeAt(pt);
		}
	};

	// Keyboard Tab cycling through mapped interactive elements.
	const interactiveNodes = useMemo(
		() => nodes.filter((n) => INTERACTIVE_TAGS.has(n.tag) || n.role !== ""),
		[nodes],
	);

	const onLayerKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (mode !== "element" || reading || editingId !== undefined) return;
		if (event.key === "Tab" && interactiveNodes.length > 0) {
			event.preventDefault();
			const next = event.shiftKey
				? (kbIndex <= 0 ? interactiveNodes.length - 1 : kbIndex - 1)
				: (kbIndex + 1) % interactiveNodes.length;
			setKbIndex(next);
			const node = interactiveNodes[next]!;
			const rectEl = hoverRectRef.current;
			if (rectEl !== null) {
				rectEl.setAttribute("x", String(node.rect[0]));
				rectEl.setAttribute("y", String(node.rect[1]));
				rectEl.setAttribute("width", String(node.rect[2]));
				rectEl.setAttribute("height", String(node.rect[3]));
				rectEl.setAttribute("visibility", "visible");
			}
			onAnnounce(nodeDisplayName(node));
		} else if (event.key === "Enter" && kbIndex >= 0 && interactiveNodes[kbIndex] !== undefined) {
			event.preventDefault();
			const node = interactiveNodes[kbIndex]!;
			pinNodeAt({ x: node.rect[0] + node.rect[2] / 2, y: node.rect[1] + node.rect[3] / 2 });
		}
	};

	const editingNote = notes.find((each) => each.id === editingId);
	const editingChain = useMemo(() => {
		if (editingNote === undefined || editingNote.kind !== "element") return [];
		const center = editingPoint ?? {
			x: editingNote.rect[0] + editingNote.rect[2] / 2,
			y: editingNote.rect[1] + editingNote.rect[3] / 2,
		};
		return chainAt(nodes, center);
	}, [editingNote, editingPoint, nodes]);

	const stepEditingNode = (delta: -1 | 1) => {
		if (editingNote === undefined || editingChain.length === 0) return;
		const currentIdx = editingChain.findIndex((nodeIdx) => {
			const candidate = nodes[nodeIdx];
			return candidate !== undefined && candidate.selector.join(",") === editingNote.node?.selector.join(",");
		});
		const nextPos = Math.min(
			editingChain.length - 1,
			Math.max(0, (currentIdx < 0 ? 0 : currentIdx) + delta),
		);
		const nextNode = nodes[editingChain[nextPos]!];
		if (nextNode !== undefined) {
			onUpdateNote(editingNote.id, editingNote.text, nextNode);
		}
	};

	return (
		<div
			ref={hostRef}
			className={styles.annotateLayer}
			tabIndex={0}
			onKeyDown={onLayerKeyDown}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={() => {
				dragStartRef.current = undefined;
				touchScrollRef.current = undefined;
			}}
			onPointerLeave={() => {
				if (hoverRectRef.current !== null) hoverRectRef.current.setAttribute("visibility", "hidden");
				if (hoverLabelRef.current !== null) hoverLabelRef.current.style.opacity = "0";
			}}
		>
			<div
				className={styles.annotateFrame}
				style={{
					left: `${fit.left}px`,
					top: `${fit.top}px`,
					width: `${fit.width}px`,
					height: `${fit.height}px`,
				}}
			>
				<canvas ref={canvasRef} className={styles.annotateCanvas} />
				<svg
					className={styles.annotateSvg}
					viewBox={`0 0 ${pageW} ${pageH}`}
					preserveAspectRatio="none"
					aria-hidden="true"
				>
					<rect
						ref={hoverRectRef}
						className={styles.hoverOutline}
						visibility="hidden"
						vectorEffect="non-scaling-stroke"
					/>
					<rect
						ref={dragRectRef}
						className={styles.dragOutline}
						visibility="hidden"
						vectorEffect="non-scaling-stroke"
					/>
					{notes.map((note) => {
						const [x, y, w, h] = toViewport(note.docRect, scroll);
						if (x + w < 0 || y + h < 0 || x > pageW || y > pageH) return null;
						return (
							<rect
								key={note.id}
								className={styles.noteOutline}
								x={x}
								y={y}
								width={w}
								height={h}
								vectorEffect="non-scaling-stroke"
							/>
						);
					})}
				</svg>
				<div ref={hoverLabelRef} className={styles.hoverLabel} aria-hidden="true" />
				{notes.map((note) => {
					const [x, y, w, h] = toViewport(note.docRect, scroll);
					if (x + w < 0 || y + h < 0 || x > pageW || y > pageH) return null;
					const bx = Math.min(Math.max((x + w) * fit.scale, 14), Math.max(14, fit.width - 14));
					const by = Math.min(Math.max(y * fit.scale, 14), Math.max(14, fit.height - 14));
					const what = note.node !== undefined ? nodeDisplayName(note.node) : t("annotateBoxLabel");
					return (
						<button
							key={note.id}
							type="button"
							className={styles.noteBadge}
							data-active={note.id === editingId}
							style={{ left: `${bx}px`, top: `${by}px` }}
							aria-label={t("annotateNoteLabel", note.n, what)}
							onClick={(event) => {
								event.stopPropagation();
								setEditingId(note.id);
								setEditingPoint({ x: x + w / 2, y: y + h / 2 });
							}}
						>
							{note.n}
						</button>
					);
				})}
			</div>
			{reading && (
				<div className={styles.readingBadge} role="status">
					<span className={styles.spinner} aria-hidden="true" />
					<span>{t("annotateReading")}</span>
				</div>
			)}
			{editingNote !== undefined && (
				<NoteEditor
					note={editingNote}
					compact={isCompact}
					canStep={editingChain.length > 1}
					onStep={stepEditingNode}
					onSave={(text) => {
						onUpdateNote(editingNote.id, text);
						setEditingId(undefined);
					}}
					onDelete={() => {
						onDeleteNote(editingNote.id);
						setEditingId(undefined);
					}}
					onClose={() => setEditingId(undefined)}
				/>
			)}
		</div>
	);
}

function NoteEditor(props: {
	readonly note: AnnotateNote;
	readonly compact: boolean;
	readonly canStep: boolean;
	readonly onStep: (delta: -1 | 1) => void;
	readonly onSave: (text: string) => void;
	readonly onDelete: () => void;
	readonly onClose: () => void;
}) {
	const { note, compact, canStep, onStep, onSave, onDelete, onClose } = props;
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState(note.text);
	const inputRef = useRef<HTMLTextAreaElement>(null);

	useEffect(() => {
		setDraft(note.text);
	}, [note.id, note.text]);

	useLayoutEffect(() => {
		inputRef.current?.focus({ preventScroll: true });
	}, [note.id]);

	const headerLabel = note.node !== undefined ? nodeDisplayName(note.node) : t("annotateBoxLabel");

	const body: ReactNode = (
		<div className={styles.noteEditor} onPointerDown={(event) => event.stopPropagation()}>
			<div className={styles.noteEditorHead}>
				<span className={styles.noteEditorTitle}>
					#{note.n} {headerLabel}
				</span>
				{note.kind === "element" && canStep && (
					<div className={styles.stepGroup}>
						<button
							type="button"
							className={styles.stepBtn}
							aria-label={t("annotateSmaller")}
							title={t("annotateSmaller")}
							onClick={() => onStep(-1)}
						>
							−
						</button>
						<button
							type="button"
							className={styles.stepBtn}
							aria-label={t("annotateLarger")}
							title={t("annotateLarger")}
							onClick={() => onStep(1)}
						>
							<AddIcon />
						</button>
					</div>
				)}
			</div>
			<textarea
				ref={inputRef}
				className={styles.noteInput}
				placeholder={t("annotatePlaceholder")}
				rows={2}
				value={draft}
				onChange={(event) => setDraft(event.currentTarget.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
						event.preventDefault();
						onSave(draft);
					} else if (event.key === "Escape") {
						event.stopPropagation();
						onClose();
					}
				}}
			/>
			<div className={styles.noteEditorFoot}>
				<button
					type="button"
					className={styles.tool}
					aria-label={t("annotateDelete")}
					title={t("annotateDelete")}
					onClick={onDelete}
				>
					<DeleteIcon />
				</button>
				<button type="button" className={styles.annotateDone} onClick={() => onSave(draft)}>
					{t("annotateDone")}
				</button>
			</div>
		</div>
	);

	if (compact) {
		return <div className={styles.noteDock}>{body}</div>;
	}

	return (
		<Popover.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
			<Popover.Portal>
				<Popover.Positioner side="bottom" sideOffset={8}>
					<Popover.Popup className={styles.notePopover}>{body}</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
