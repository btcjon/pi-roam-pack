// Which chats and background agents a lens lets through. Plain node: `node --test test/pulse.test.ts`.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { WorkProjectValue } from "../contract.ts";
import { resolveNodes } from "../nodes.ts";
import { pulseOf, type SeenConversation, type SeenSession } from "../pulse.ts";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const project = (slug: string, name: string, more: Partial<WorkProjectValue> = {}): WorkProjectValue => ({
	slug, name, mode: "moving", lastResult: "", nextStep: "", needsJon: "", private: false, updatedAt: "2026-12-01T00:00:00.000Z", ...more,
});
const PROJECTS = resolveNodes([
	project("edgepilot", "EdgePilot"),
	project("marathon", "Marathon", { zone: "personal" }),
	project("private-client", "PrivateClient", { private: true }),
]);
const agent = (conversation: string, name: string, kind: SeenConversation["run"]["kind"] = "busy"): SeenConversation => ({
	conversation, name, model: { model: "opus" }, lastActivityAt: NOW - 60_000,
	run: kind === "busy" ? { kind, work: { startedAt: NOW - 120_000, step: { kind: "tools" } } } : { kind },
});
const chat = (sessionId: string, name: string, agents: readonly SeenConversation[] = [], above: readonly string[] = []): SeenSession => ({
	sessionId, name, above, state: "working", at: NOW, main: agent("1", "main", "idle"), agents,
});
const SEEN = [
	chat("mia", "Mia", [agent("2", "t1 EdgePilot film"), agent("3", "t2 Buy gifts"), agent("4", "t3 Marathon plan"), agent("5", "t4 EdgePilot like Marathon"), agent("6", "t5 PrivateClient invoice")]),
	chat("ep", "EdgePilot checks", [agent("2", "Look again", "idle")]),
	chat("run", "Marathon shoes", [agent("2", "Compare prices"), agent("3", "EdgePilot colours")]),
	chat("deep", "Fix the header", [agent("2", "Header css"), agent("3", "EdgePilot header")], ["Site", "PrivateClient"]),
	chat("under", "EdgePilot notes", [agent("2", "Sort them")], ["Marathon"]),
];

it("All Mine shows every chat and agent, with what it does and since when; a locked project's are only counted", () => {
	const { running, agents, locked } = pulseOf(SEEN, PROJECTS, "all", NOW);
	assert.deepEqual(running.map(({ sessionId }) => sessionId), ["mia", "ep", "run", "under"]);
	assert.deepEqual(agents[0], {
		id: "mia 2", sessionId: "mia", conversation: "2", session: "Mia", name: "t1 EdgePilot film", project: "edgepilot", state: "working",
		at: new Date(NOW - 60_000).toISOString(), doing: "tools", elapsedMs: 120_000, model: "opus",
	});
	assert.equal(agents.find(({ name }) => name === "Look again")?.state, "finished");
	assert.equal(agents.find(({ name }) => name === "Look again")?.project, "edgepilot");
	assert.equal(locked, 2);
	assert.doesNotMatch(JSON.stringify([running, agents]), /private-client|header/iu);
});

it("Work Only shows a chat or an agent only for work, and never says what is hidden", () => {
	const { running, agents, locked } = pulseOf(SEEN, PROJECTS, "work", NOW);
	assert.deepEqual(running.map(({ sessionId }) => sessionId), ["ep"]);
	assert.deepEqual(agents.map(({ name }) => name), ["t1 EdgePilot film", "Look again"]);
	// Mia's chat isn't known to be work: her agent doesn't say it is hers.
	assert.deepEqual([agents[0]?.sessionId, agents[0]?.session, agents[0]?.conversation], [undefined, undefined, undefined]);
	assert.equal(locked, undefined);
	assert.doesNotMatch(JSON.stringify([running, agents]), /mia|gifts|marathon|shoes|private-client|header|prices/iu);
});
