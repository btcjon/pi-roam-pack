// The Brain where there is room: one node in the middle and its four gates, on React Flow. Above it what it belongs to,
// below it its parts, to the left what it is connected with and how, to the right what is live in it. Never the whole
// graph: a press on a node puts it in the middle.

import { AddIcon, AutoAwesomeIcon, ChevronRightIcon, LinkIcon, PersonIcon, PlugConnectIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { BaseEdge, type Edge, EdgeLabelRenderer, type EdgeProps, getBezierPath, Handle, type Node, type NodeProps, Position, ReactFlow, ReactFlowProvider, useReactFlow, useViewportStore } from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AskMiaButton } from "./ask.tsx";
import type { JumpSuggestionValue, WorkProjectValue } from "./contract.ts";
import type { Ghosts } from "./live.tsx";
import { messages } from "./messages.ts";
import { gates, type Jump, type JumpLabel, type Star } from "./model.ts";
import { Ghost, Name, PinButton, type SetPinned } from "./nav.tsx";
import { Badges } from "./thread.tsx";
import styles from "./workspace.module.css";

export type AroundProps = {
	readonly center: WorkProjectValue;
	/** What the request on top of the deck is about. */
	readonly lit: string | undefined;
	readonly projects: readonly WorkProjectValue[];
	readonly stars: readonly Star[];
	/** Whether what is live in it shows. */
	readonly live: boolean;
	readonly pulseUnknown: boolean;
	readonly setPinned: SetPinned | undefined;
	/** What it could be connected with; `undefined` for a reader who may not say. */
	readonly ghosts: Ghosts | undefined;
	readonly onCenter: (slug: string) => void;
	readonly onLive: () => void;
};

type Place = "center" | "parent" | "child" | "jump";
type ThoughtNode = Node<{ readonly star: Star; readonly place: Place }, "thought">;
type MoreNode = Node<{ readonly count: number; readonly place: Place }, "more">;
type GhostNode = Node<{ readonly ghost: JumpSuggestionValue }, "ghost">;
type LiveNode = Node<{ readonly star: Star }, "live">;
type JumpEdge = Edge<{ readonly jump: Jump }, "jump">;

/** Children side by side; more than that stand in rows of three and two, each in the gaps of the row above. */
const COLUMNS = 4;
const CHILD_STEP = 204;
const CHILDREN = 6;
const JUMPS = 5;
const PARENTS = 3;
const FIT = { padding: 20, minZoom: 0.4, maxZoom: 1.1 } as const;

const Around = createContext<AroundProps & { readonly showAll: (place: Place) => void }>(null!);

/** Where lines meet a node: at its gates. */
function Gate({ to }: { readonly to: "in" | "out" }) {
	const type = to === "in" ? "target" : "source";
	return (
		<>
			<Handle className={styles.handle} id={to === "in" ? "top" : "bottom"} isConnectable={false} position={to === "in" ? Position.Top : Position.Bottom} type={type} />
			<Handle className={styles.handle} id={to === "in" ? "left" : "right"} isConnectable={false} position={to === "in" ? Position.Left : Position.Right} type={type} />
		</>
	);
}

function Thought({ data: { star, place } }: NodeProps<ThoughtNode>) {
	const { t } = useMessages(messages);
	const { projects, lit, setPinned, onCenter, onLive } = useContext(Around);
	const { project } = star;
	const button = useRef<HTMLButtonElement>(null);
	const middle = place === "center";
	// The node that was pressed is gone from its place: the keyboard goes on from the middle.
	useEffect(() => {
		if (middle && document.activeElement === document.body) button.current?.focus({ preventScroll: true });
	}, [middle]);
	return (
		<>
			<Gate to="in" />
			<div className={styles.node} data-copy-node={project.slug} data-lit={lit === project.slug ? "" : undefined} data-mode={project.mode} data-place={place}>
				<button data-star={project.slug} onClick={() => (middle ? onLive() : onCenter(project.slug))} ref={button} type="button">
					{(project.nodeType ?? "project") === "project" ? null : <small>{t(project.nodeType!)}</small>}
					<b>
						<Name of={project} />
					</b>
					<Badges mode most={middle ? 1 : 2} star={star} />
				</button>
				{middle ? (
					<div className={styles.tools}>
						<AskMiaButton project={project} />
						<PinButton pins={projects.filter(({ pinned }) => pinned === true).length} project={project} setPinned={setPinned} />
					</div>
				) : null}
			</div>
			<Gate to="out" />
		</>
	);
}

function Rest({ data: { count, place } }: NodeProps<MoreNode>) {
	const { t } = useMessages(messages);
	const { showAll } = useContext(Around);
	return (
		<button className={styles.moreNodes} data-more={place} onClick={() => showAll(place)} type="button">
			{t("moreLinked", count)}
		</button>
	);
}

function Maybe({ data: { ghost } }: NodeProps<GhostNode>) {
	const { ghosts, onCenter } = useContext(Around);
	return ghosts === undefined ? null : (
		<>
			<Ghost ghost={ghost} ghosts={ghosts} onGo={onCenter} />
			<Handle className={styles.handle} id="right" isConnectable={false} position={Position.Right} type="source" />
		</>
	);
}

function Live({ data: { star } }: NodeProps<LiveNode>) {
	const { t } = useMessages(messages);
	const { live, pulseUnknown, onLive } = useContext(Around);
	return (
		<>
			<Handle className={styles.handle} id="left" isConnectable={false} position={Position.Left} type="target" />
			<LiveGate live={live} onLive={onLive} pulseUnknown={pulseUnknown} says={t(live ? "closeLive" : "openLive", star.project.name)} star={star} />
		</>
	);
}

/** The right gate: how much is live, and the way to it. */
export function LiveGate({ star, says, live, pulseUnknown, onLive }: { readonly star: Star; readonly says: string; readonly live: boolean; readonly pulseUnknown: boolean; readonly onLive: () => void }) {
	const { t } = useMessages(messages);
	const quiet = star.asks + star.working + star.items === 0;
	return (
		<button aria-expanded={live} aria-label={says} className={styles.live} data-ruddir-live={star.project.slug} onClick={onLive} type="button">
			<b>
				{t("liveNow")}
				<ChevronRightIcon aria-hidden="true" />
			</b>
			{pulseUnknown && star.working === 0 ? <span className={styles.dim}>{t("pulseUnknown")}</span> : quiet ? <span className={styles.dim}>{t("quiet")}</span> : null}
			<Badges star={star} />
		</button>
	);
}

const KIND_ICONS: Record<JumpLabel, typeof LinkIcon> = {
	dependsOn: PlugConnectIcon,
	neededBy: PlugConnectIcon,
	inspiredBy: AutoAwesomeIcon,
	inspires: AutoAwesomeIcon,
	role: PersonIcon,
	related: LinkIcon,
};

/** A connection's line, with a small icon for its kind: its words and note show at the pointer, a tap or the keyboard. */
function JumpLine({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, data }: EdgeProps<JumpEdge>) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const badge = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (!open) return;
		const elsewhere = (event: PointerEvent) => {
			if (!badge.current?.contains(event.target as globalThis.Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", elsewhere, true);
		return () => document.removeEventListener("pointerdown", elsewhere, true);
	}, [open]);
	const [path, x, y] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
	const { project, labels, note } = data!.jump;
	const words = labels.map((label) => t(label)).join(", ");
	return (
		<>
			<BaseEdge path={path} />
			<EdgeLabelRenderer>
				<button
					aria-expanded={open}
					aria-label={`${project.name}: ${words}${note === undefined ? "" : `. ${note}`}`}
					className={`${styles.kind} nodrag nopan`}
					data-ruddir-jump={project.slug}
					onClick={() => setOpen(!open)}
					onKeyDown={(event) => {
						if (event.key !== "Escape" || !open) return;
						event.preventDefault();
						event.stopPropagation();
						setOpen(false);
					}}
					ref={badge}
					style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
					type="button"
				>
					{[...new Set(labels.map((label) => KIND_ICONS[label]))].map((Icon, n) => (
						<Icon aria-hidden="true" key={n} />
					))}
					<span className={styles.kindSays}>
						<b>{words}</b>
						{note === undefined ? null : <small>{note}</small>}
					</span>
				</button>
			</EdgeLabelRenderer>
		</>
	);
}

const EDGES = { jump: JumpLine };
const NODES = { thought: Thought, more: Rest, ghost: Maybe, live: Live };

export function Brain(props: AroundProps) {
	return (
		<ReactFlowProvider>
			{/* Drawn anew for each middle, so that it is fitted to the room and folds its overflow again. */}
			<Graph key={props.center.slug} {...props} />
		</ReactFlowProvider>
	);
}

function Graph(props: AroundProps) {
	const { t } = useMessages(messages);
	const { center, projects, stars } = props;
	const maybe = props.ghosts?.list;
	/** The list is another one at each draw; what is in it seldom is. */
	const ghostKey = JSON.stringify(maybe ?? []);
	const flow = useReactFlow();
	const width = useViewportStore((state: { readonly width: number }) => state.width);
	const height = useViewportStore((state: { readonly height: number }) => state.height);
	const [all, setAll] = useState<readonly Place[]>([]);

	const { nodes, edges } = useMemo(() => {
		const ghosts: readonly JumpSuggestionValue[] = JSON.parse(ghostKey);
		const around = gates(center.slug, projects);
		const nodes: (ThoughtNode | MoreNode | GhostNode | LiveNode)[] = [];
		const edges: Edge[] = [];
		const starOf = (project: WorkProjectValue): Star => stars.find((star) => star.project.slug === project.slug) ?? { project, working: 0, asks: 0, items: 0 };
		const thought = (project: WorkProjectValue, place: Place, x: number, y: number) =>
			nodes.push({ id: project.slug, type: "thought", position: { x, y }, data: { star: starOf(project), place } });
		/** The first `most` of a gate, and how many wait behind a press. */
		const some = <T,>(list: readonly T[], place: Place, most: number) => {
			const shown = all.includes(place) || list.length <= most ? list : list.slice(0, most - 1);
			return { shown, rest: list.length - shown.length };
		};
		const row = (n: number, of: number, step: number) => (n - (of - 1) / 2) * step;

		thought(center, "center", 0, 0);
		const parents = some(around.parents, "parent", PARENTS);
		const above = parents.shown.length + Number(parents.rest > 0);
		parents.shown.forEach((each, n) => {
			thought(each, "parent", row(n, above, 200), -135);
			edges.push({ id: `up ${each.slug}`, source: each.slug, sourceHandle: "bottom", target: center.slug, targetHandle: "top" });
		});
		if (parents.rest > 0) nodes.push({ id: " parents", type: "more", position: { x: row(above - 1, above, 200), y: -135 }, data: { count: parents.rest, place: "parent" } });

		const jumps = some(around.jumps, "jump", JUMPS);
		const real = jumps.shown.length + Number(jumps.rest > 0);
		const left = real + ghosts.length;
		const children = some(around.children, "child", CHILDREN);
		const below = children.shown.length + Number(children.rest > 0);
		// Clear of the connections to the left, however many stand there.
		const top = Math.max(140, (left - 1) * 39 + 70);
		const at = (n: number) => {
			if (below <= COLUMNS) return { x: row(n, below, CHILD_STEP), y: top, line: 0 };
			const inPair = n % 5;
			const line = Math.floor(n / 5) * 2 + Number(inPair > 2);
			return { x: inPair > 2 ? (inPair - 3.5) * CHILD_STEP : (inPair - 1) * CHILD_STEP, y: top + line * 84, line };
		};
		children.shown.forEach((each, n) => {
			const { x, y, line } = at(n);
			thought(each, "child", x, y);
			// A line further down would pass behind the first row, as if it came from there.
			if (line > 1) return;
			edges.push({
				id: `down ${each.slug}`, source: center.slug, sourceHandle: "bottom", target: each.slug, targetHandle: "top",
				type: "smoothstep", pathOptions: { borderRadius: 10, stepPosition: (top - 88) / (y - 68) },
			} as Edge);
		});
		if (children.rest > 0) nodes.push({ id: " children", type: "more", position: { x: at(below - 1).x, y: at(below - 1).y }, data: { count: children.rest, place: "child" } });

		jumps.shown.forEach((jump, n) => {
			thought(jump.project, "jump", -385, row(n, left, 78));
			edges.push({
				id: `jump ${jump.project.slug}`, source: jump.project.slug, sourceHandle: "right", target: center.slug, targetHandle: "left",
				type: "jump", className: styles.jump!, data: { jump },
			});
		});
		if (jumps.rest > 0) nodes.push({ id: " jumps", type: "more", position: { x: -385, y: row(real - 1, left, 78) }, data: { count: jumps.rest, place: "jump" } });

		// Under the real ones, their right edges in one line.
		ghosts.forEach((ghost, n) => {
			nodes.push({ id: ` ghost ${ghost.to}`, type: "ghost", position: { x: -415, y: row(real + n, left, 78) }, data: { ghost } });
			edges.push({ id: `ghost ${ghost.to}`, source: ` ghost ${ghost.to}`, sourceHandle: "right", target: center.slug, targetHandle: "left", className: styles.toGhost! });
		});

		nodes.push({ id: " live", type: "live", position: { x: 255, y: 0 }, data: { star: starOf(center) } });
		edges.push({ id: "live", source: center.slug, sourceHandle: "right", target: " live", targetHandle: "left", className: styles.toLive! });
		return { nodes, edges };
	}, [center, projects, stars, ghostKey, all]);

	// The view follows its room, and what stands in it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: for a new room or other nodes
	useEffect(() => {
		if (width === 0 || height === 0) return;
		const frame = requestAnimationFrame(() => void flow.fitView(FIT));
		return () => cancelAnimationFrame(frame);
	}, [width, height, nodes.length]);

	return (
		<Around value={{ ...props, showAll: (place) => setAll([...all, place]) }}>
			<ReactFlow
				aria-label={t("brain")}
				className={styles.flow}
				data-ruddir-middle={center.slug}
				edges={edges}
				edgeTypes={EDGES}
				edgesFocusable={false}
				elementsSelectable={false}
				fitView
				fitViewOptions={FIT}
				maxZoom={2}
				minZoom={0.3}
				nodeOrigin={[0.5, 0.5]}
				nodeTypes={NODES}
				nodes={nodes}
				nodesConnectable={false}
				nodesDraggable={false}
				nodesFocusable={false}
				panOnScroll
				zoomOnDoubleClick={false}
			>
				<div className={styles.controls}>
					<button aria-label={t("zoomIn")} onClick={() => void flow.zoomIn({ duration: 150 })} title={t("zoomIn")} type="button">
						<AddIcon aria-hidden="true" />
					</button>
					<button aria-label={t("zoomOut")} onClick={() => void flow.zoomOut({ duration: 150 })} title={t("zoomOut")} type="button">
						<span aria-hidden="true">−</span>
					</button>
				</div>
			</ReactFlow>
		</Around>
	);
}
