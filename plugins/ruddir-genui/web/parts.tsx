// The components that show. The ones that take something are in `inputs.tsx`, the table in `table.tsx`.

import { Diagram, imageLinks, Markdown } from "@earendil-works/elanor-markdown/react";
import { CodeSnippet } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, Fragment, type ReactNode, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { needsSignedImageUrl, resolveImageSrc } from "../core/image.ts";
import { isObject, type Json, type JsonObject } from "../core/model.ts";
import { textOf } from "../core/values.ts";
import { messages } from "../messages.ts";
import { Chart, Spark } from "./chart.tsx";
import { changesOf } from "./diff.ts";
import styles from "./ui.module.css";
import { type DrawnProps, Inside, Part, Parts, safeUrl, useSignedMedia } from "./ui.tsx";

export const listOf = (value: Json | undefined): readonly Json[] => (Array.isArray(value) ? value : []);
const TONES: ReadonlySet<string> = new Set(["info", "success", "warning", "danger", "muted"]);

/** A tone as the styles name it; the older names too. */
export function toneOf(value: Json | undefined): string | undefined {
	const tone = value === "warn" ? "warning" : value === "error" ? "danger" : value === "accent" ? "info" : value;
	return typeof tone === "string" && TONES.has(tone) ? tone : undefined;
}

/** An identifier may end a line after its `.`, `/`, `_` or `-`, never inside a word. */
const breakable = (code: string): ReactNode =>
	code.split(/(?<=[./_:-])(?=\w)/).map((part, index) => (
		<Fragment key={index}>
			{index > 0 && <wbr />}
			{part}
		</Fragment>
	));

/** One line of text with its bold, code and links; no Markdown blocks. */
export function Inline({ text }: { readonly text: string }): ReactNode {
	return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^\s)]+\))/).map((piece, index) => {
		if (piece.startsWith("**") && piece.length > 4) return <strong key={index}>{piece.slice(2, -2)}</strong>;
		if (piece.startsWith("`") && piece.length > 2) return <code key={index}>{breakable(piece.slice(1, -1))}</code>;
		const link = /^\[([^\]]+)\]\(([^\s)]+)\)$/.exec(piece);
		const href = link === null ? undefined : safeUrl(link[2]!);
		return href === undefined ? (
			<Fragment key={index}>{piece}</Fragment>
		) : (
			<a href={href} key={index} rel="noreferrer noopener" target="_blank">
				{link![1]}
			</a>
		);
	});
}

function Column({ node, scope }: DrawnProps) {
	const gap = typeof node.gap === "number" ? Math.min(48, Math.max(0, node.gap)) : undefined;
	return (
		<div className={styles.column} data-align={node.align} style={gap === undefined ? undefined : { gap }}>
			<Parts of={node.children} scope={scope} />
		</div>
	);
}

function Row({ node, scope }: DrawnProps) {
	return (
		<div className={styles.row} data-align={node.align} data-justify={node.justify}>
			<Parts of={node.children} scope={scope} />
		</div>
	);
}

function Grid({ node, scope, get }: DrawnProps) {
	const cols = Math.min(6, Math.max(1, Math.trunc(Number(get("cols") ?? 2)) || 2));
	return (
		<div className={styles.grid} data-cols={cols}>
			<Parts of={node.children} scope={scope} />
		</div>
	);
}

function Card({ node, scope, get, text }: DrawnProps) {
	return (
		<section className={styles.card} data-tone={toneOf(get("tone"))}>
			{text("eyebrow") !== "" && <p className={styles.eyebrow}>{text("eyebrow")}</p>}
			{text("title") !== "" && <h3 className={styles.h3}>{text("title")}</h3>}
			<Parts of={node.children} scope={scope} />
			{typeof node.child === "string" && <Part id={node.child} scope={scope} />}
		</section>
	);
}

function Tabs({ get, node, scope }: DrawnProps) {
	const [open, setOpen] = useState(0);
	const id = useId();
	const titles = listOf(get("tabs"));
	const tabs = listOf(node.tabs);
	const at = Math.min(open, Math.max(0, tabs.length - 1));
	const move = (by: number, list: HTMLElement) => {
		const next = (at + by + tabs.length) % tabs.length;
		setOpen(next);
		list.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus();
	};
	return (
		<div className={styles.column}>
			<div
				className={styles.tabs}
				onKeyDown={(event) => {
					if (event.key === "ArrowRight") move(1, event.currentTarget);
					else if (event.key === "ArrowLeft") move(-1, event.currentTarget);
				}}
				role="tablist"
			>
				{tabs.map((_tab, index) => {
					const title = titles[index];
					return (
						<button
							aria-controls={`${id}-${index}`}
							aria-selected={index === at}
							className={styles.tab}
							key={index}
							onClick={() => setOpen(index)}
							role="tab"
							tabIndex={index === at ? 0 : -1}
							type="button"
						>
							{isObject(title) ? textOf(title.title ?? title.label) : ""}
						</button>
					);
				})}
			</div>
			{/* All stay mounted, so a field on another tab is still sent. */}
			{tabs.map((tab, index) => (
				<div className={styles.column} hidden={index !== at} id={`${id}-${index}`} key={index} role="tabpanel">
					<Inside of={tab} scope={scope} />
				</div>
			))}
		</div>
	);
}

function Accordion({ get, node, scope }: DrawnProps) {
	const titles = listOf(get("items"));
	return (
		<div className={styles.folds}>
			{listOf(node.items).map((item, index) => {
				const shown = titles[index];
				return (
					<details className={styles.fold} key={index} open={isObject(shown) && shown.open === true}>
						<summary className={styles.summary}>{isObject(shown) ? textOf(shown.title) : textOf(shown)}</summary>
						<div className={styles.foldBody}>
							<Inside of={item} scope={scope} />
						</div>
					</details>
				);
			})}
		</div>
	);
}

const HEADINGS: Readonly<Record<string, "h2" | "h3" | "h4">> = {
	display: "h2",
	h1: "h2",
	h2: "h3",
	h3: "h4",
	h4: "h4",
	h5: "h4",
};
/** A picture elsewhere would tell its host that the message was read: it shows as a link. */
const MARKDOWN = { image: imageLinks.image };

function TextPart({ get, text }: DrawnProps) {
	const variant = text("variant") || "body";
	const Heading = HEADINGS[variant];
	const attributes = { "data-align": text("align") || undefined, "data-tone": toneOf(get("tone")) };
	if (Heading !== undefined)
		return (
			<Heading className={styles[variant]} {...attributes}>
				<Inline text={text("text")} />
			</Heading>
		);
	return (
		<div className={styles.text} data-mono={get("mono") === true || undefined} data-variant={variant} {...attributes}>
			<Markdown breaks components={MARKDOWN} text={text("text")} />
		</div>
	);
}

function Divider({ text }: DrawnProps) {
	return text("label") === "" ? (
		<hr className={styles.rule} />
	) : (
		<div className={styles.ruleLabel}>{text("label")}</div>
	);
}

export function BadgeView({ label, tone }: { readonly label: string; readonly tone: string | undefined }) {
	// Information is no verdict: it stays neutral, so a color always means good, watch out or bad.
	return (
		<span
			className={styles.badge}
			data-tone={tone === "info" ? undefined : tone}
			title={label.length > 24 ? label : undefined}
		>
			{label}
		</span>
	);
}

/** Up reads as good; `-` as down. An agent that means otherwise says so in words. */
export function Delta({ text }: { readonly text: string }) {
	const way = /^\s*[-−↓▼]/.test(text) ? "down" : /^\s*[+↑▲]/.test(text) ? "up" : undefined;
	return (
		<span className={styles.delta} data-way={way}>
			{text}
		</span>
	);
}

function Stat({ get, text }: DrawnProps) {
	const spark = listOf(get("spark")).map(Number).filter(Number.isFinite);
	return (
		<div className={styles.stat} data-size={text("size") || undefined}>
			<span className={styles.label}>{text("label")}</span>
			<span className={styles.figure}>
				<span className={styles.value}>{text("value")}</span>{" "}
				{text("delta") !== "" && <Delta text={text("delta")} />}
			</span>
			{spark.length > 1 && <Spark values={spark} />}
		</div>
	);
}

function Callout({ get, text }: DrawnProps) {
	return (
		<div className={styles.callout} data-tone={toneOf(get("tone")) ?? "info"} role="note">
			{text("title") !== "" && <strong>{text("title")}</strong>}
			<Markdown breaks components={MARKDOWN} text={text("content")} />
		</div>
	);
}

function KeyValue({ get }: DrawnProps) {
	return (
		<dl className={styles.pairs}>
			{listOf(get("pairs")).map((pair, index) => {
				const [name, value] = Array.isArray(pair)
					? pair
					: isObject(pair)
						? [pair.label ?? pair.key ?? pair.name ?? null, pair.value ?? null]
						: [pair, null];
				return (
					<div className={styles.pair} key={index}>
						<dt>{textOf(name)}</dt>
						<dd>
							<Inline text={textOf(value)} />
						</dd>
					</div>
				);
			})}
		</dl>
	);
}

/** An entry as `title` and `desc`, however it was written. */
function entryOf(item: Json): { readonly title: string; readonly desc: string } {
	if (!isObject(item)) return { title: textOf(item), desc: "" };
	return {
		title: textOf(item.title ?? item.label ?? item.text ?? item.content),
		desc: textOf(item.desc ?? item.description ?? item.meta ?? item.hint),
	};
}

function Entry({ item }: { readonly item: Json }) {
	const { title, desc } = entryOf(item);
	return (
		<div className={styles.entry}>
			<span>
				<Inline text={title} />
			</span>
			{desc !== "" && (
				<span className={styles.hint}>
					<Inline text={desc} />
				</span>
			)}
		</div>
	);
}

function List({ node, get, scope }: DrawnProps) {
	if (node.children !== undefined)
		return (
			<div className={node.direction === "horizontal" ? styles.row : styles.column}>
				<Parts of={node.children} scope={scope} />
			</div>
		);
	const words = textOf(typeof get("filter") === "object" ? "" : get("filter")).toLowerCase();
	const Kind = get("ordered") === true ? "ol" : "ul";
	return (
		<Kind className={styles.list}>
			{listOf(get("items")).map((item, index) =>
				words !== "" && !textOf(item).toLowerCase().includes(words) ? null : (
					<li key={index}>
						{isObject(item) && typeof item.child === "string" ? (
							<Part id={item.child} scope={scope} />
						) : (
							<Entry item={item} />
						)}
					</li>
				),
			)}
		</Kind>
	);
}

function Steps({ get }: DrawnProps) {
	const { t } = useMessages(messages);
	const now = get("current");
	const current = now === undefined || now === null ? undefined : Number(now);
	return (
		<ol className={styles.steps}>
			{listOf(get("steps")).map((step, index) => {
				const said = isObject(step) ? textOf(step.state ?? step.status) : "";
				const state = /^(done|complete|success)/.test(said)
					? "done"
					: /^(current|active|now|running|doing)/.test(said)
						? "current"
						: current === undefined || said !== ""
							? undefined
							: index < current
								? "done"
								: index === current
									? "current"
									: undefined;
				return (
					<li aria-current={state === "current" ? "step" : undefined} data-state={state} key={index}>
						<span aria-hidden="true" className={styles.mark}>
							{state === "done" ? "✓" : index + 1}
						</span>
						<div>
							<Entry item={step} />
							{state !== undefined && <span className={styles.unseen}>{t(state)}</span>}
						</div>
					</li>
				);
			})}
		</ol>
	);
}

function Timeline({ get }: DrawnProps) {
	return (
		<ol className={styles.timeline}>
			{listOf(get("items")).map((item, index) => (
				<li key={index}>
					{isObject(item) && <time className={styles.label}>{textOf(item.time ?? item.date ?? item.when)}</time>}
					<Entry item={item} />
				</li>
			))}
		</ol>
	);
}

function Progress({ get, text }: DrawnProps) {
	const value = Math.min(100, Math.max(0, Number(get("value")) || 0));
	const target = get("target");
	const label = text("label");
	const said = text("valueLabel") || `${Math.round(value)}%`;
	const meter = {
		"aria-label": label || said,
		"aria-valuemax": 100,
		"aria-valuemin": 0,
		"aria-valuenow": value,
		role: "progressbar",
	};
	if (text("variant") === "ring")
		return (
			<div className={styles.ringBox} {...meter}>
				<svg aria-hidden="true" className={styles.ring} viewBox="0 0 36 36">
					<circle cx="18" cy="18" r="16" />
					<circle cx="18" cy="18" data-done="" pathLength="100" r="16" strokeDasharray={`${value} 100`} />
				</svg>
				<span>
					{said}
					{label !== "" && <span className={styles.hint}> {label}</span>}
				</span>
			</div>
		);
	return (
		<div className={styles.progress}>
			<div className={styles.progressHead}>
				<span className={styles.label}>{label}</span>
				<span>{said}</span>
			</div>
			<div className={styles.track} {...meter}>
				<div className={styles.fill} style={{ inlineSize: `${value}%` }} />
				{typeof target === "number" && (
					<div className={styles.target} style={{ insetInlineStart: `${Math.min(100, target)}%` }} />
				)}
			</div>
		</div>
	);
}

function Mermaid({ text }: DrawnProps) {
	return (
		<figure className={styles.figureBox}>
			{text("title") !== "" && <figcaption className={styles.label}>{text("title")}</figcaption>}
			<div className={styles.scroll}>
				<Diagram label={text("title") || undefined} source={text("code")} />
			</div>
		</figure>
	);
}

function Diff({ get, text }: DrawnProps) {
	const { t } = useMessages(messages);
	const diffs =
		listOf(get("diffs")).length > 0
			? listOf(get("diffs"))
			: [{ path: text("path"), oldText: text("oldText"), newText: text("newText") }];
	return (diffs.filter(isObject) as JsonObject[]).map((diff, index) => {
		const lines = changesOf(textOf(diff.oldText), textOf(diff.newText));
		return (
			<figure className={styles.diff} key={index}>
				{textOf(diff.path) !== "" && <figcaption>{textOf(diff.path)}</figcaption>}
				<div className={styles.scroll}>
					<pre>
						{lines.length === 0
							? t("noChange")
							: lines.map((line, at) => (
									<span data-change={line.kind} key={at}>
										<span className={styles.unseen}>
											{line.kind === "add"
												? `${t("added")}: `
												: line.kind === "cut"
													? `${t("removed")}: `
													: ""}
										</span>
										<span aria-hidden="true">
											{{ add: "+ ", cut: "- ", same: "  ", gap: "⋯ " }[line.kind]}
										</span>
										{line.text}
										{"\n"}
									</span>
								))}
					</pre>
				</div>
			</figure>
		);
	});
}

function Code({ text }: DrawnProps) {
	return (
		<div className={styles.scroll}>
			<CodeSnippet>{text("code")}</CodeSnippet>
		</div>
	);
}

function LinkPart({ text }: DrawnProps) {
	const href = safeUrl(text("url"));
	if (href === undefined) return <span>{text("label")}</span>;
	return (
		<a className={styles.link} href={href} rel="noreferrer noopener" target="_blank">
			{text("label") || href}
		</a>
	);
}

function ImagePart({ text }: DrawnProps) {
	const [open, setOpen] = useState(false);
	const [failed, setFailed] = useState(false);
	const [loaded, setLoaded] = useState(false);
	const [retried, setRetried] = useState(false);
	const { url: signedMedia, refresh } = useSignedMedia();
	const url = text("url");
	const alt = text("description");
	const caption = text("caption");
	const fit = text("fit");
	const words = alt || caption || url;
	const waitingForSign = needsSignedImageUrl(url) && signedMedia === undefined;
	const src = waitingForSign ? undefined : resolveImageSrc(url, signedMedia);

	useEffect(() => {
		setFailed(false);
		setLoaded(false);
	}, [src]);

	useEffect(() => {
		setRetried(false);
	}, [url]);

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") setOpen(false);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [open]);

	if (waitingForSign) {
		return <div aria-label={words} className={styles.imagePlaceholder} role="img" />;
	}

	if (src === undefined || failed) {
		const href = safeUrl(url);
		return href === undefined ? (
			<span className={styles.hint}>{words}</span>
		) : (
			<a className={styles.link} href={href} rel="noreferrer noopener" target="_blank">
				{words}
			</a>
		);
	}

	const objectFit = fit === "cover" || fit === "contain" || fit === "fill" || fit === "scale-down" ? fit : undefined;

	return (
		<>
			<figure className={styles.figureBox}>
				<button
					aria-label={alt ? `Zoom image: ${alt}` : "Zoom image"}
					className={styles.imageButton}
					data-loading={!loaded ? "" : undefined}
					onClick={() => setOpen(true)}
					type="button"
				>
					<img
						alt={alt}
						className={styles.image}
						decoding="async"
						onError={() => {
							if (needsSignedImageUrl(url) && !retried) {
								setRetried(true);
								refresh();
								return;
							}
							setFailed(true);
						}}
						onLoad={() => setLoaded(true)}
						ref={(el) => {
							if (el !== null && el.complete && el.naturalHeight > 0) setLoaded(true);
						}}
						src={src}
						style={objectFit === undefined ? undefined : { objectFit }}
					/>
				</button>
				{caption !== "" && <figcaption className={styles.hint}>{caption}</figcaption>}
			</figure>
			{open &&
				typeof document !== "undefined" &&
				createPortal(
					<div
						aria-label={alt || caption || "Image preview"}
						aria-modal="true"
						className={styles.lightbox}
						onClick={() => setOpen(false)}
						role="dialog"
					>
						<button
							aria-label="Close image preview"
							className={styles.lightboxClose}
							onClick={(event) => {
								event.stopPropagation();
								setOpen(false);
							}}
							type="button"
						>
							×
						</button>
						<div className={styles.lightboxInner} onClick={(event) => event.stopPropagation()}>
							<img alt={alt} className={styles.lightboxImage} src={src} />
							{caption !== "" && <p className={styles.lightboxCaption}>{caption}</p>}
						</div>
					</div>,
					document.body,
				)}
		</>
	);
}

/** Video and audio show as links. */
function Media({ text }: DrawnProps) {
	const url = text("url");
	const words = text("description") || text("caption") || url;
	const href = safeUrl(url);
	return href === undefined ? (
		<span className={styles.hint}>{words}</span>
	) : (
		<a className={styles.link} href={href} rel="noreferrer noopener" target="_blank">
			{words}
		</a>
	);
}

/** A2UI names its icons; only their words are drawn. */
function Icon({ text }: DrawnProps) {
	return text("label") === "" ? null : <span className={styles.hint}>{text("label")}</span>;
}

/** What it opens shows below what opens it: a layer over the chat would be in the way there. */
function Modal({ node, scope }: DrawnProps) {
	return (
		<details className={styles.fold}>
			<summary className={styles.summary}>
				<span className={styles.modalTrigger} inert>
					<Part id={textOf(node.trigger)} scope={scope} />
				</span>
			</summary>
			<div className={styles.foldBody}>
				<Part id={textOf(node.content)} scope={scope} />
			</div>
		</details>
	);
}

function Fallback({ node, scope }: DrawnProps) {
	return (
		<section className={styles.card}>
			<ul className={styles.list}>
				{listOf(node.lines).map((line, index) => (
					<li key={index}>
						<Inline text={textOf(line)} />
					</li>
				))}
			</ul>
			<Parts of={node.children} scope={scope} />
		</section>
	);
}

export const PARTS: Readonly<Record<string, ComponentType<DrawnProps>>> = {
	Column,
	Row,
	Grid,
	Card,
	Tabs,
	Accordion,
	Text: TextPart,
	Divider,
	Stat,
	Callout,
	KeyValue,
	List,
	Steps,
	Timeline,
	Progress,
	Mermaid,
	Diff,
	Code,
	Icon,
	Modal,
	Fallback,
	Chart,
	Link: LinkPart,
	Image: ImagePart,
	Video: Media,
	AudioPlayer: Media,
	Badge: ({ get, text }) => <BadgeView label={text("label")} tone={toneOf(get("tone"))} />,
	Spacer: () => <div className={styles.spacer} />,
};
