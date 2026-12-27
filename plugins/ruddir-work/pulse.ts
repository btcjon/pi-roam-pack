// What of Pi's chats and their background agents goes into the pulse, through the lens. Pure, for the server and plain
// node tests: `server.ts` reads the chats, this decides who may see which. What isn't let through leaves no name behind.

import type { LensValue, PulseAgentValue, PulseDoingValue, PulseSessionValue, WorkProjectValue } from "./contract.ts";
import { lensOf, naming } from "./nodes.ts";
import { matchSessionProject } from "./projects.ts";

/** A conversation as `AgentKind` tells of it (`ConversationInfo`, `SubagentRow`), what of it is used here. */
export type SeenConversation = {
	readonly conversation: string;
	readonly name: string;
	readonly model: { readonly model: string } | null;
	readonly run: {
		readonly kind: "busy" | "failed" | "stopped" | "idle";
		readonly work?: { readonly startedAt: number; readonly step: { readonly kind: PulseDoingValue } } | undefined;
	};
	readonly lastActivityAt: number;
};
/** A chat as the server read it. */
export type SeenSession = {
	readonly sessionId: string;
	readonly name: string;
	/** The names of the places it is in, the nearest first. */
	readonly above: readonly string[];
	readonly state: "working" | "idle";
	/** When something last happened in it; 0: not known. */
	readonly at: number;
	/** The main conversation and the subagents not archived; `undefined`: not read. */
	readonly main?: SeenConversation | undefined;
	readonly agents?: readonly SeenConversation[] | undefined;
};

const iso = (at: number) => (at > 0 ? { at: new Date(at).toISOString() } : {});
const busy = ({ run, model }: SeenConversation, now: number) => ({
	...(run.kind !== "busy" || run.work === undefined ? {} : { doing: run.work.step.kind, elapsedMs: Math.max(0, Math.round(now - run.work.startedAt)) }),
	...(model === null ? {} : { model: model.model.slice(0, 120) }),
});

/**
 * The chats and their background agents a lens lets through. A locked project's are in neither lens, only counted for
 * All Mine. In Work Only a chat shows when it belongs to a project that does; an agent when it, or its chat, does, and
 * neither its own words nor its chat's name what is hidden. The agent of a chat that is hidden doesn't say whose it is.
 */
export function pulseOf(seen: readonly SeenSession[], projects: readonly WorkProjectValue[], through: LensValue, now: number) {
	const lens = lensOf(through, projects);
	const locked = naming(projects.filter((each) => each.private));
	const shown = new Set(lens.projects.map(({ slug }) => slug));
	const running: PulseSessionValue[] = [];
	const agents: PulseAgentValue[] = [];
	let shut = 0;
	for (const session of seen) {
		const { name, above } = session;
		const crew = session.agents ?? [];
		if (locked(name, ...above)) {
			if (session.state === "working") shut += 1;
			continue;
		}
		const project = matchSessionProject(name, above[0], projects);
		const open = lens.session(project, name, ...above);
		if (open)
			running.push({
				sessionId: session.sessionId,
				name,
				...(project === undefined ? {} : { project }),
				state: session.state,
				...iso(session.at),
				...(session.main === undefined ? {} : busy(session.main, now)),
			});
		// A chat of a hidden project, or one that names it: nothing in it shows either.
		if (!open && ((project !== undefined && !shown.has(project)) || lens.says(name, ...above))) continue;
		for (const agent of crew) {
			if (locked(agent.name)) {
				if (agent.run.kind === "busy") shut += 1;
				continue;
			}
			const about = matchSessionProject(agent.name, undefined, projects) ?? project;
			if (!lens.session(about, agent.name)) continue;
			agents.push({
				id: open ? `${session.sessionId} ${agent.conversation}` : `agent ${agent.name}`,
				...(open ? { sessionId: session.sessionId, conversation: agent.conversation, session: name } : {}),
				name: agent.name || agent.conversation,
				...(about === undefined ? {} : { project: about }),
				state: agent.run.kind === "busy" ? "working" : agent.run.kind === "idle" ? "finished" : agent.run.kind,
				...iso(agent.lastActivityAt),
				...busy(agent, now),
			});
		}
	}
	return { running, agents, ...(through === "all" && shut > 0 ? { locked: shut } : {}) };
}
