// One artboard on the canvas: its header bar, its page in a sandboxed frame, and its resize handles. The pane owns every
// gesture (`web.tsx`): what is pressed is told by `data-drag`, `data-resize` and `data-artboard`.

import { CheckIcon, CodeIcon, DeleteIcon, LayersIcon, OpenInNewIcon, RefreshIcon } from "@earendil-works/pi-roam/v1/web";
import { memo, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import styles from "./canvas.module.css";
import { type Artboard, CANVAS_FRAME_PATH, parseLiveUrl, VIEWPORT_PRESETS } from "./contract.ts";
import type { Box } from "./geometry.ts";

export interface ArtboardActions {
	rename(id: string, title: string): void;
	startRename(id: string | null): void;
	resize(id: string, width: number, height: number): void;
	duplicate(id: string): void;
	remove(id: string): void;
	copy(id: string): void;
	reload(id: string): void;
	interact(id: string): void;
}

const DEVICES = VIEWPORT_PRESETS.filter((preset) => preset.id !== "card");

export function ViewportSwitcher(props: { width: number; height: number; onPick(width: number, height: number): void }) {
	return (
		<div className={styles.devices} role="group" aria-label="Viewport">
			{DEVICES.map((device) => (
				<button
					key={device.id}
					type="button"
					className={styles.device}
					aria-pressed={device.width === props.width && device.height === props.height}
					title={`${device.label}, ${device.dims}`}
					onClick={() => props.onPick(device.width, device.height)}
				>
					{device.label}
				</button>
			))}
		</div>
	);
}

/** The editable page: written into our own empty page, so a changed token or CSS shows without the frame reloading. */
const EditableFrame = memo(function EditableFrame(props: { title: string; html: string; css: string; rootCss: string }) {
	const { title, html, css, rootCss } = props;
	const frame = useRef<HTMLIFrameElement | null>(null);
	const [loads, setLoads] = useState(0);

	useLayoutEffect(() => {
		const page = frame.current?.contentDocument;
		if (loads === 0 || !page?.documentElement) return;
		const next = new DOMParser().parseFromString(html, "text/html");
		const add = (role: string, where: "prepend" | "append") => {
			const style = next.createElement("style");
			style.dataset.bloodCanvas = role;
			next.head[where](style);
		};
		// The page's own styles stand between: they may use the tokens, and the artboard's CSS may override them.
		add("tokens", "prepend");
		add("css", "append");
		// A pressed link would leave the artboard; a new window is what the sandbox refuses.
		const base = next.createElement("base");
		base.target = "_blank";
		next.head.append(base);
		page.replaceChild(page.adoptNode(next.documentElement), page.documentElement);
	}, [html, loads]);

	useLayoutEffect(() => {
		const page = frame.current?.contentDocument;
		const set = (role: string, text: string) => {
			const style = page?.querySelector(`style[data-blood-canvas="${role}"]`);
			if (style && style.textContent !== text) style.textContent = text;
		};
		set("tokens", rootCss);
		set("css", css);
	}, [html, css, rootCss, loads]);

	return (
		<iframe
			ref={frame}
			title={title}
			// No scripts, ever: the canvas reads and writes this page, so it shares Pi's origin.
			sandbox="allow-same-origin"
			className={styles.iframe}
			src={CANVAS_FRAME_PATH}
			onLoad={() => setLoads((n) => n + 1)}
		/>
	);
});

function RenameField(props: { title: string; onDone(title: string | null): void }) {
	const done = useRef(false);
	const finish = (title: string | null) => {
		// Enter and Escape take the field away, which blurs it: only the first counts.
		if (done.current) return;
		done.current = true;
		props.onDone(title);
	};
	return (
		<input
			className={styles.rename}
			defaultValue={props.title}
			aria-label="Artboard name"
			maxLength={120}
			autoFocus
			onFocus={(e) => e.currentTarget.select()}
			onBlur={(e) => finish(e.currentTarget.value)}
			onKeyDown={(e) => {
				e.stopPropagation();
				if (e.key === "Enter" && !e.nativeEvent.isComposing) finish(e.currentTarget.value);
				if (e.key === "Escape") finish(null);
			}}
		/>
	);
}

function HeaderButton(props: { label: string; children: ReactNode; onClick(): void }) {
	return (
		<button type="button" className={styles.headerBtn} title={props.label} aria-label={props.label} onClick={props.onClick}>
			{props.children}
		</button>
	);
}

export const ArtboardView = memo(function ArtboardView(
	props: Box & {
		artboard: Artboard;
		rootCss: string;
		selected: boolean;
		agent: boolean;
		interacting: boolean;
		renaming: boolean;
		resizing: boolean;
		copied: boolean;
		reloads: number;
		actions: ArtboardActions;
	},
) {
	const { artboard, x, y, width, height, actions, agent } = props;
	const { id, title } = artboard;
	const liveUrl = parseLiveUrl(artboard.html);
	return (
		<section
			className={styles.artboard}
			aria-label={title}
			data-artboard={id}
			data-selected={props.selected || undefined}
			data-agent={agent || undefined}
			style={{ left: x, top: y, width, height, ["--w" as string]: width }}
		>
			<header className={styles.header} data-drag="">
				{props.renaming ? (
					<RenameField
						title={title}
						onDone={(next) => {
							actions.startRename(null);
							if (next !== null && next.trim() !== "" && next.trim() !== title) actions.rename(id, next.trim());
						}}
					/>
				) : (
					<span className={styles.title} title={`${title} (double-click to rename)`} onDoubleClick={() => actions.startRename(id)}>
						{title}
					</span>
				)}
				{agent && (
					<span className={styles.agentBadge}>
						<span className={styles.agentDot} />
						Agent editing…
					</span>
				)}
				{liveUrl && (
					<span className={styles.liveBadge}>
						<span className={styles.liveDot} />
						Live
					</span>
				)}
				<span className={styles.size}>
					{width} × {height}
				</span>
				<span className={styles.spacer} />
				<span className={styles.headerDevices}>
					<ViewportSwitcher width={width} height={height} onPick={(w, h) => actions.resize(id, w, h)} />
				</span>
				<span className={styles.headerActions}>
					{liveUrl ? (
						<>
							<a className={styles.headerBtn} href={liveUrl} target="_blank" rel="noopener noreferrer" title={`Open ${liveUrl}`}>
								Open <OpenInNewIcon />
							</a>
							<HeaderButton label="Reload" onClick={() => actions.reload(id)}>
								<RefreshIcon />
							</HeaderButton>
						</>
					) : (
						<HeaderButton label={props.copied ? "Copied" : "Copy HTML and CSS"} onClick={() => actions.copy(id)}>
							{props.copied ? <CheckIcon /> : <CodeIcon />}
						</HeaderButton>
					)}
					<HeaderButton label="Duplicate" onClick={() => actions.duplicate(id)}>
						<LayersIcon />
					</HeaderButton>
					<HeaderButton label="Delete" onClick={() => actions.remove(id)}>
						<DeleteIcon />
					</HeaderButton>
				</span>
			</header>
			<div className={styles.page}>
				{liveUrl ? (
					<iframe
						key={props.reloads}
						title={title}
						sandbox="allow-scripts allow-same-origin allow-forms"
						className={styles.iframe}
						src={liveUrl}
					/>
				) : (
					<EditableFrame title={title} html={artboard.html} css={artboard.css} rootCss={props.rootCss} />
				)}
				{/* Over the page, so a press, drag, wheel or pinch there reaches the canvas; gone while the page is used. */}
				{!props.interacting && <div className={styles.shield} onDoubleClick={() => actions.interact(id)} />}
			</div>
			<div className={styles.resizeE} data-resize="e" />
			<div className={styles.resizeS} data-resize="s" />
			<div className={styles.resizeSE} data-resize="se" />
			{props.resizing && (
				<div className={styles.sizeBadge}>
					{width} × {height}
				</div>
			)}
		</section>
	);
});
