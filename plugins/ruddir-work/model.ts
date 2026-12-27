// What Live, the Brain and a project's thread work out from the board's own data, apart from the page, so that plain node
// tests it. Nothing here is made up: a node is one on the board, a line is a connection it has there.

import type { KindName, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type {
	ProjectModeValue,
	ThoughtKindValue,
	PulseActivityEntryValue,
	PulseAgentValue,
	PulseSessionValue,
	WorkItemValue,
	WorkProjectValue,
	WorkPulseValue,
} from "./contract.ts";

const DAY = 86_400_000;

/** A card's words as a person reads them: no Markdown marks, and nothing for a card that says it doesn't know. */
export function plain(text: string): string {
	const words = text
		.replaceAll(/\[([^\]]+)\]\([^)]*\)/gu, "$1")
		.replaceAll(/\*\*|`/gu, "")
		.trim();
	return /^(unknown|none|n\/a|-|–|—)\.?$/iu.test(words) ? "" : words;
}

/** A text for one line: a web address in brackets is left to the thread, which links it. */
export const withoutAddresses = (text: string): string => text.replaceAll(/\s*\(https?:\/\/[^\s)]+\)/gu, "");

const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
const daysAgo = (at: number, now: number) => Math.max(0, Math.round((midnight(now) - midnight(at)) / DAY));

/** How long ago `iso` was, in the reader's language and whole days or more; "" when that isn't known. */
export function age(iso: string, now: number, locale?: string): string {
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return "";
	const days = daysAgo(at, now);
	const said = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
	if (days < 14) return said.format(-days, "day");
	if (days < 60) return said.format(-Math.round(days / 7), "week");
	if (days < 365) return said.format(-Math.round(days / 30.4), "month");
	return said.format(-Math.round(days / 365), "year");
}

export function clock(iso: string | number, locale?: string): string {
	const at = new Date(iso);
	return Number.isNaN(at.getTime()) ? "" : at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

/** `age`, and within a day how many minutes or hours ago. */
export function ago(iso: string, now: number, locale?: string): string {
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return "";
	const minutes = Math.max(0, Math.floor((now - at) / 60_000));
	const said = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
	if (minutes < 1) return said.format(0, "second");
	if (minutes < 60) return said.format(-minutes, "minute");
	return minutes < 1440 ? said.format(-Math.floor(minutes / 60), "hour") : age(iso, now, locale);
}

/** How long something goes on; "" under a minute. */
export function lasted(ms: number, locale?: string): string {
	const minutes = Math.floor(ms / 60_000);
	const said = (count: number, unit: string) => new Intl.NumberFormat(locale, { style: "unit", unit }).format(count);
	if (minutes < 1) return "";
	return minutes < 60 ? said(minutes, "minute") : [said(Math.floor(minutes / 60), "hour"), minutes % 60 === 0 ? "" : said(minutes % 60, "minute")].filter(Boolean).join(" ");
}

/** The time of something from today, the date of anything older. */
export function when(iso: string, now: number, locale?: string): string {
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return "";
	if (daysAgo(at, now) === 0) return clock(at, locale);
	return new Date(at).toLocaleDateString(locale, { month: "short", day: "numeric" });
}

/* -------------------------------- Projects --------------------------------- */

const RANK: Record<ProjectModeValue, number> = { focus: 0, moving: 1, parked: 2 };

/** The focus, what moves, what rests; by name within each, so that a line stays where the eye last found it. */
export function inOrder(projects: readonly WorkProjectValue[]): readonly WorkProjectValue[] {
	return [...projects].sort((a, b) => RANK[a.mode] - RANK[b.mode] || a.name.localeCompare(b.name));
}

/** What a project's own card asks of Owner: "" for none, and for a private project always. */
export const need = (project: WorkProjectValue): string => (project.private ? "" : plain(project.needsJon));

/** A project's Work items that aren't over, those that wait or were touched last first. A private project shows none. */
export function openItems(project: WorkProjectValue, items: readonly WorkItemValue[]): readonly WorkItemValue[] {
	if (project.private) return [];
	return items
		.filter((item) => item.project === project.slug && item.stage !== "live" && item.stage !== "dropped")
		.sort((a, b) => Number(b.stage === "blocked") - Number(a.stage === "blocked") || b.updatedAt.localeCompare(a.updatedAt));
}

/* ---------------------------------- Gates ---------------------------------- */

/** How a connection reads from the node in the middle. */
export type JumpLabel = "dependsOn" | "neededBy" | "inspiredBy" | "inspires" | "role" | "related";
export type Jump = { readonly project: WorkProjectValue; readonly labels: readonly JumpLabel[]; readonly note?: string };
/** What stands around a node: what it belongs to above, its parts below, what it is connected with to the left. */
export type Gates = {
	readonly parents: readonly WorkProjectValue[];
	readonly children: readonly WorkProjectValue[];
	readonly jumps: readonly Jump[];
};

const READS = {
	depends_on: ["dependsOn", "neededBy"],
	inspired_by: ["inspiredBy", "inspires"],
	participates_in: ["role", "role"],
	related_to: ["related", "related"],
} as const;

/** Every connection of a node, from both ends: its own and those others say about it, old `links` as related ones. */
export function gates(slug: string, projects: readonly WorkProjectValue[]): Gates {
	const by = new Map(projects.map((each) => [each.slug, each]));
	const center = by.get(slug);
	if (center === undefined) return { parents: [], children: [], jumps: [] };
	const parents = new Set<string>();
	const children = new Set<string>();
	const jumps = new Map<string, { readonly labels: Set<JumpLabel>; note?: string }>();
	if (center.parent !== undefined) parents.add(center.parent);
	const jump = (other: string, label: JumpLabel, note?: string) => {
		const known = jumps.get(other) ?? { labels: new Set() };
		known.labels.add(label);
		if (note !== undefined) known.note ??= note;
		jumps.set(other, known);
	};
	for (const each of projects) {
		if (each.parent === slug) children.add(each.slug);
		const own = each.slug === slug;
		for (const { to, kind, note } of each.edges ?? []) {
			if (!own && to !== slug) continue;
			const other = own ? to : each.slug;
			if (kind === "contains") (own ? children : parents).add(other);
			else jump(other, READS[kind][own ? 0 : 1], note);
		}
		for (const to of each.links ?? []) if (own || to === slug) jump(own ? to : each.slug, "related");
	}
	const nodes = (slugs: ReadonlySet<string>) => inOrder(projects.filter((each) => each.slug !== slug && slugs.has(each.slug)));
	return {
		parents: nodes(parents),
		children: nodes(children),
		// A private node's connections would say too much. One that is above or below already isn't told again as related.
		jumps: center.private
			? []
			: inOrder(projects.filter((each) => each.slug !== slug && !each.private && jumps.has(each.slug))).flatMap((project): Jump[] => {
					const { labels, note } = jumps.get(project.slug)!;
					const typed = [...labels].filter((label) => label !== "related");
					if (typed.length === 0 && (parents.has(project.slug) || children.has(project.slug))) return [];
					return [{ project, labels: typed.length === 0 ? ["related"] : typed, ...(note === undefined ? {} : { note }) }];
				}),
	};
}

/** The way down to a node, from the top: what it is under, and what that is under. */
export function pathTo(slug: string, projects: readonly WorkProjectValue[]): readonly WorkProjectValue[] {
	const path: WorkProjectValue[] = [];
	for (let at = gates(slug, projects).parents[0]; at !== undefined && at.slug !== slug && !path.includes(at); ) {
		path.unshift(at);
		at = projects.find((each) => each.slug === at?.parent) ?? gates(at.slug, projects).parents[0];
	}
	return path;
}

/** The realms and areas a node may go under, each with the way down to it: not itself, nothing below it, no client's. */
export function placesFor(slug: string, projects: readonly WorkProjectValue[]): readonly { readonly slug: string; readonly path: string }[] {
	const path = (of: WorkProjectValue) => [...pathTo(of.slug, projects), of];
	return projects
		.filter((each) => isPlace(each) && each.zone?.startsWith("client:") !== true && !path(each).some((above) => above.slug === slug))
		.map((each) => ({ slug: each.slug, path: path(each).map(({ name }) => name).join(" › ") }))
		.sort((a, b) => a.path.localeCompare(b.path));
}

/** The nodes nobody has put anywhere yet: nothing above them, nothing below. */
export const unplaced = (projects: readonly WorkProjectValue[]): readonly WorkProjectValue[] =>
	inOrder(projects).filter(({ slug }) => {
		const { parents, children } = gates(slug, projects);
		return parents.length + children.length === 0;
	});

/** Where the Brain opens: the focus, else the top of it. */
export function middle(projects: readonly WorkProjectValue[]): WorkProjectValue | undefined {
	const [first] = inOrder(projects);
	if (first?.mode === "focus") return first;
	const tops = projects.filter(({ slug, parent }) => parent === undefined && gates(slug, projects).children.length > 0);
	return tops.find(({ nodeType }) => nodeType === "realm") ?? tops[0] ?? first;
}

/** Realms and areas hold others: they aren't worked on themselves. */
export const isPlace = ({ nodeType }: WorkProjectValue): boolean => nodeType === "realm" || nodeType === "area";

/* ---------------------------------- Links ---------------------------------- */

export type Address = { readonly href: string; readonly label: string };
const HOSTS: readonly (readonly [RegExp, string])[] = [
	[/(^|\.)notion\.(so|site|com)$/u, "Notion"],
	[/^docs\.google\.com$/u, "Google Docs"],
	[/(^|\.)github\.com$/u, "GitHub"],
];

/** The web addresses written on a project's card and in its thoughts, each once. A private project has none. */
export function addresses(project: WorkProjectValue): readonly Address[] {
	if (project.private) return [];
	const found = new Map<string, Address>();
	const texts = [project.needsJon, project.nextStep, project.lastResult, ...(project.thoughts ?? []).map(({ text }) => text)];
	for (const text of texts)
		for (const [, title, inLink, bare] of text.matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"')\]]+)/gu)) {
			const written = inLink ?? bare!.replace(/[.,;:!?]+$/u, "");
			if (!URL.canParse(written)) continue;
			const url = new URL(written);
			if (found.has(url.href)) continue;
			const known = HOSTS.find(([host]) => host.test(url.hostname))?.[1];
			found.set(url.href, { href: url.href, label: title ?? known ?? url.host });
		}
	return [...found.values()];
}

/** The address when a target is one on the web, else `undefined`: only such a one is ever a link. */
export function webAddress(target: string): string | undefined {
	return /^https?:\/\//iu.test(target) && URL.canParse(target) ? new URL(target).href : undefined;
}

/* ----------------------------------- Mia ----------------------------------- */

const SESSION = "pi.sessions.session" as KindName;

/** Mia's standing chat among Root's: "Mia", else "Mia (…)", the newest of several. The same rule as in `ruddir-rail`. */
export function miaOf(children: readonly { readonly workspace: WorkspaceId; readonly kind: KindName; readonly name: string }[]): WorkspaceId | undefined {
	const newest = (named: RegExp) =>
		children
			.filter(({ kind, name }) => kind === SESSION && named.test(name.trim()))
			.map(({ workspace }) => workspace)
			.sort()
			.at(-1);
	return newest(/^mia$/iu) ?? newest(/^mia \(.*\)$/iu);
}

/** What a node is called outside MyBrain, for people and for Mia. */
export const reference = ({ name, slug }: Pick<WorkProjectValue, "name" | "slug">): string => `[MyBrain · ${name} (${slug})]`;

/** What Mia gets: which node it is about, then the words as typed. */
export const toMia = (node: Pick<WorkProjectValue, "name" | "slug">, words: string): string => `${reference(node)} ${words.trim()}`;

/* ---------------------------------- Pulse ---------------------------------- */

export type Pulse = Pick<WorkPulseValue, "activity" | "running" | "agents" | "locked" | "partial">;
export const NO_PULSE: Pulse = { activity: [], running: [], agents: [] };

/** Whether a text names a private project. */
export function namesPrivate(projects: readonly WorkProjectValue[]): (text: string) => boolean {
	const names = projects
		.filter((each) => each.private)
		.flatMap(({ slug, name }) => [slug, slug.replaceAll("-", " "), name].map((each) => each.toLowerCase()));
	return (text) => names.some((each) => text.toLowerCase().includes(each));
}

/** The pulse without a word about a private project: not its activity, and no session that carries its name. */
export function openPulse(pulse: Pulse, projects: readonly WorkProjectValue[], items: readonly WorkItemValue[]): Pulse {
	const slugs = new Set(projects.filter((each) => each.private).map(({ slug }) => slug));
	if (slugs.size === 0) return pulse;
	const says = namesPrivate(projects);
	const itemOf = new Map(items.map((item) => [item.id, item]));
	return {
		...pulse,
		activity: pulse.activity.filter((entry) => {
			const item = entry.itemId === undefined ? undefined : itemOf.get(entry.itemId);
			if (slugs.has(entry.project ?? "") || slugs.has(item?.project ?? "")) return false;
			return entry.project !== undefined || !says(`${entry.summary} ${item?.title ?? ""}`);
		}),
		running: pulse.running.filter((session) => !slugs.has(session.project ?? "") && !says(session.name)),
		agents: pulse.agents.filter((agent) => !slugs.has(agent.project ?? "") && !says(`${agent.name} ${agent.session ?? ""}`)),
	};
}

/** A chat at work with its background agents that work; an agent whose chat doesn't show stands alone. */
export type Crew = { readonly session?: PulseSessionValue; readonly agents: readonly PulseAgentValue[] };

/** Everything that works now, by name, so that a line stays where the eye last found it. */
export function atWork({ running, agents }: Pulse): readonly Crew[] {
	const busy = agents.filter(({ state }) => state === "working").sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
	const chats = new Map(running.map((session) => [session.sessionId, session]));
	const crews: Crew[] = running
		.map((session) => ({ session, agents: busy.filter(({ sessionId }) => sessionId === session.sessionId) }))
		.filter((crew) => crew.session.state === "working" || crew.agents.length > 0)
		.sort((a, b) => a.session.name.localeCompare(b.session.name));
	return [...crews, ...busy.filter(({ sessionId }) => sessionId === undefined || !chats.has(sessionId)).map((agent) => ({ agents: [agent] }))];
}

/** How many work on a project: its chats whose own agent does, and background agents, wherever their chat is. */
export function workers(pulse: Pulse, project: string): number {
	const busy = pulse.agents.filter(({ state }) => state === "working");
	// A chat that only waits for its agents isn't one more.
	const chats = crew(pulse.running, project).working.filter(({ sessionId, doing }) => doing !== undefined || !busy.some((agent) => agent.sessionId === sessionId));
	return chats.length + busy.filter((agent) => agent.project === project).length;
}

/** "Lately" goes back this far. */
const LATELY_MS = 3 * DAY;

export type Lately = { readonly at: string } & (
	| { readonly kind: "session"; readonly session: PulseSessionValue }
	| { readonly kind: "agent"; readonly agent: PulseAgentValue }
	| { readonly kind: "item"; readonly item: WorkItemValue }
);

/** What was busy lately and isn't now, the newest first: chats, background agents that ended, Work items. */
export function lately(pulse: Pulse, items: readonly WorkItemValue[], now: number): readonly Lately[] {
	const working = new Set(atWork(pulse).map(({ session }) => session?.sessionId));
	const told = new Set(pulse.activity.map(({ itemId }) => itemId));
	const all: Lately[] = [
		...pulse.running.flatMap((session): Lately[] => (working.has(session.sessionId) || session.at === undefined ? [] : [{ kind: "session", at: session.at, session }])),
		...pulse.agents.flatMap((agent): Lately[] => (agent.state === "working" || agent.at === undefined ? [] : [{ kind: "agent", at: agent.at, agent }])),
		// Only those the pulse tells of: it leaves out what names a private project.
		...items.flatMap((item): Lately[] => (told.has(item.id) ? [{ kind: "item", at: item.updatedAt, item }] : [])),
	];
	return all.filter(({ at }) => Date.parse(at) > now - LATELY_MS).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/* ---------------------------------- Active --------------------------------- */

/** A node something happens in, and when something last did; "" where that isn't known or is a private one's. */
export type ActiveNode = { readonly star: Star; readonly at: string };

/**
 * The nodes that are worked on or were touched lately: the focus, what moves, where an agent works or something waits
 * for Owner, and what changed in the last days. Those at work first, then the newest. Realms and areas only hold others:
 * they show only while something works in them.
 */
export function activeNodes(stars: readonly Star[], pulse: Pulse, items: readonly WorkItemValue[], now: number): readonly ActiveNode[] {
	const last = new Map<string, number>();
	const touched = (slug: string | undefined, at: string | undefined) => {
		const time = Date.parse(at ?? "");
		if (slug !== undefined && !Number.isNaN(time)) last.set(slug, Math.max(time, last.get(slug) ?? 0));
	};
	for (const { project } of stars) for (const at of [project.updatedAt, ...(project.thoughts ?? []).map((thought) => thought.at)]) touched(project.slug, at);
	for (const item of items) touched(item.project, item.updatedAt);
	for (const each of [...pulse.activity, ...pulse.running, ...pulse.agents]) touched(each.project, each.at);
	return stars
		.map((star) => ({ star, time: star.project.private ? 0 : (last.get(star.project.slug) ?? 0) }))
		.filter(({ star: { project, working, asks }, time }) => working > 0 || (!isPlace(project) && (project.mode !== "parked" || asks > 0 || time > now - LATELY_MS)))
		.sort((a, b) => b.star.working - a.star.working || b.time - a.time)
		.map(({ star, time }) => ({ star, at: time === 0 ? "" : new Date(time).toISOString() }));
}

/** The sessions of one project (`undefined`: those of none), the working first. */
export function crew(running: readonly PulseSessionValue[], project: string | undefined) {
	const own = running.filter((session) => session.project === project);
	return { working: own.filter(({ state }) => state === "working"), idle: own.filter(({ state }) => state === "idle") };
}

/** What a line of activity is about, and what happened to it. */
export type Happened = {
	readonly about: string;
	/** The stage an item moved to, when that is all that happened. */
	readonly stage?: WorkItemValue["stage"];
	readonly created?: true;
	/** The mode a project got, or its card, when that is all that happened. */
	readonly mode?: ProjectModeValue;
	readonly card?: true;
	/** What kind of thought was written down. */
	readonly thought?: ThoughtKindValue;
	readonly item?: string;
};

export function happened(entry: PulseActivityEntryValue, items: readonly WorkItemValue[]): Happened {
	const item = items.find(({ id }) => id === entry.itemId);
	const summary = plain(entry.summary);
	const mode = /^mode→(focus|moving|parked)$/u.exec(entry.action)?.[1] as ProjectModeValue | undefined;
	if (mode !== undefined) return { about: summary, mode };
	if (entry.action === "project:upsert") return { about: summary, card: true };
	const thought = /^thought:(thought|decision|taste|intention)$/u.exec(entry.action)?.[1] as ThoughtKindValue | undefined;
	if (thought !== undefined) return { about: summary, thought };
	if (item === undefined) return { about: summary || entry.action };
	const stage = /^stage→(.+)$/u.exec(entry.action)?.[1] as WorkItemValue["stage"] | undefined;
	if (stage !== undefined) return { about: item.title, stage, item: item.id };
	if (entry.action === "created") return { about: item.title, created: true, item: item.id };
	return { about: summary || item.title, item: item.id };
}

/** What a view shows of a project beside its name. */
export type Star = {
	readonly project: WorkProjectValue;
	readonly working: number;
	/** What waits for Owner there: Pi's requests from its chats, and what its card asks. */
	readonly asks: number;
	readonly items: number;
};

/** Who did something, as a person reads it: nothing for nobody. */
export function who(by: string): string {
	const name = by.trim();
	return /^(system|unassigned|unknown)?$/iu.test(name) ? "" : name.charAt(0).toUpperCase() + name.slice(1);
}
