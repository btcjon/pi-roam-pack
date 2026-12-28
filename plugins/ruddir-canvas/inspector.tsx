// The slide-over inspector: the selected artboard's HTML, CSS and JSX, and the canvas's design tokens. Drafts live in the
// pane, so closing the inspector, selecting another artboard or an agent's edit loses no typing.

import { CheckIcon, CloseIcon, CodeIcon, DeleteIcon, LayersIcon } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type ArtboardActions, ViewportSwitcher } from "./artboard.tsx";
import styles from "./canvas.module.css";
import { type Artboard, parseLiveUrl } from "./contract.ts";
import { toJsx, usedTokens } from "./jsx.ts";
import { parseColor, recolor, rootCss, tokenName, tokenProblem } from "./tokens.ts";

export const TABS = ["html", "css", "jsx", "tokens"] as const;
export type Tab = (typeof TABS)[number];
const TAB_NAMES: Readonly<Record<Tab, string>> = { html: "HTML", css: "CSS", jsx: "JSX", tokens: "Tokens" };

/** Unsaved text, and what it was typed over: when that changed since, somebody else edited it. */
export interface Draft {
	readonly base: string;
	readonly text: string;
}

export const draftKey = (id: string, field: "html" | "css") => `${id}:${field}`;

export async function copyText(text: string): Promise<void> {
	if (navigator.clipboard !== undefined) return navigator.clipboard.writeText(text);
	// Pi opened over plain http has no clipboard API.
	const area = document.createElement("textarea");
	area.value = text;
	area.style.position = "fixed";
	area.style.opacity = "0";
	document.body.append(area);
	area.select();
	const copied = document.execCommand("copy");
	area.remove();
	if (!copied) throw new Error("The browser didn't allow copying.");
}

function Editor(props: {
	label: string;
	saved: string;
	draft: Draft | undefined;
	busy: boolean;
	editedBy: string;
	onDraft(draft: Draft | undefined): void;
	onApply(text: string): void;
}) {
	const { saved, draft, onDraft, onApply, busy } = props;
	const text = draft?.text ?? saved;
	const dirty = draft !== undefined && draft.text !== saved;
	const conflict = dirty && draft.base !== saved;
	const apply = () => {
		if (dirty && !busy) onApply(text);
	};
	return (
		<div className={styles.editor}>
			<textarea
				className={styles.code}
				aria-label={props.label}
				value={text}
				spellCheck={false}
				autoCapitalize="off"
				autoCorrect="off"
				wrap="off"
				onChange={(e) => onDraft({ base: draft?.base ?? saved, text: e.target.value })}
				onKeyDown={(e) => {
					if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
						e.preventDefault();
						apply();
					}
					if (e.key === "Escape") {
						e.stopPropagation();
						e.currentTarget.blur();
					}
				}}
			/>
			{conflict && (
				<div className={styles.notice} role="status">
					{props.editedBy === "human" ? "This" : `${props.editedBy} or someone else`} changed while you typed. Apply replaces it.
				</div>
			)}
			<div className={styles.editorFoot}>
				<span className={styles.hint}>{dirty ? "Unsaved" : "Saved"}</span>
				<span className={styles.spacer} />
				{dirty && (
					<button type="button" className={styles.btn} onClick={() => onDraft(undefined)}>
						{conflict ? "Use theirs" : "Discard"}
					</button>
				)}
				<button type="button" className={`${styles.btn} ${styles.btnPrimary}`} disabled={!dirty || busy} onClick={apply}>
					{busy ? "Applying…" : "Apply"} <kbd className={styles.kbd}>⌘S</kbd>
				</button>
			</div>
		</div>
	);
}

function JsxTab(props: { artboard: Artboard; tokens: Readonly<Record<string, string>>; onError(text: string): void }) {
	const { artboard, tokens } = props;
	const [copied, setCopied] = useState(false);
	const code = useMemo(() => {
		const page = new DOMParser().parseFromString(artboard.html, "text/html");
		const used = usedTokens(`${artboard.html}\n${artboard.css}`, tokens);
		const css = Object.keys(used).length > 0 ? `${rootCss(used)}\n${artboard.css}` : artboard.css;
		const kept = [...page.head.children].filter((e) => e.matches("style, link[rel~=stylesheet]"));
		return toJsx(artboard.title, css, [...kept, ...page.body.childNodes]);
	}, [artboard.html, artboard.css, artboard.title, tokens]);
	useEffect(() => {
		if (!copied) return;
		const timer = window.setTimeout(() => setCopied(false), 1400);
		return () => window.clearTimeout(timer);
	}, [copied]);
	return (
		<div className={styles.editor}>
			<pre className={styles.code} tabIndex={0} aria-label="React JSX">
				{code}
			</pre>
			<div className={styles.editorFoot}>
				<span className={styles.hint}>Only the tokens it uses</span>
				<span className={styles.spacer} />
				<button
					type="button"
					className={`${styles.btn} ${styles.btnPrimary}`}
					onClick={() => {
						copyText(code).then(
							() => setCopied(true),
							(cause) => props.onError(String(cause instanceof Error ? cause.message : cause)),
						);
					}}
				>
					{copied ? <CheckIcon /> : <CodeIcon />} {copied ? "Copied" : "Copy JSX"}
				</button>
			</div>
		</div>
	);
}

/** A colour's swatch; hex and rgb values open the system's picker, others are only shown. */
function Swatch(props: { name: string; value: string; onPreview(value: string): void; onSave(value: string): void }) {
	const picked = parseColor(props.value);
	const input = useRef<HTMLInputElement | null>(null);
	const latest = useRef(props);
	latest.current = props;
	useEffect(() => {
		// React's onChange is the DOM's `input`; the DOM's `change` says a colour was chosen. Safari sends it all along a
		// drag in the picker, so the save waits for a pause: one undo step, not fifty.
		const element = input.current;
		let timer: number | undefined;
		const save = () => {
			timer = undefined;
			const old = parseColor(latest.current.value);
			if (element && old) latest.current.onSave(recolor(old, element.value));
		};
		const onChange = () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(save, 350);
		};
		element?.addEventListener("change", onChange);
		return () => {
			element?.removeEventListener("change", onChange);
			if (timer === undefined) return;
			window.clearTimeout(timer);
			save();
		};
	}, [picked === undefined]);
	const shown = CSS.supports("color", props.value) && !props.value.includes("var(");
	return (
		<span className={styles.swatch} data-empty={!shown || undefined}>
			<span className={styles.swatchFill} style={shown ? { background: props.value } : undefined} />
			{picked && (
				<input
					ref={input}
					type="color"
					value={picked.hex}
					aria-label={`Colour of ${props.name}`}
					onChange={(e) => props.onPreview(recolor(picked, e.target.value))}
				/>
			)}
		</span>
	);
}

function TokensTab(props: {
	tokens: Readonly<Record<string, string>>;
	drafts: Readonly<Record<string, string>>;
	onDraft(name: string, value: string | undefined): void;
	onSave(name: string, value: string): Promise<boolean>;
}) {
	const { tokens, drafts, onDraft, onSave } = props;
	const [name, setName] = useState("");
	const [value, setValue] = useState("");
	const [problem, setProblem] = useState<string | null>(null);
	const save = (key: string, next: string) => {
		if (next === tokens[key]) onDraft(key, undefined);
		else if (tokenProblem(next) === undefined) void onSave(key, next);
	};
	const add = async () => {
		const key = tokenName(name);
		if (key === undefined) return setProblem("Name it like --brand: letters, digits and dashes.");
		if (tokens[key] !== undefined) return setProblem(`${key} exists already; change it above.`);
		const wrong = tokenProblem(value);
		if (wrong !== undefined) return setProblem(wrong);
		setProblem(null);
		if (await onSave(key, value.trim())) {
			setName("");
			setValue("");
		}
	};
	return (
		<div className={styles.tokens}>
			<div className={styles.tokenList}>
				{Object.entries(tokens).map(([key, saved]) => {
					const text = drafts[key] ?? saved;
					const wrong = drafts[key] === undefined ? undefined : tokenProblem(text);
					return (
						<div key={key} className={styles.token}>
							<Swatch name={key} value={text} onPreview={(next) => onDraft(key, next)} onSave={(next) => save(key, next)} />
							<label className={styles.tokenText}>
								<span className={styles.tokenName}>{key}</span>
								<input
									className={styles.tokenValue}
									value={text}
									spellCheck={false}
									aria-invalid={wrong !== undefined}
									title={wrong}
									onChange={(e) => onDraft(key, e.target.value)}
									onBlur={() => save(key, text.trim())}
									onKeyDown={(e) => {
										if (e.key === "Enter" && !e.nativeEvent.isComposing) save(key, text.trim());
										if (e.key !== "Escape") return;
										e.stopPropagation();
										onDraft(key, undefined);
									}}
								/>
							</label>
						</div>
					);
				})}
			</div>
			<form
				className={styles.tokenAdd}
				onSubmit={(e) => {
					e.preventDefault();
					void add();
				}}
			>
				<input className={styles.field} placeholder="--brand" aria-label="New token's name" value={name} onChange={(e) => setName(e.target.value)} />
				<input className={styles.field} placeholder="#e06d53" aria-label="New token's value" value={value} onChange={(e) => setValue(e.target.value)} />
				<button type="submit" className={styles.btn}>
					Add
				</button>
			</form>
			{problem && (
				<div className={styles.formError} role="alert">
					{problem}
				</div>
			)}
		</div>
	);
}

export function Inspector(props: {
	artboard: Artboard | undefined;
	width: number;
	height: number;
	tab: Tab;
	onTab(tab: Tab): void;
	onClose(): void;
	drafts: Readonly<Record<string, Draft>>;
	onDraft(key: string, draft: Draft | undefined): void;
	/** The draft being saved. */
	saving: string | null;
	onApply(id: string, field: "html" | "css", text: string): void;
	onSnapshot(artboard: Artboard, url: string): void;
	tokens: Readonly<Record<string, string>>;
	tokenDrafts: Readonly<Record<string, string>>;
	onTokenDraft(name: string, value: string | undefined): void;
	onTokenSave(name: string, value: string): Promise<boolean>;
	actions: ArtboardActions;
	onError(text: string): void;
}) {
	const { artboard, tab, drafts, actions } = props;
	const liveUrl = artboard === undefined ? null : parseLiveUrl(artboard.html);
	const unsaved = (field: Tab) => {
		if (artboard === undefined || (field !== "html" && field !== "css")) return false;
		const draft = drafts[draftKey(artboard.id, field)];
		return draft !== undefined && draft.text !== artboard[field];
	};

	let body: ReactNode;
	if (tab === "tokens") {
		body = <TokensTab tokens={props.tokens} drafts={props.tokenDrafts} onDraft={props.onTokenDraft} onSave={props.onTokenSave} />;
	} else if (artboard === undefined) {
		body = <div className={styles.empty}>Click an artboard to see its {TAB_NAMES[tab]}.</div>;
	} else if (liveUrl !== null) {
		body = (
			<div className={styles.empty}>
				<p>This is a live page, so its code stays on its own site. A snapshot is a copy you can edit.</p>
				<button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={() => props.onSnapshot(artboard, liveUrl)}>
					Make an editable snapshot
				</button>
			</div>
		);
	} else if (tab === "jsx") {
		body = <JsxTab artboard={artboard} tokens={props.tokens} onError={props.onError} />;
	} else {
		const key = draftKey(artboard.id, tab);
		body = (
			<Editor
				key={key}
				label={`${TAB_NAMES[tab]} of ${artboard.title}`}
				saved={artboard[tab]}
				draft={drafts[key]}
				busy={props.saving === key}
				editedBy={artboard.updatedBy}
				onDraft={(draft) => props.onDraft(key, draft)}
				onApply={(text) => props.onApply(artboard.id, tab, text)}
			/>
		);
	}

	return (
		<aside className={styles.inspector} aria-label="Inspector" data-inspector="">
			<div className={styles.inspectorHead}>
				<div className={styles.inspectorTitle}>
					{artboard?.title ?? "Canvas"}
					<span className={styles.hint}>
						{artboard === undefined
							? "Nothing selected"
							: `${props.width} × ${props.height}${artboard.updatedBy === "human" || artboard.updatedBy === "system" ? "" : `, edited by ${artboard.updatedBy}`}`}
					</span>
				</div>
				<button type="button" className={styles.headerBtn} title="Close inspector" aria-label="Close inspector" onClick={props.onClose}>
					<CloseIcon />
				</button>
			</div>
			{artboard && (
				<div className={styles.inspectorTools}>
					<ViewportSwitcher width={props.width} height={props.height} onPick={(w, h) => actions.resize(artboard.id, w, h)} />
					<span className={styles.spacer} />
					<button type="button" className={styles.headerBtn} title="Duplicate" aria-label="Duplicate" onClick={() => actions.duplicate(artboard.id)}>
						<LayersIcon />
					</button>
					<button type="button" className={styles.headerBtn} title="Delete" aria-label="Delete" onClick={() => actions.remove(artboard.id)}>
						<DeleteIcon />
					</button>
				</div>
			)}
			<div className={styles.tabs} role="tablist" aria-label="Inspector">
				{TABS.map((each) => (
					<button
						key={each}
						type="button"
						role="tab"
						className={styles.tab}
						aria-selected={tab === each}
						onClick={() => props.onTab(each)}
					>
						{TAB_NAMES[each]}
						{unsaved(each) && <span className={styles.unsaved} title="Unsaved" />}
					</button>
				))}
			</div>
			<div className={styles.inspectorBody} role="tabpanel" aria-label={TAB_NAMES[tab]}>
				{body}
			</div>
		</aside>
	);
}
