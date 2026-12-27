// One project's thread: how much attention it gets, what it needs, what is next, and what stays known about it.

import type { RequestView } from "@earendil-works/pi-roam/v1";
import { ArrowBackIcon, ChevronRightIcon, CloseIcon, LockIcon, NeurologyIcon, OpenInNewIcon, useMessages, useRequest } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { ProjectModeValue, PulseActivityEntryValue, WorkItemValue, WorkProjectValue } from "./contract.ts";
import { AskMia, Assets } from "./ask.tsx";
import { Doing, ToAgent } from "./live-view.tsx";
import { SessionLink, type StageLabel } from "./live.tsx";
import { messages } from "./messages.ts";
import { addresses, age, crew, gates, happened, isPlace, type Jump, type JumpLabel, need, openItems, placesFor, type Pulse, plain, reference, type Star, when, who } from "./model.ts";
import { PinButton, type SetPinned } from "./nav.tsx";
import styles from "./workspace.module.css";

export type SetMode = (project: WorkProjectValue, mode: ProjectModeValue) => void;

/** Puts a node under a realm or an area; "": under nothing. */
export type SetParent = (project: WorkProjectValue, parent: string) => void;

/** How a connection reads: its kinds, or what the role is where its note says so. */
export const jumpWords = ({ labels, note }: Jump, t: (label: JumpLabel) => string): string => {
	const words = labels.map((label) => (label === "role" && note !== undefined ? note : t(label))).join(", ");
	return words.length > 26 ? `${words.slice(0, 25).trimEnd()}…` : words;
};

/** Focus, Active or Park. Without the right to change it, only the mode. */
export function ModeSwitch({ project, setMode }: { readonly project: WorkProjectValue; readonly setMode: SetMode | undefined }) {
	const { t } = useMessages(messages);
	if (setMode === undefined) return <p className={styles.dim}>{t(project.mode === "focus" ? "inFocus" : project.mode)}</p>;
	return (
		// biome-ignore lint/a11y/useSemanticElements: a fieldset can't be laid out as a row
		<div aria-label={t("attention")} className={styles.modes} role="group">
			{(
				[
					["focus", t("focus"), t("focusOf", project.name)],
					["moving", t("letMove"), t("letMoveOf", project.name)],
					["parked", t("park"), t("parkOf", project.name)],
				] as const
			).map(([mode, label, spoken]) => (
				<button aria-label={spoken} aria-pressed={project.mode === mode} key={mode} onClick={() => setMode(project, mode)} type="button">
					{label}
				</button>
			))}
		</div>
	);
}

/** Where the node is, and the other realms and areas it can go to. One that only the lens hides isn't named. */
function MoveTo({ project, projects, setParent }: { readonly project: WorkProjectValue; readonly projects: readonly WorkProjectValue[]; readonly setParent: SetParent }) {
	const { t } = useMessages(messages);
	const places = placesFor(project.slug, projects);
	const at = projects.find(({ slug }) => slug === project.parent);
	return (
		<label className={styles.moveTo}>
			<span>{t("moveTo")}</span>
			<select data-ruddir-move={project.slug} onChange={(event) => setParent(project, event.currentTarget.value)} value={at?.slug ?? ""}>
				<option value="">{t("noPlace")}</option>
				{at === undefined || places.some(({ slug }) => slug === at.slug) ? null : <option value={at.slug}>{at.name}</option>}
				{places.map(({ slug, path }) => (
					<option key={slug} value={slug}>
						{path}
					</option>
				))}
			</select>
		</label>
	);
}

/** What there is to know at a glance, the first `most` of it; nothing where there is nothing. `mode` names the mode too. */
export function Badges({ star, mode = false, most = 4 }: { readonly star: Star; readonly mode?: boolean; readonly most?: number }) {
	const { t } = useMessages(messages);
	const { project, working, asks, items } = star;
	const shown = [
		mode && project.mode !== "parked" ? <span data-tone={project.mode} key="mode">{t(project.mode === "focus" ? "focus" : "moving")}</span> : null,
		asks > 0 ? <span data-tone="need" key="need">{t("decisions", asks)}</span> : null,
		working > 0 ? <span data-tone="working" key="working">{t("working", working)}</span> : null,
		items > 0 ? <span key="items">{t("itemCount", items)}</span> : null,
	]
		.filter((each) => each !== null)
		.slice(0, most);
	return project.private || shown.length === 0 ? null : <span className={styles.badges}>{shown}</span>;
}

const THOUGHTS = 6;
const RECENT = 4;
const IDLE = 2;

export function ProjectThread({
	project,
	projects,
	items,
	pulse,
	requests,
	width,
	pulseUnknown,
	setMode,
	setPinned,
	setParent,
	onCopy,
	onClose,
	onBrain,
	onRequest,
	onProject,
	onOpenItem,
	stageLabel,
}: {
	readonly project: WorkProjectValue;
	readonly projects: readonly WorkProjectValue[];
	readonly items: readonly WorkItemValue[];
	readonly pulse: Pulse;
	readonly requests: readonly RequestView[];
	/** How wide it stands beside the view; `undefined` where it covers it. */
	readonly width: number | undefined;
	readonly pulseUnknown: boolean;
	readonly setMode: SetMode | undefined;
	readonly setPinned: SetPinned | undefined;
	readonly setParent: SetParent | undefined;
	/** Copies the node's reference. */
	readonly onCopy: (project: WorkProjectValue) => void;
	readonly onClose: () => void;
	/** `undefined` while the Brain is what shows. */
	readonly onBrain: (() => void) | undefined;
	/** Puts a request on top of the deck. */
	readonly onRequest: (id: string) => void;
	readonly onProject: (slug: string) => void;
	readonly onOpenItem: (item: string) => void;
	readonly stageLabel: StageLabel;
}) {
	const { t, locale } = useMessages(messages);
	const { renderDescription } = useRequest(undefined);
	const title = useId();
	const heading = useRef<HTMLHeadingElement>(null);
	const [allThoughts, setAllThoughts] = useState(false);
	const [allRecent, setAllRecent] = useState(false);
	const now = Date.now();
	useEffect(() => heading.current?.focus({ preventScroll: true }), []);

	const { working, idle } = crew(project.private ? [] : pulse.running, project.slug);
	const agents = project.private ? [] : pulse.agents.filter((agent) => agent.project === project.slug && agent.state === "working");
	const own = openItems(project, items);
	const next = plain(project.nextStep);
	const last = plain(project.lastResult);
	const asks = need(project);
	const thoughts = project.private ? [] : (project.thoughts ?? []);
	const links = addresses(project);
	const { jumps } = gates(project.slug, projects);
	// A thought is told once, by itself.
	const recent = project.private ? [] : pulse.activity.filter((entry) => entry.project === project.slug && !entry.action.startsWith("thought:"));
	const updated = age(project.updatedAt, now, locale);

	return (
		<section
			aria-labelledby={title}
			className={styles.thread}
			data-beside={width === undefined ? undefined : ""}
			data-ruddir-thread={project.slug}
			style={width === undefined ? undefined : { inlineSize: `${width}px` }}
		>
			<div className={styles.threadBar}>
				<button className={styles.quiet} onClick={onClose} type="button">
					{width === undefined ? <ArrowBackIcon aria-hidden="true" /> : <CloseIcon aria-hidden="true" />}
					{t(width === undefined ? "back" : "close")}
				</button>
				<span className={styles.space} />
				<PinButton pins={projects.filter(({ pinned }) => pinned === true).length} project={project} setPinned={setPinned} word />
				{onBrain === undefined ? null : (
					<button className={styles.quiet} onClick={onBrain} type="button">
						<NeurologyIcon aria-hidden="true" />
						{t("jumpToBrain")}
					</button>
				)}
			</div>
			<header className={styles.threadHead}>
				<h1 id={title} ref={heading} tabIndex={-1}>
					{project.name}
					{project.private ? <LockIcon aria-hidden="true" /> : null}
				</h1>
				<div className={styles.about}>
					{project.private || updated === "" ? null : <p className={styles.dim}>{t("updated", updated)}</p>}
					<button aria-label={t("copyIdOf", project.name)} className={styles.quiet} data-ruddir-copy-id={project.slug} onClick={() => onCopy(project)} title={reference(project)} type="button">
						<CopyIcon />
						{t("copyId")}
					</button>
				</div>
				{isPlace(project) ? null : <ModeSwitch project={project} setMode={setMode} />}
				{setParent === undefined ? null : <MoveTo project={project} projects={projects} setParent={setParent} />}
				<AskMia project={project} />
			</header>
			{project.private ? (
				<p className={styles.dim}>{t("privateNote")}</p>
			) : (
				<>
					{requests.map((request) => (
						<div className={styles.ask} key={request.request}>
							<p>{renderDescription(request)}</p>
							<button className={styles.answer} onClick={() => onRequest(request.request)} type="button">
								{t("answerIt")}
							</button>
						</div>
					))}
					{asks === "" ? null : (
						<div className={styles.ask}>
							<p>{asks}</p>
							<small>{t("answerInChat")}</small>
						</div>
					)}
					<h2 className={styles.group}>{t("liveNow")}</h2>
					{pulseUnknown ? <p className={styles.dim}>{t("pulseUnknown")}</p> : working.length + idle.length + agents.length + own.length === 0 ? <p className={styles.dim}>{t("quiet")}</p> : null}
					{working.length + idle.length === 0 ? null : (
						<Part title={t("sessions")}>
							{[...working, ...idle.slice(0, IDLE)].map((session) => (
								<SessionLink key={session.sessionId} session={session} />
							))}
						</Part>
					)}
					{agents.length === 0 ? null : (
						<Part title={t("agents")}>
							{agents.map((agent) => (
								<div className={styles.liveRow} data-state="working" key={agent.id}>
									<ToAgent agent={agent}>
										<Doing of={agent} />
									</ToAgent>
								</div>
							))}
						</Part>
					)}
					{own.length === 0 ? null : (
						<Part title={t("openWork")}>
							<ul className={styles.plainRows}>
								{own.map((item) => (
									<li key={item.id}>
										<button aria-label={t("openItem", item.title, stageLabel[item.stage])} onClick={() => onOpenItem(item.id)} type="button">
											<b>{item.title}</b>
											<span data-stage={item.stage}>{stageLabel[item.stage]}</span>
											<ChevronRightIcon aria-hidden="true" />
										</button>
									</li>
								))}
							</ul>
						</Part>
					)}
					<Part title={t("nextStep")}>
						<p data-none={next === "" ? "" : undefined}>{next || t("noNext")}</p>
					</Part>
					{recent.length === 0 ? null : (
						<Part title={t("recent")}>
							{(allRecent ? recent : recent.slice(0, RECENT)).map((entry, n) => (
								<Entry entry={entry} items={items} key={`${entry.id} ${n}`} now={now} onOpenItem={onOpenItem} stageLabel={stageLabel} />
							))}
							<More all={allRecent} hidden={recent.length - RECENT} onPress={() => setAllRecent(!allRecent)} />
						</Part>
					)}
					<h2 className={styles.group}>{t("kept")}</h2>
					{thoughts.length === 0 ? null : (
						<Part title={t("thoughts")}>
							<ul className={styles.thoughts}>
								{(allThoughts ? thoughts : thoughts.slice(0, THOUGHTS)).map((thought) => (
									<li data-thought={thought.kind} key={thought.id}>
										<span>
											{t(thought.kind)}
											<time dateTime={thought.at}>{when(thought.at, now, locale)}</time>
										</span>
										<p>{plain(thought.text)}</p>
									</li>
								))}
							</ul>
							<More all={allThoughts} hidden={thoughts.length - THOUGHTS} onPress={() => setAllThoughts(!allThoughts)} />
						</Part>
					)}
					{jumps.length === 0 ? null : (
						<Part title={t("connected")}>
							<ul className={styles.plainRows}>
								{jumps.map((jump) => (
									<li key={jump.project.slug}>
										<button data-jump={jump.project.slug} onClick={() => onProject(jump.project.slug)} type="button">
											<b>
												{jump.project.name}
												{jump.note === undefined ? null : <small>{jump.note}</small>}
											</b>
											<span>{jump.labels.map((label) => t(label)).join(", ")}</span>
										</button>
									</li>
								))}
							</ul>
						</Part>
					)}
					{links.length === 0 ? null : (
						<Part title={t("links")}>
							<ul className={styles.plainRows}>
								{links.map(({ href, label }) => (
									<li key={href}>
										<a href={href} rel="noreferrer" target="_blank" title={href}>
											<b>{label}</b>
											<OpenInNewIcon aria-hidden="true" />
										</a>
									</li>
								))}
							</ul>
						</Part>
					)}
					<Assets assets={project.assets ?? []} />
					<Part title={t("lastResult")}>
						<p data-none={last === "" ? "" : undefined}>{last || t("noLast")}</p>
					</Part>
				</>
			)}
		</section>
	);
}

function Part({ title, children }: { readonly title: string; readonly children: ReactNode }) {
	return (
		<section className={styles.part}>
			<h3>{title}</h3>
			{children}
		</section>
	);
}

/** Pi Roam has no icon for copying. */
const CopyIcon = () => (
	<svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.6" viewBox="0 0 20 20">
		<rect height="10" rx="2" width="10" x="7" y="7" />
		<path d="M13 4.5V4a1.5 1.5 0 0 0-1.5-1.5h-7A1.5 1.5 0 0 0 3 4v7a1.5 1.5 0 0 0 1.5 1.5H5" />
	</svg>
);

/** Shows the rest of a list, or its first rows alone again. */
export function More({ all, hidden, onPress }: { readonly all: boolean; readonly hidden: number; readonly onPress: () => void }) {
	const { t } = useMessages(messages);
	return hidden <= 0 ? null : (
		<button aria-expanded={all} className={styles.more} onClick={onPress} type="button">
			{all ? t("showLess") : t("showMore", hidden)}
		</button>
	);
}

/** One line of what happened; of a Work item, the way to it on the board. */
function Entry({
	entry,
	items,
	now,
	stageLabel,
	onOpenItem,
}: {
	readonly entry: PulseActivityEntryValue;
	readonly items: readonly WorkItemValue[];
	readonly now: number;
	readonly stageLabel: StageLabel;
	readonly onOpenItem: (item: string) => void;
}) {
	const { t, locale } = useMessages(messages);
	const what = happened(entry, items);
	const did = what.stage !== undefined ? t("movedTo", stageLabel[what.stage] ?? what.stage) : what.created ? t("filed") : undefined;
	const words = (
		<>
			<b>{what.mode !== undefined ? t(what.mode === "focus" ? "nowFocus" : what.mode === "moving" ? "nowMoving" : "parked") : what.card ? t("cardUpdated") : what.about}</b>
			<time dateTime={entry.at}>{when(entry.at, now, locale)}</time>
			<span>{[did, who(entry.by)].filter(Boolean).join(" · ")}</span>
		</>
	);
	const { item } = what;
	return item === undefined ? (
		<div className={styles.entry}>{words}</div>
	) : (
		<button className={styles.entry} onClick={() => onOpenItem(item)} type="button">
			{words}
		</button>
	);
}
