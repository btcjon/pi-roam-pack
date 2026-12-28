// The Blood Canvas pane: the camera, every gesture and key, and the calls to `CanvasService`. Artboards (`artboard.tsx`),
// the inspector and the import form draw themselves from what this holds.

import { BACKGROUND_CONTEXT, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	CloseIcon,
	DrawIcon,
	LinkIcon,
	OpenInFullIcon,
	plugin as webPlugin,
	RedoIcon,
	SettingsIcon,
	UndoIcon,
	useHeld,
} from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart, type SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type ArtboardActions, ArtboardView } from "./artboard.tsx";
import styles from "./canvas.module.css";
import { type Artboard, CanvasService, type CanvasState, VIEWPORT_PRESETS } from "./contract.ts";
import {
	boundsOf,
	type Box,
	type Camera,
	clampSize,
	dotStep,
	duplicateSpot,
	fitCamera,
	type Insets,
	snap,
	snapSize,
	wheelFactor,
	zoomAt,
} from "./geometry.ts";
import { ImportPopover } from "./import-popover.tsx";
import { copyText, type Draft, draftKey, Inspector, type Tab } from "./inspector.tsx";
import { canvasPlugin } from "./plugin.ts";
import { rootCss as toRootCss } from "./tokens.ts";

const canvasWeb = webPlugin("ruddir.canvas");
const CanvasPaneToken = canvasWeb.sidePart<undefined>("blood-canvas");
const messages = canvasPlugin.messages({ en: { title: "Blood Canvas" } });

const POLL_MS = 1500;
/** A press that moves less is a click. */
const DRAG_PX = 3;
/** Below this pane width the inspector is a sheet at the bottom (as in the CSS). */
const NARROW_PX = 560;
const INSPECTOR_PX = 340;
const DEVICE_WIDTHS = VIEWPORT_PRESETS.map((preset) => preset.width);
const DEVICE_HEIGHTS = VIEWPORT_PRESETS.map((preset) => preset.height);
const NO_TOKENS: Readonly<Record<string, string>> = {};
const NO_ARTBOARDS: readonly Artboard[] = [];
const NEW_HTML = `<div class="card">\n  <span class="tag">DRAFT</span>\n  <h2>Fresh artboard</h2>\n  <p>Edit the HTML and CSS in the inspector, or ask an agent.</p>\n</div>`;
const NEW_CSS = `body { margin: 0; font-family: var(--font-sans); background: var(--surface); color: var(--ink); padding: 28px; box-sizing: border-box; }\n.tag { font-size: 10px; font-weight: 700; letter-spacing: 0.08em; color: var(--accent); }\nh2 { margin: 8px 0; font-size: 24px; }\np { margin: 0; color: var(--ink-muted); font-size: 14px; line-height: 1.5; }`;

type Gesture = { readonly pointerId: number; readonly startX: number; readonly startY: number; moved: boolean } & (
	| { readonly kind: "pan"; readonly camera: Camera; readonly pressed: string | null }
	| { readonly kind: "move"; readonly id: string; readonly from: Box }
	| { readonly kind: "resize"; readonly id: string; readonly from: Box; readonly edge: string }
);

const textOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const isTyping = (target: EventTarget | null) =>
	target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"));

/** The new artboard's id in the daemon's answer to a create or an import. */
function createdId(answer: unknown): string | undefined {
	const id = (answer as { artboard?: { id?: unknown } } | null)?.artboard?.id;
	return typeof id === "string" ? id : undefined;
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
	const { [key]: _, ...rest } = record;
	return rest;
}

export function BloodCanvasPane(_props: SidePartProps<undefined>) {
	const canvas = useHeld(CanvasService, {}, []);
	const api = canvas.kind === "ready" ? canvas.held.can.use : undefined;

	const [state, setState] = useState<CanvasState | null>(null);
	/** The connection's trouble goes by itself; a failed action's stays until it is closed. */
	const [offline, setOffline] = useState<string | null>(null);
	const [failure, setFailure] = useState<string | null>(null);

	const [camera, setCamera] = useState<Camera>({ x: 32, y: 96, zoom: 0.85 });
	const [moving, setMoving] = useState(false);
	const [panning, setPanning] = useState(false);
	const [spaceDown, setSpaceDown] = useState(false);

	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [interactingId, setInteractingId] = useState<string | null>(null);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [resizingId, setResizingId] = useState<string | null>(null);
	/** Where artboards are being dragged to, over the stored place until the saved one has arrived. */
	const [dragged, setDragged] = useState<Readonly<Record<string, Box>>>({});

	const [inspectorOpen, setInspectorOpen] = useState(false);
	const [tab, setTab] = useState<Tab>("html");
	const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({});
	const [saving, setSaving] = useState<string | null>(null);
	const [tokenDrafts, setTokenDrafts] = useState<Readonly<Record<string, string>>>({});

	const [importOpen, setImportOpen] = useState(false);
	const [copiedId, setCopiedId] = useState<string | null>(null);
	const [reloads, setReloads] = useState<Readonly<Record<string, number>>>({});
	const [deleted, setDeleted] = useState<{ title: string; revision: number } | null>(null);

	const root = useRef<HTMLDivElement | null>(null);
	const viewport = useRef<HTMLDivElement | null>(null);
	const gesture = useRef<Gesture | null>(null);
	const hovered = useRef(false);
	const animation = useRef(0);
	const asked = useRef(0);
	const shown = useRef({ asked: 0, revision: -1 });

	const artboards = state?.artboards ?? NO_ARTBOARDS;
	const tokens = state?.tokens ?? NO_TOKENS;
	const boxOf = (artboard: Artboard): Box => dragged[artboard.id] ?? artboard;
	const selected = artboards.find((artboard) => artboard.id === selectedId);
	const active = artboards.filter((artboard) => state?.activeNodes.includes(artboard.id));
	const rootCss = useMemo(() => toRootCss({ ...tokens, ...tokenDrafts }), [tokens, tokenDrafts]);

	// What handlers that outlive a render read.
	const now = useRef({ api, state, camera, dragged, selectedId, interactingId, inspectorOpen, tab, spaceDown });
	useLayoutEffect(() => {
		now.current = { api, state, camera, dragged, selectedId, interactingId, inspectorOpen, tab, spaceDown };
	});

	/* ---- The canvas's state ---- */

	const refresh = useCallback(async () => {
		const service = now.current.api;
		if (!service) return;
		const mine = ++asked.current;
		try {
			const next = await service.getCanvas({}, BACKGROUND_CONTEXT);
			// An answer to an older question than the one shown would bring an old canvas back.
			if (mine < shown.current.asked) return;
			// A restarted daemon has the same revision and an empty undo history.
			const last = now.current.state;
			const changed = next.revision !== shown.current.revision || next.canUndo !== last?.canUndo || next.canRedo !== last.canRedo;
			shown.current = { asked: mine, revision: next.revision };
			if (changed) setState(next);
			setOffline(null);
		} catch (error) {
			if (mine >= shown.current.asked) setOffline(textOf(error));
		}
	}, []);

	useEffect(() => {
		if (!api) return;
		void refresh();
		const timer = window.setInterval(() => void refresh(), POLL_MS);
		return () => window.clearInterval(timer);
	}, [api, refresh]);

	/** Runs a change and shows its result; answers undefined, with the reason on the canvas, when it failed. */
	const change = useCallback(
		async <T,>(run: (service: NonNullable<typeof api>) => Promise<T>): Promise<T | undefined> => {
			const service = now.current.api;
			if (!service) {
				setFailure("Blood Canvas isn't connected yet.");
				return undefined;
			}
			try {
				const answer = await run(service);
				await refresh();
				setFailure(null);
				return answer;
			} catch (error) {
				setFailure(textOf(error));
				return undefined;
			}
		},
		[refresh],
	);

	/* ---- The camera ---- */

	const stopAnimation = useCallback(() => cancelAnimationFrame(animation.current), []);
	useEffect(() => stopAnimation, [stopAnimation]);

	const flyTo = useCallback(
		(to: Camera) => {
			stopAnimation();
			const from = now.current.camera;
			if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setCamera(to);
			const start = performance.now();
			const step = (time: number) => {
				const t = Math.min(1, Math.max(0, (time - start) / 260));
				const eased = 1 - (1 - t) ** 3;
				// The zoom goes evenly to the eye, and the point in the middle of the way follows it.
				const zoom = from.zoom * (to.zoom / from.zoom) ** eased;
				const part = to.zoom === from.zoom ? eased : (zoom - from.zoom) / (to.zoom - from.zoom);
				setCamera(t === 1 ? to : { zoom, x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part });
				if (t < 1) animation.current = requestAnimationFrame(step);
			};
			animation.current = requestAnimationFrame(step);
		},
		[stopAnimation],
	);

	const show = useCallback(
		(box: Box | undefined, options: { fly?: boolean; inspector?: boolean } = {}) => {
			const rect = viewport.current?.getBoundingClientRect();
			if (!rect || rect.width === 0 || box === undefined) return;
			const beside = options.inspector ?? now.current.inspectorOpen;
			const narrow = rect.width < NARROW_PX;
			// Clear of the toolbar and the artboard's header, the jump bar, and the inspector.
			const insets: Insets = {
				top: 108,
				left: 32,
				right: beside && !narrow ? INSPECTOR_PX + 40 : 32,
				bottom: beside && narrow ? rect.height * 0.55 + 16 : 72,
			};
			const to = fitCamera(box, rect.width, rect.height, insets);
			if (options.fly === false) setCamera(to);
			else flyTo(to);
		},
		[flyTo],
	);

	const zoomToFit = useCallback(() => show(boundsOf(now.current.state?.artboards ?? [])), [show]);

	const jumpTo = useCallback(
		(id: string) => {
			setSelectedId(id);
			setInteractingId(null);
			show(now.current.state?.artboards.find((artboard) => artboard.id === id));
		},
		[show],
	);

	// The inspector never hides the artboard it shows: one that would lie under it comes to the free part of the canvas.
	useEffect(() => {
		const rect = viewport.current?.getBoundingClientRect();
		const { state, camera } = now.current;
		const box = state?.artboards.find((artboard) => artboard.id === selectedId);
		if (!inspectorOpen || !rect || box === undefined || gesture.current !== null) return;
		const hidden =
			rect.width < NARROW_PX
				? (box.y + box.height) * camera.zoom + camera.y > rect.height * 0.45 - 12
				: (box.x + box.width) * camera.zoom + camera.x > rect.width - INSPECTOR_PX - 10;
		if (hidden) show(box, { inspector: true });
	}, [inspectorOpen, selectedId, show]);

	// The first look: everything on it.
	const looked = useRef(false);
	useLayoutEffect(() => {
		if (looked.current || state === null) return;
		looked.current = true;
		show(boundsOf(state.artboards), { fly: false });
	}, [state, show]);

	// While the camera moves the canvas is one picture; still again, the browser draws it sharp at its zoom.
	useEffect(() => {
		setMoving(true);
		const timer = window.setTimeout(() => setMoving(false), 160);
		return () => window.clearTimeout(timer);
	}, [camera]);

	// Wheel and pinch, not through React: its wheel listeners can't keep the browser from zooming the whole page.
	useEffect(() => {
		const element = viewport.current;
		if (!element) return;
		const zoomBy = (clientX: number, clientY: number, factor: number) => {
			const rect = element.getBoundingClientRect();
			setCamera((camera) => zoomAt(camera, clientX - rect.left, clientY - rect.top, factor));
		};
		const onWheel = (e: WheelEvent) => {
			e.preventDefault();
			stopAnimation();
			const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? element.clientHeight : 1;
			if (e.ctrlKey || e.metaKey) return zoomBy(e.clientX, e.clientY, wheelFactor(e.deltaY * unit));
			const sideways = e.shiftKey && e.deltaX === 0;
			const dx = (sideways ? e.deltaY : e.deltaX) * unit;
			const dy = (sideways ? 0 : e.deltaY) * unit;
			setCamera((camera) => ({ ...camera, x: camera.x - dx, y: camera.y - dy }));
		};
		// A trackpad's or a finger pinch in Safari and Pi Roam's own window, which send no ctrl+wheel for it.
		let scale = 1;
		const onPinchStart = (e: Event) => {
			e.preventDefault();
			stopAnimation();
			scale = 1;
			gesture.current = null;
			setPanning(false);
		};
		const onPinch = (e: Event) => {
			e.preventDefault();
			const pinch = e as Event & { scale: number; clientX: number; clientY: number };
			zoomBy(pinch.clientX, pinch.clientY, pinch.scale / scale);
			scale = pinch.scale;
		};
		element.addEventListener("wheel", onWheel, { passive: false });
		element.addEventListener("gesturestart", onPinchStart);
		element.addEventListener("gesturechange", onPinch);
		return () => {
			element.removeEventListener("wheel", onWheel);
			element.removeEventListener("gesturestart", onPinchStart);
			element.removeEventListener("gesturechange", onPinch);
		};
	}, [stopAnimation]);

	/* ---- What can be done to an artboard ---- */

	const place = useCallback(
		async (id: string, box: Box, patch: Partial<Box>) => {
			setDragged((all) => ({ ...all, [id]: box }));
			await change((service) => service.updateArtboard({ id, ...patch, actor: "human" }, BACKGROUND_CONTEXT));
			// Unless it was picked up again meanwhile, the stored place shows now: the new one, or the old after a failure.
			setDragged((all) => (all[id] === box ? without(all, id) : all));
		},
		[change],
	);

	/** A new artboard to go to; it is there to go to after the render its refresh causes. */
	const [arrived, setArrived] = useState<string | null>(null);
	const create = useCallback(
		async (input: Pick<Artboard, "title" | "width" | "height" | "html" | "css"> & { x?: number; y?: number }) => {
			const id = createdId(await change((service) => service.createArtboard({ ...input, actor: "human" }, BACKGROUND_CONTEXT)));
			if (id !== undefined) setArrived(id);
		},
		[change],
	);

	useEffect(() => {
		if (arrived === null || !artboards.some((artboard) => artboard.id === arrived)) return;
		setArrived(null);
		jumpTo(arrived);
	}, [arrived, artboards, jumpTo]);

	const actions = useMemo<ArtboardActions>(() => {
		const find = (id: string) => now.current.state?.artboards.find((artboard) => artboard.id === id);
		return {
			startRename: setRenamingId,
			rename: (id, title) => void change((service) => service.updateArtboard({ id, title, actor: "human" }, BACKGROUND_CONTEXT)),
			resize: (id, width, height) => {
				const artboard = find(id);
				if (artboard) void place(id, { x: artboard.x, y: artboard.y, width, height }, { width, height });
			},
			duplicate: (id) => {
				const artboard = find(id);
				if (!artboard) return;
				const { title, width, height, html, css } = artboard;
				const spot = duplicateSpot(artboard, now.current.state?.artboards ?? []);
				// The daemon fills in empty CSS with its own.
				void create({ title: `${title} copy`, width, height, html, css: css === "" ? "\n" : css, ...spot });
			},
			remove: (id) => {
				const title = find(id)?.title ?? "Artboard";
				setSelectedId((selected) => (selected === id ? null : selected));
				void change((service) => service.deleteArtboard({ id }, BACKGROUND_CONTEXT)).then((answer) => {
					const revision = (answer as { revision?: unknown } | undefined)?.revision;
					if (typeof revision === "number") setDeleted({ title, revision });
				});
			},
			copy: (id) => {
				const artboard = find(id);
				if (!artboard) return;
				const text = `<style>\n${toRootCss(now.current.state?.tokens ?? {})}\n${artboard.css}\n</style>\n${artboard.html}`;
				copyText(text).then(
					() => {
						setCopiedId(id);
						window.setTimeout(() => setCopiedId((copied) => (copied === id ? null : copied)), 1400);
					},
					(error) => setFailure(textOf(error)),
				);
			},
			reload: (id) => setReloads((all) => ({ ...all, [id]: (all[id] ?? 0) + 1 })),
			interact: setInteractingId,
		};
	}, [change, create, place]);

	const undo = useCallback(() => void change((service) => service.undo({}, BACKGROUND_CONTEXT)), [change]);
	const redo = useCallback(() => void change((service) => service.redo({}, BACKGROUND_CONTEXT)), [change]);

	const applyDraft = async (id: string, field: "html" | "css", text: string) => {
		const key = draftKey(id, field);
		setSaving(key);
		const saved = await change((service) => service.updateArtboard({ id, [field]: text, actor: "human" }, BACKGROUND_CONTEXT));
		setSaving(null);
		if (saved === undefined) return;
		// What was typed during the save stays, now over the saved text.
		setDrafts((all) => {
			const draft = all[key];
			return draft === undefined || draft.text === text ? without(all, key) : { ...all, [key]: { base: text, text: draft.text } };
		});
	};

	const saveToken = async (name: string, value: string) => {
		const saved = await change((service) => service.updateTokens({ tokens: { [name]: value }, actor: "human" }, BACKGROUND_CONTEXT));
		if (saved === undefined) return false;
		setTokenDrafts((all) => (all[name]?.trim() === value ? without(all, name) : all));
		return true;
	};

	const onImported = useCallback(
		async (answer: unknown) => {
			await refresh();
			const id = createdId(answer);
			if (id !== undefined) setArrived(id);
		},
		[refresh],
	);
	const closeImport = useCallback(() => setImportOpen(false), []);

	// Undo after a delete is only offered while the delete is the last thing that happened.
	const undoable = deleted !== null && deleted.revision === state?.revision;
	useEffect(() => {
		if (deleted === null) return;
		const timer = window.setTimeout(() => setDeleted(null), 8000);
		return () => window.clearTimeout(timer);
	}, [deleted]);

	/* ---- Pointer ---- */

	const deselect = () => {
		setSelectedId(null);
		setInteractingId(null);
		if (tab !== "tokens") setInspectorOpen(false);
	};

	const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (gesture.current !== null || !(e.target instanceof Element)) return;
		const base = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false };
		const id = e.target.closest("[data-artboard]")?.getAttribute("data-artboard") ?? null;
		const forcedPan = e.button === 1 || (e.button === 0 && spaceDown);
		if (!forcedPan && (e.button !== 0 || e.target.closest("button, a, input"))) return;
		stopAnimation();
		// Keys go to the canvas from here on, not to the chat's composer.
		root.current?.focus({ preventScroll: true });
		const artboard = artboards.find((each) => each.id === id);
		const edge = e.target.closest("[data-resize]")?.getAttribute("data-resize");
		if (forcedPan || artboard === undefined || !(edge || e.target.closest("[data-drag]"))) {
			gesture.current = { ...base, kind: "pan", camera, pressed: forcedPan ? "" : id };
			if (forcedPan) setPanning(true);
			return;
		}
		const { x, y, width, height } = boxOf(artboard);
		const from = { x, y, width, height };
		gesture.current = edge ? { ...base, kind: "resize", id: artboard.id, from, edge } : { ...base, kind: "move", id: artboard.id, from };
	};

	const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
		const drag = gesture.current;
		if (drag === null || drag.pointerId !== e.pointerId) return;
		// Released outside the window.
		if (e.buttons === 0) return endGesture(e);
		const dx = e.clientX - drag.startX;
		const dy = e.clientY - drag.startY;
		if (!drag.moved) {
			if (Math.hypot(dx, dy) < DRAG_PX) return;
			drag.moved = true;
			e.currentTarget.setPointerCapture(e.pointerId);
			if (drag.kind === "pan") setPanning(true);
			else setSelectedId(drag.id);
			if (drag.kind === "resize") setResizingId(drag.id);
		}
		if (drag.kind === "pan") return setCamera({ ...drag.camera, x: drag.camera.x + dx, y: drag.camera.y + dy });
		const { zoom } = now.current.camera;
		const free = e.altKey;
		if (drag.kind === "move") {
			const settle = free ? Math.round : snap;
			const box = { ...drag.from, x: settle(drag.from.x + dx / zoom), y: settle(drag.from.y + dy / zoom) };
			return setDragged((all) => ({ ...all, [drag.id]: box }));
		}
		const reach = free ? 0 : 8 / zoom;
		const size = clampSize(
			drag.edge.includes("e") ? snapSize(drag.from.width + dx / zoom, DEVICE_WIDTHS, reach) : drag.from.width,
			drag.edge.includes("s") ? snapSize(drag.from.height + dy / zoom, DEVICE_HEIGHTS, reach) : drag.from.height,
		);
		setDragged((all) => ({ ...all, [drag.id]: { ...drag.from, ...size } }));
	};

	const endGesture = (e: ReactPointerEvent<HTMLDivElement>) => {
		const drag = gesture.current;
		if (drag === null || drag.pointerId !== e.pointerId) return;
		gesture.current = null;
		setPanning(false);
		setResizingId(null);
		if (!drag.moved) {
			const id = drag.kind === "pan" ? drag.pressed : drag.id;
			if (id === null) deselect();
			else if (id !== "") {
				setSelectedId(id);
				if (id !== interactingId) setInteractingId(null);
				setInspectorOpen(true);
			}
			return;
		}
		if (drag.kind === "pan") return;
		const box = now.current.dragged[drag.id];
		const { from } = drag;
		if (box === undefined) return;
		if (e.type === "pointercancel" || (box.x === from.x && box.y === from.y && box.width === from.width && box.height === from.height)) {
			return setDragged((all) => without(all, drag.id));
		}
		void place(drag.id, box, drag.kind === "move" ? { x: box.x, y: box.y } : { width: box.width, height: box.height });
	};

	/* ---- Keys ---- */

	useEffect(() => {
		/** Ours: the focus is in the pane, or nowhere in particular while the pointer is over it. */
		const ours = () => {
			const focus = document.activeElement;
			return root.current?.contains(focus) === true || (hovered.current && !isTyping(focus) && !(focus instanceof HTMLIFrameElement));
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (!ours() || e.defaultPrevented || e.isComposing) return;
			const typing = isTyping(e.target);
			const key = e.key.toLowerCase();
			const take = () => {
				e.preventDefault();
				e.stopPropagation();
			};
			if (e.metaKey || e.ctrlKey) {
				if (key === "0") {
					take();
					zoomToFit();
				} else if (key === "z" && !typing) {
					take();
					if (e.shiftKey) redo();
					else undo();
				}
				return;
			}
			if (e.key === "Escape") {
				if (typing) return;
				if (now.current.interactingId !== null) return setInteractingId(null);
				setSelectedId(null);
				setInspectorOpen(false);
			} else if (typing) {
				return;
			} else if (e.code === "Space") {
				// A button that has the focus is still pressed with it, unless the pointer is on the canvas.
				if (e.target instanceof HTMLButtonElement && !hovered.current) return;
				take();
				setSpaceDown(true);
			} else if ((e.key === "Backspace" || e.key === "Delete") && now.current.selectedId !== null) {
				take();
				actions.remove(now.current.selectedId);
			}
		};
		const onKeyUp = (e: KeyboardEvent) => {
			if (e.code !== "Space" || !now.current.spaceDown) return;
			// A button would take the key's end for a press.
			e.preventDefault();
			setSpaceDown(false);
		};
		const onBlur = () => setSpaceDown(false);
		window.addEventListener("keydown", onKeyDown, true);
		window.addEventListener("keyup", onKeyUp, true);
		window.addEventListener("blur", onBlur);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			window.removeEventListener("keyup", onKeyUp, true);
			window.removeEventListener("blur", onBlur);
		};
	}, [actions, redo, undo, zoomToFit]);

	/* ---- */

	const step = dotStep(camera.zoom);
	const trouble =
		failure ??
		(canvas.kind === "unavailable" ? (canvas.why ?? "Sign in as a person to use Blood Canvas.") : canvas.kind === "failed" ? canvas.error : offline);

	return (
		// `data-main-foot`: the pane adds no padding of its own, so the canvas runs to its edges.
		<div ref={root} className={styles.root} tabIndex={-1} data-inspecting={inspectorOpen || undefined} data-main-foot="">
			<div
				ref={viewport}
				className={styles.viewport}
				data-panning={panning || undefined}
				data-space={spaceDown || undefined}
				style={{
					backgroundSize: `${step}px ${step}px`,
					backgroundPosition: `${camera.x - step / 2}px ${camera.y - step / 2}px`,
				}}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={endGesture}
				onPointerCancel={endGesture}
				onPointerEnter={() => {
					hovered.current = true;
				}}
				onPointerLeave={() => {
					hovered.current = false;
				}}
				// The middle button would start the browser's own scrolling.
				onMouseDown={(e) => {
					if (e.button === 1) e.preventDefault();
				}}
			>
				<div
					className={styles.world}
					data-moving={moving || undefined}
					style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`, ["--zoom" as string]: camera.zoom }}
				>
					{artboards.map((artboard) => {
						const { x, y, width, height } = boxOf(artboard);
						return (
							<ArtboardView
								key={artboard.id}
								artboard={artboard}
								x={x}
								y={y}
								width={width}
								height={height}
								rootCss={rootCss}
								selected={artboard.id === selectedId}
								agent={active.includes(artboard)}
								interacting={artboard.id === interactingId}
								renaming={artboard.id === renamingId}
								resizing={artboard.id === resizingId}
								copied={artboard.id === copiedId}
								reloads={reloads[artboard.id] ?? 0}
								actions={actions}
							/>
						);
					})}
				</div>
				{state !== null && artboards.length === 0 && (
					<div className={styles.blank}>An empty canvas. Make an artboard, import a page, or ask an agent to design one.</div>
				)}
			</div>

			<div className={styles.top}>
				<div className={styles.toolbar} role="toolbar" aria-label="Canvas">
					<button
						type="button"
						className={styles.tool}
						title="New artboard"
						onClick={() => void create({ title: "New Artboard", width: 440, height: 320, html: NEW_HTML, css: NEW_CSS })}
					>
						<AddIcon /> <span className={styles.toolText}>New</span>
					</button>
					<div className={styles.importAnchor}>
						<button type="button" className={styles.tool} title="Import a page or file" aria-expanded={importOpen} onClick={() => setImportOpen((open) => !open)}>
							<LinkIcon /> <span>Import</span>
						</button>
						{importOpen && <ImportPopover api={api} onImported={onImported} onClose={closeImport} />}
					</div>
					<span className={styles.divider} />
					<button type="button" className={styles.tool} title="Undo (⌘Z)" aria-label="Undo" disabled={!state?.canUndo} onClick={undo}>
						<UndoIcon />
					</button>
					<button type="button" className={styles.tool} title="Redo (⇧⌘Z)" aria-label="Redo" disabled={!state?.canRedo} onClick={redo}>
						<RedoIcon />
					</button>
					<span className={styles.divider} />
					<button type="button" className={styles.tool} title="Zoom to fit (⌘0)" onClick={zoomToFit}>
						<OpenInFullIcon /> <span className={styles.zoom}>{Math.round(camera.zoom * 100)}%</span>
					</button>
					<button
						type="button"
						className={styles.tool}
						title="Design tokens"
						aria-pressed={inspectorOpen && tab === "tokens"}
						onClick={() => {
							setInspectorOpen(!(inspectorOpen && tab === "tokens"));
							setTab("tokens");
						}}
					>
						<SettingsIcon /> <span className={styles.toolText}>Tokens</span>
					</button>
					{active.length > 0 && (
						<span className={styles.activity}>
							<button type="button" className={styles.activityText} title="Show it" onClick={() => jumpTo(active[0].id)}>
								<span className={styles.agentDot} />
								<span>{active.length === 1 ? `Agent editing ${active[0].title}` : `Agents editing ${active.length} artboards`}</span>
							</button>
							<button
								type="button"
								className={styles.activityClear}
								title="Clear, if the agent has stopped"
								aria-label="Clear the agent badge"
								onClick={() => void change((service) => service.finish({}, BACKGROUND_CONTEXT))}
							>
								<CloseIcon />
							</button>
						</span>
					)}
				</div>
				{trouble !== null && (
					<div className={styles.trouble} role="alert">
						<span>{trouble}</span>
						{failure !== null && (
							<button type="button" className={styles.headerBtn} title="Close" aria-label="Close message" onClick={() => setFailure(null)}>
								<CloseIcon />
							</button>
						)}
					</div>
				)}
			</div>

			<div className={styles.bottom}>
				{undoable && (
					<div className={styles.toast} role="status">
						Deleted {deleted.title}
						<button type="button" className={styles.toastUndo} onClick={undo}>
							Undo
						</button>
					</div>
				)}
				{artboards.length > 1 && (
					<nav className={styles.jump} aria-label="Artboards">
						{artboards.map((artboard) => (
							<button
								key={artboard.id}
								type="button"
								className={styles.chip}
								aria-current={artboard.id === selectedId || undefined}
								title={`Go to ${artboard.title}`}
								onClick={() => jumpTo(artboard.id)}
							>
								{active.includes(artboard) && <span className={styles.agentDot} />}
								<span className={styles.chipText}>{artboard.title}</span>
							</button>
						))}
					</nav>
				)}
			</div>

			{inspectorOpen && (
				<Inspector
					artboard={selected}
					width={selected ? boxOf(selected).width : 0}
					height={selected ? boxOf(selected).height : 0}
					tab={tab}
					onTab={setTab}
					onClose={() => setInspectorOpen(false)}
					drafts={drafts}
					onDraft={(key, draft) => setDrafts((all) => (draft === undefined ? without(all, key) : { ...all, [key]: draft }))}
					saving={saving}
					onApply={(id, field, text) => void applyDraft(id, field, text)}
					onSnapshot={(artboard, url) =>
						void change((service) =>
							service.importUrl(
								{ url, mode: "snapshot", title: `${artboard.title} snapshot`, width: artboard.width, height: artboard.height, actor: "human" },
								BACKGROUND_CONTEXT,
							),
						).then((answer) => setArrived(createdId(answer) ?? null))
					}
					tokens={tokens}
					tokenDrafts={tokenDrafts}
					onTokenDraft={(name, value) => setTokenDrafts((all) => (value === undefined ? without(all, name) : { ...all, [name]: value }))}
					onTokenSave={saveToken}
					actions={actions}
					onError={setFailure}
				/>
			)}
		</div>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: CanvasPaneToken,
			title: messages.message("title"),
			icon: DrawIcon,
			component: BloodCanvasPane,
		}),
	]);
	self.contribute(Translations, messages.translations);
});
