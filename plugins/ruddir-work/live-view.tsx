// Live: every chat and background agent that works right now, then what was busy lately, and under them the projects
// that are going. What waits for Owner's answer is in the deck above. A press opens the chat, or the agent in it; the
// project beside it leads to its node in the Brain.

import { SubagentPane } from "@earendil-works/pi-roam/v1/web/subagents";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ChevronRightIcon, LockIcon, NeurologyIcon, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import type { PulseAgentValue, PulseSessionValue, WorkItemValue } from "./contract.ts";
import type { StageLabel } from "./live.tsx";
import { messages } from "./messages.ts";
import { ago, atWork, isPlace, lasted, lately, type Pulse, type Star } from "./model.ts";
import { Badges, More } from "./thread.tsx";
import styles from "./workspace.module.css";

/** How much of what was busy lately shows before a press. */
const LATELY = 8;

export function Live({
	pulse,
	known,
	askedUnknown,
	items,
	stars,
	selected,
	stageLabel,
	onNode,
	onProject,
	onOpenItem,
}: {
	readonly pulse: Pulse;
	/** Whether the pulse was read: not yet, or it can't be. */
	readonly known: "yes" | "loading" | "unknown";
	/** Pi's requests, which the deck above shows, can't be read. */
	readonly askedUnknown: boolean;
	readonly items: readonly WorkItemValue[];
	/** Every project, in order. */
	readonly stars: readonly Star[];
	readonly selected: string | undefined;
	readonly stageLabel: StageLabel;
	/** Puts a node in the middle of the Brain. */
	readonly onNode: (slug: string) => void;
	readonly onProject: (slug: string) => void;
	readonly onOpenItem: (item: string) => void;
}) {
	const { t, locale } = useMessages(messages);
	const [all, setAll] = useState(false);
	const now = Date.now();
	const crews = atWork(pulse);
	const before = lately(pulse, items, now);
	const going = stars.filter(({ project }) => project.mode !== "parked" && !isPlace(project));
	const names = new Map(stars.map(({ project }) => [project.slug, project.name]));
	const node = (slug: string | undefined) => {
		const name = names.get(slug ?? "");
		return slug === undefined || name === undefined ? null : (
			<button aria-label={t("showInBrain", name)} className={styles.toNode} data-live-node={slug} onClick={() => onNode(slug)} title={t("showInBrain", name)} type="button">
				<NeurologyIcon aria-hidden="true" />
				<span>{name}</span>
			</button>
		);
	};
	const when = (at: string | undefined) => (at === undefined ? "" : ago(at, now, locale));

	return (
		<div className={styles.liveView}>
			<div className={styles.liveIn}>
				{askedUnknown ? <p className={styles.dim}>{t("needsUnknown")}</p> : null}
				<section className={styles.section} data-section="running">
					<h2>{t("runningNow")}</h2>
					{known === "unknown" ? <p className={styles.quietLine}>{t("pulseUnknown")}</p> : known === "loading" ? <p className={styles.quietLine}>{t("loading")}</p> : null}
					{known === "yes" && crews.length === 0 && pulse.locked === undefined ? <p className={styles.quietLine}>{t("allQuiet")}</p> : null}
					<ul>
						{crews.map(({ session, agents }) => (
							<li key={session?.sessionId ?? agents[0]!.id}>
								{session === undefined ? null : (
									<div className={styles.liveRow} data-state="working">
										<ToSession session={session}>
											{session.doing === undefined && agents.length > 0 ? t("agentsAtWork", agents.length) : <Doing of={session} />}
										</ToSession>
										{node(session.project)}
									</div>
								)}
								{agents.map((agent) => (
									<div className={styles.liveRow} data-state="working" data-under={session === undefined ? undefined : ""} key={agent.id}>
										<ToAgent agent={agent}>
											<Doing of={agent} />
										</ToAgent>
										{/* Its chat says it already. */}
										{agent.project === session?.project ? null : node(agent.project)}
									</div>
								))}
							</li>
						))}
					</ul>
					{pulse.locked === undefined ? null : (
						<p className={styles.quietLine} data-live-locked="">
							<LockIcon aria-hidden="true" />
							{t("lockedAtWork", pulse.locked)}
						</p>
					)}
					{pulse.partial === true ? <p className={styles.quietLine}>{t("partial")}</p> : null}
				</section>

				{before.length === 0 ? null : (
					<section className={styles.section} data-section="lately">
						<h2>{t("lately")}</h2>
						<ul>
							{(all ? before : before.slice(0, LATELY)).map((each) =>
								each.kind === "session" ? (
									<li className={styles.liveRow} key={each.session.sessionId}>
										<ToSession session={each.session}>{when(each.at)}</ToSession>
										{node(each.session.project)}
									</li>
								) : each.kind === "agent" ? (
									<li className={styles.liveRow} data-state={each.agent.state} key={each.agent.id}>
										<ToAgent agent={each.agent}>
											{t(each.agent.state === "failed" ? "agentFailed" : each.agent.state === "stopped" ? "agentStopped" : "agentFinished")} · {when(each.at)}
										</ToAgent>
										{node(each.agent.project)}
									</li>
								) : (
									<li className={styles.liveRow} data-state={each.item.stage === "live" ? "finished" : undefined} key={each.item.id}>
										<button className={styles.liveMain} data-item={each.item.id} onClick={() => onOpenItem(each.item.id)} type="button">
											<Words name={each.item.title}>
												{t("workItem")} · {stageLabel[each.item.stage]} · {when(each.at)}
											</Words>
										</button>
										{node(each.item.project)}
									</li>
								),
							)}
						</ul>
						<More all={all} hidden={before.length - LATELY} onPress={() => setAll(!all)} />
					</section>
				)}

				{going.length === 0 ? null : (
					<section className={styles.section} data-section="going">
						<h2>{t("going")}</h2>
						<div className={styles.going}>
							{going.map((star) => (
								<button
									aria-current={selected === star.project.slug ? "true" : undefined}
									data-mode={star.project.mode}
									data-project={star.project.slug}
									key={star.project.slug}
									onClick={() => onProject(star.project.slug)}
									type="button"
								>
									<b>
										{star.project.name}
										{star.project.private ? <LockIcon aria-label={t("private")} role="img" /> : null}
									</b>
									<Badges mode star={star} />
								</button>
							))}
						</div>
					</section>
				)}
			</div>
		</div>
	);
}

/** What an agent does, for how long, and on which model. */
export function Doing({ of }: { readonly of: Pick<PulseAgentValue, "doing" | "elapsedMs" | "model"> }) {
	const { t, locale } = useMessages(messages);
	const does = t(of.doing === "thinking" ? "doesThink" : of.doing === "tools" ? "doesTools" : of.doing === "compacting" ? "doesCompact" : "atWork");
	return (
		<>
			{[does, of.elapsedMs === undefined ? "" : lasted(of.elapsedMs, locale)].filter(Boolean).join(" · ")}
			{of.model === undefined ? null : <i> · {of.model}</i>}
		</>
	);
}

function Words({ name, children }: { readonly name: string; readonly children: ReactNode }) {
	return (
		<>
			<b>{name}</b>
			<span>{children}</span>
		</>
	);
}

function ToSession({ session, children }: { readonly session: PulseSessionValue; readonly children: ReactNode }) {
	const links = useLinks();
	return (
		<a
			className={styles.liveMain}
			data-ruddir-session={session.sessionId}
			href={links.href({ kind: "workspace", workspace: session.sessionId as WorkspaceId }, { kind: "app", app: CodingApp })}
		>
			<Words name={session.name}>{children}</Words>
			<ChevronRightIcon aria-hidden="true" />
		</a>
	);
}

/** A background agent: a press opens it beside its chat. Where the lens hides the chat there is nothing to open. */
export function ToAgent({ agent, children }: { readonly agent: PulseAgentValue; readonly children: ReactNode }) {
	const links = useLinks();
	if (agent.sessionId === undefined || agent.conversation === undefined)
		return (
			<div className={styles.liveMain} data-ruddir-agent={agent.id}>
				<Words name={agent.name}>{children}</Words>
			</div>
		);
	const at = { kind: "app", app: CodingApp, piece: ["~side", SubagentPane.part, agent.conversation] } as const;
	return (
		<a className={styles.liveMain} data-ruddir-agent={agent.id} href={links.href({ kind: "workspace", workspace: agent.sessionId as WorkspaceId }, at)}>
			<Words name={agent.name}>{children}</Words>
			<ChevronRightIcon aria-hidden="true" />
		</a>
	);
}
