// The Brain on a phone: one node in the middle and its four gates, one under the other. What it is under, itself, what
// is live in it, what it is connected with and how, and its parts. A press on any of them puts it in the middle.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type AroundProps, LiveGate } from "./brain.tsx";
import { AskMiaButton } from "./ask.tsx";
import { messages } from "./messages.ts";
import { gates, plain, type Star } from "./model.ts";
import { Ghost, Name, PinButton } from "./nav.tsx";
import { Badges, jumpWords } from "./thread.tsx";
import styles from "./workspace.module.css";

const CHILDREN = 6;
const JUMPS = 5;

export function Plex({ center, lit, projects, stars, live, pulseUnknown, setPinned, ghosts, onCenter, onLive }: AroundProps) {
	const { t } = useMessages(messages);
	const [allChildren, setAllChildren] = useState(false);
	const [allJumps, setAllJumps] = useState(false);
	const { children, jumps } = gates(center.slug, projects);
	const starOf = (slug: string): Star | undefined => stars.find(({ project }) => project.slug === slug);
	const star = starOf(center.slug) ?? { project: center, working: 0, asks: 0, items: 0 };
	const next = center.private ? "" : plain(center.nextStep);
	const isProject = (center.nodeType ?? "project") === "project";
	const maybe = ghosts === undefined ? [] : ghosts.list;
	const alone = children.length + jumps.length + maybe.length === 0;
	const more = (count: number, show: () => void) =>
		count <= 0 ? null : (
			<button className={styles.moreNodes} onClick={show} type="button">
				{t("moreLinked", count)}
			</button>
		);
	return (
		<div className={styles.around} data-ruddir-plex={center.slug}>
			<article className={styles.center} data-copy-node={center.slug} data-lit={lit === center.slug ? "" : undefined} data-mode={center.mode}>
				<div className={styles.centerTop}>
					<h2>
						{isProject ? null : <small>{t(center.nodeType!)}</small>}
						<Name of={center} />
					</h2>
					<div className={styles.tools}>
						<AskMiaButton key={center.slug} project={center} />
						<PinButton pins={projects.filter(({ pinned }) => pinned === true).length} project={center} setPinned={setPinned} />
					</div>
				</div>
				<Badges mode most={1} star={star} />
				{center.private ? <p>{t("privateNote")}</p> : next !== "" ? <p>{next}</p> : isProject ? <p className={styles.dim}>{t("noNext")}</p> : null}
				<LiveGate live={live} onLive={onLive} pulseUnknown={pulseUnknown} says={t("openLive", center.name)} star={star} />
			</article>
			{jumps.length === 0 ? null : (
				<section aria-label={t("connected")}>
					<h3>{t("connected")}</h3>
					<ul className={styles.jumps}>
						{(allJumps ? jumps : jumps.slice(0, JUMPS)).map((jump) => (
							<li key={jump.project.slug}>
								<button data-copy-node={jump.project.slug} data-lit={lit === jump.project.slug ? "" : undefined} data-plex-node={jump.project.slug} onClick={() => onCenter(jump.project.slug)} type="button">
									<span>{jumpWords(jump, t)}</span>
									<b>{jump.project.name}</b>
								</button>
							</li>
						))}
					</ul>
					{allJumps ? null : more(jumps.length - JUMPS, () => setAllJumps(true))}
				</section>
			)}
			{ghosts === undefined || maybe.length === 0 ? null : (
				<section aria-label={t("maybe")}>
					<h3>{t("maybe")}</h3>
					<ul className={styles.ghosts}>
						{maybe.map((ghost) => (
							<li key={ghost.to}>
								<Ghost ghost={ghost} ghosts={ghosts} onGo={onCenter} />
							</li>
						))}
					</ul>
				</section>
			)}
			{children.length === 0 ? null : (
				<section aria-label={t("inside")}>
					<h3>{t("inside")}</h3>
					<ul className={styles.near}>
						{(allChildren ? children : children.slice(0, CHILDREN)).map((project) => {
							const its = starOf(project.slug);
							return (
								<li key={project.slug}>
									<button data-copy-node={project.slug} data-lit={lit === project.slug ? "" : undefined} data-mode={project.mode} data-plex-node={project.slug} onClick={() => onCenter(project.slug)} type="button">
										<b>
											<Name of={project} />
										</b>
										{its === undefined ? null : <Badges mode most={2} star={its} />}
									</button>
								</li>
							);
						})}
					</ul>
					{allChildren ? null : more(children.length - CHILDREN, () => setAllChildren(true))}
				</section>
			)}
			{alone && !center.private ? <p className={styles.alone}>{t("noLinks")}</p> : null}
		</div>
	);
}
