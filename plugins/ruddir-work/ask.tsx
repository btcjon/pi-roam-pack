// What a node's thread adds for Mia: a line that goes to her chat as Owner's own message, and where the node's things are.

import { type KindName, PI_WORKSPACE, type SessionId, sessionOf, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { ArrowUpwardIcon, ChatBubbleIcon, CheckIcon, CloseIcon, ErrorLine, OpenInNewIcon, useAction, useHeld, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AssetValue, WorkProjectValue } from "./contract.ts";
import { messages } from "./messages.ts";
import { miaOf, toMia, webAddress } from "./model.ts";
import styles from "./workspace.module.css";

const CHILDREN = ["children"] as const;
/** Only Send is used of her chat: none of its messages are read. */
const NO_READ = [] as const;
const SENT_MS = 6_000;
/** How long the window stays to say that it went. */
const CLOSE_MS = 900;

/** The session of Mia's chat, where the reader sees one. */
function useMia(): SessionId | undefined {
	const pi = useWorkspace(PI_WORKSPACE, CHILDREN);
	const mia = pi.kind === "ready" ? miaOf(pi.held.data.children.rows as readonly { workspace: WorkspaceId; kind: KindName; name: string }[]) : undefined;
	return mia === undefined ? undefined : sessionOf(mia);
}

/** Nothing where the reader sees no chat of Mia's. */
export function AskMia({ project }: { readonly project: WorkProjectValue }) {
	const mia = useMia();
	return mia === undefined ? null : <Line key={mia} project={project} session={mia} />;
}

/** Beside the pin of the node in the middle: the same line, in a window of its own. */
export function AskMiaButton({ project }: { readonly project: WorkProjectValue }) {
	const { t } = useMessages(messages);
	const mia = useMia();
	/** The stage: in it the window has the stage's colours, and is out of the graph, which would pan under it. */
	const [stage, setStage] = useState<Element>();
	if (mia === undefined) return null;
	return (
		<>
			<button
				aria-haspopup="dialog"
				aria-label={t("askMiaAbout", project.name)}
				className={styles.pin}
				data-icon=""
				data-ruddir-ask={project.slug}
				onClick={(event) => setStage(event.currentTarget.closest("[data-ruddir-workspace]") ?? document.body)}
				title={t("askMiaTitle")}
				type="button"
			>
				<ChatBubbleIcon aria-hidden="true" />
			</button>
			{stage === undefined ? null : createPortal(<AskWindow onClose={() => setStage(undefined)} project={project} session={mia} />, stage)}
		</>
	);
}

function AskWindow({ project, session, onClose }: { readonly project: WorkProjectValue; readonly session: SessionId; readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	const title = useId();
	const dialog = useRef<HTMLDialogElement>(null);
	/** Whether the press began on the backdrop: one that selects words and ends out there closes nothing. */
	const outside = useRef(false);
	const [sent, setSent] = useState(false);
	useLayoutEffect(() => {
		dialog.current?.showModal();
		dialog.current?.querySelector("input")?.focus();
	}, []);
	useEffect(() => {
		if (!sent) return;
		const timer = setTimeout(() => dialog.current?.close(), CLOSE_MS);
		return () => clearTimeout(timer);
	}, [sent]);
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: Escape is the backdrop's key
		<dialog
			aria-labelledby={title}
			className={styles.askWindow}
			data-ruddir-ask-window={project.slug}
			onClick={(event) => {
				if (outside.current && event.target === event.currentTarget) event.currentTarget.close();
			}}
			onClose={onClose}
			onKeyDown={(event) => {
				if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
				// This window alone: not the thread under it as well.
				event.preventDefault();
				event.stopPropagation();
				event.currentTarget.close();
			}}
			onPointerDown={(event) => {
				outside.current = event.target === event.currentTarget;
			}}
			ref={dialog}
		>
			<div>
				<header>
					<h2 id={title}>{t("askMiaAbout", project.name)}</h2>
					<button aria-label={t("close")} onClick={() => dialog.current?.close()} title={t("close")} type="button">
						<CloseIcon aria-hidden="true" />
					</button>
				</header>
				<Line key={session} onSent={() => setSent(true)} project={project} session={session} />
			</div>
		</dialog>
	);
}

/** `onSent`: it stands in a window, which says so where her chat takes nothing. */
function Line({ project, session, onSent }: { readonly project: WorkProjectValue; readonly session: SessionId; readonly onSent?: () => void }) {
	const { t } = useMessages(messages);
	const main = useMainConversation(session);
	const feed = useHeld(AgentConversation, main.kind === "ready" ? { session, conversation: main.main } : undefined, NO_READ);
	const held = feed.kind === "ready" ? feed.held : undefined;
	const may = held?.can.send;
	const action = useAction(held);
	const [words, setWords] = useState("");
	const [state, setState] = useState<"sending" | "sent">();
	const [error, setError] = useState<string>();
	/** What is on its way or was refused: the same words sent again are the same message, taken once. */
	const last = useRef<{ readonly text: string; readonly requestId: string }>(undefined);
	useEffect(() => {
		if (state !== "sent") return;
		const timer = setTimeout(() => setState(undefined), SENT_MS);
		return () => clearTimeout(timer);
	}, [state]);
	// A chat this reader may not write in.
	if (feed.kind === "unavailable" || (held !== undefined && may === undefined)) return onSent === undefined ? null : <ErrorLine text={t("miaAway")} />;

	const ready = may !== undefined && words.trim() !== "" && state !== "sending";
	const send = async () => {
		if (!ready) return;
		const text = toMia(project, words);
		if (last.current?.text !== text) last.current = { text, requestId: uuidv7() };
		const { requestId } = last.current;
		setState("sending");
		setError(undefined);
		// As Enter in her chat: at work, she takes it at her next step.
		const reply = await action.overlap((ctx) => may.submit({ parts: [text], whenBusy: "steer", to: "agent", requestId }, ctx));
		if (reply.kind !== "done") {
			setState(undefined);
			setError(t("notSent"));
			return;
		}
		last.current = undefined;
		setWords("");
		setState("sent");
		onSent?.();
	};
	return (
		<form
			className={styles.askMia}
			data-ruddir-ask-mia={project.slug}
			onSubmit={(event) => {
				event.preventDefault();
				void send();
			}}
		>
			<div>
				<input
					aria-label={t("askMiaAbout", project.name)}
					autoComplete="off"
					enterKeyHint="send"
					maxLength={4000}
					onChange={(event) => {
						setWords(event.target.value);
						if (state === "sent") setState(undefined);
					}}
					onKeyDown={(event) => {
						// Enter that ends an input method's word sends nothing (Safari reports it as key 229).
						if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
					}}
					placeholder={state === "sent" ? "" : t("askMia")}
					readOnly={state === "sending"}
					type="text"
					value={words}
				/>
				<span role="status">{state === "sent" ? t("sentToMia") : null}</span>
				<button aria-label={t("sendToMia")} disabled={!ready} title={t("sendToMia")} type="submit">
					<ArrowUpwardIcon aria-hidden="true" />
				</button>
			</div>
			<ErrorLine text={error ?? (feed.kind === "failed" ? t("miaAway") : undefined)} />
		</form>
	);
}

/** Where a node's things are, folded: a web address opens, a path is copied. */
export function Assets({ assets }: { readonly assets: readonly AssetValue[] }) {
	const { t } = useMessages(messages);
	const [copied, setCopied] = useState<{ readonly target: string; readonly ok: boolean }>();
	useEffect(() => {
		if (copied === undefined) return;
		const timer = setTimeout(() => setCopied(undefined), 2_500);
		return () => clearTimeout(timer);
	}, [copied]);
	if (assets.length === 0) return null;
	const copy = async (target: string) => {
		try {
			await navigator.clipboard.writeText(target);
			setCopied({ target, ok: true });
		} catch {
			setCopied({ target, ok: false });
		}
	};
	return (
		<details className={styles.assets} data-ruddir-assets="">
			<summary>{t("assets", assets.length)}</summary>
			<ul>
				{assets.map(({ label, kind, target }) => {
					const href = webAddress(target);
					const now = copied?.target === target ? copied : undefined;
					return (
						<li key={target}>
							{href === undefined ? (
								<button aria-label={t("copyPath", label)} data-asset={kind} onClick={() => void copy(target)} title={target} type="button">
									<b>{label}</b>
									<small>{now === undefined ? target : t(now.ok ? "copied" : "notCopied")}</small>
									{now?.ok === true ? <CheckIcon aria-hidden="true" /> : null}
								</button>
							) : (
								<a data-asset={kind} href={href} rel="noreferrer" target="_blank" title={target}>
									<b>{label}</b>
									<OpenInNewIcon aria-hidden="true" />
								</a>
							)}
						</li>
					);
				})}
			</ul>
			<span className={styles.unseen} role="status">
				{copied === undefined ? null : t(copied.ok ? "copied" : "notCopied")}
			</span>
		</details>
	);
}
