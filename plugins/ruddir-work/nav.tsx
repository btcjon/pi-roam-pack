// The ways through the Brain besides its gates: the pins, where Owner was before, what a node is under, and what nobody
// has put anywhere yet.

import { ArrowBackIcon, CloseIcon, KeepIcon, KeepOffIcon, LockIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import type { JumpSuggestionValue, WorkProjectValue } from "./contract.ts";
import type { Ghosts } from "./live.tsx";
import { messages } from "./messages.ts";
import { MAX_PINS } from "./nodes.ts";
import styles from "./workspace.module.css";

export type SetPinned = (project: WorkProjectValue, pinned: boolean) => void;
type Go = (slug: string) => void;

/** A node's name, with a lock where Work Only hides it. */
export function Name({ of }: { readonly of: WorkProjectValue }) {
	const { t } = useMessages(messages);
	return (
		<>
			{of.name}
			{of.private || !(of.zone === undefined || of.zone === "work" || of.zone === "public") ? <LockIcon aria-label={t("private")} role="img" /> : null}
		</>
	);
}

/** Pins a node, or takes its pin off. `word`: says so beside its icon. */
export function PinButton({ project, pins, setPinned, word = false }: { readonly project: WorkProjectValue; readonly pins: number; readonly setPinned: SetPinned | undefined; readonly word?: boolean }) {
	const { t } = useMessages(messages);
	if (setPinned === undefined) return null;
	const pinned = project.pinned === true;
	const full = !pinned && pins >= MAX_PINS;
	const says = full ? t("pinsFull") : t(pinned ? "unpin" : "pin", project.name);
	return (
		<button aria-label={says} aria-pressed={pinned} className={styles.pin} data-icon={word ? undefined : ""} data-ruddir-pin={project.slug} disabled={full} onClick={() => setPinned(project, !pinned)} title={says} type="button">
			{pinned ? <KeepOffIcon aria-hidden="true" /> : <KeepIcon aria-hidden="true" />}
			{word ? t(pinned ? "unpinIt" : "pinIt") : null}
		</button>
	);
}

/** A connection that could be: why, and one press to keep it or be rid of it. */
export function Ghost({ ghost, ghosts, onGo }: { readonly ghost: JumpSuggestionValue; readonly ghosts: Ghosts; readonly onGo: Go }) {
	const { t } = useMessages(messages);
	const { to, name, reason } = ghost;
	return (
		<div className={styles.ghost} data-copy-node={to} data-ghost={to}>
			<button onClick={() => onGo(to)} title={`${name}: ${reason}`} type="button">
				<b>{name}</b>
				<small>{reason}</small>
			</button>
			<button aria-label={t("keepJump", name)} data-ghost-keep="" onClick={() => ghosts.keep(ghost)} type="button">
				{t("keep")}
			</button>
			<button aria-label={t("dismissJump", name)} data-ghost-dismiss="" onClick={() => ghosts.dismiss(ghost)} type="button">
				<CloseIcon aria-hidden="true" />
			</button>
		</div>
	);
}

/** The pins, and the nodes that were in the middle before this one, the last at the end. */
export function Ways({
	projects,
	center,
	trail,
	crumbs,
	onGo,
	onBackTo,
	setPinned,
	children,
}: {
	readonly projects: readonly WorkProjectValue[];
	readonly center: string;
	readonly trail: readonly string[];
	/** How many past thoughts there is room for. */
	readonly crumbs: number;
	readonly onGo: Go;
	readonly onBackTo: Go;
	/** `undefined` for a reader who may not change the pins. */
	readonly setPinned: SetPinned | undefined;
	/** What stands before the pins. */
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const pins = projects.filter(({ pinned }) => pinned === true);
	const past = trail.flatMap((slug) => projects.filter((each) => each.slug === slug));
	const last = past.at(-1);
	return (
		<div className={styles.ways}>
			{children}
			{pins.length === 0 ? null : (
				<nav aria-label={t("pins")} className={styles.pins}>
					{pins.map((each) => (
						<div aria-current={each.slug === center ? "true" : undefined} className={styles.pinned} data-copy-node={each.slug} key={each.slug}>
							<button data-pin={each.slug} onClick={() => onGo(each.slug)} type="button">
								<KeepIcon aria-hidden="true" />
								<span>{each.name}</span>
							</button>
							{setPinned === undefined ? null : (
								<button aria-label={t("unpin", each.name)} data-ruddir-unpin={each.slug} onClick={() => setPinned(each, false)} title={t("unpin", each.name)} type="button">
									<CloseIcon aria-hidden="true" />
								</button>
							)}
						</div>
					))}
				</nav>
			)}
			{last === undefined ? null : (
				<nav aria-label={t("pastThoughts")} className={styles.crumbs}>
					<button aria-label={t("backTo", last.name)} data-ruddir-back="" onClick={() => onBackTo(last.slug)} type="button">
						<ArrowBackIcon aria-hidden="true" />
						{t("back")}
					</button>
					{past.slice(-crumbs).map((each) => (
						<button data-copy-node={each.slug} data-crumb={each.slug} key={each.slug} onClick={() => onBackTo(each.slug)} type="button">
							<span>{each.name}</span>
						</button>
					))}
				</nav>
			)}
		</div>
	);
}

/** What the middle is under, from the top: My World › Work › Career. */
export function Path({ path, onGo }: { readonly path: readonly WorkProjectValue[]; readonly onGo: Go }) {
	const { t } = useMessages(messages);
	return path.length === 0 ? null : (
		<nav aria-label={t("partOf")} className={styles.path}>
			{path.map((each) => (
				<button data-copy-node={each.slug} data-path={each.slug} key={each.slug} onClick={() => onGo(each.slug)} type="button">
					<Name of={each} />
				</button>
			))}
		</nav>
	);
}

export function Unplaced({ nodes, onGo }: { readonly nodes: readonly WorkProjectValue[]; readonly onGo: Go }) {
	const { t } = useMessages(messages);
	return nodes.length === 0 ? null : (
		<section aria-label={t("notPlaced")} className={styles.unplaced}>
			<h3>{t("notPlaced")}</h3>
			<div className={styles.chips}>
				{nodes.map((each) => (
					<button data-copy-node={each.slug} data-unplaced={each.slug} key={each.slug} onClick={() => onGo(each.slug)} type="button">
						<Name of={each} />
					</button>
				))}
			</div>
		</section>
	);
}
