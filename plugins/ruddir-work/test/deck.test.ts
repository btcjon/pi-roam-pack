import assert from "node:assert/strict";
import { it } from "node:test";
import type { RequestView, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { PulseSessionValue, WorkProjectValue } from "../contract.ts";
import { askedOf, cue, dragOf, nodeFor, onTop, stepped, swiped } from "../deck.ts";

const ids = ["a", "b", "c"];

it("goes round the cards both ways", () => {
	assert.equal(stepped(ids, "a", 1), "b");
	assert.equal(stepped(ids, "c", 1), "a");
	assert.equal(stepped(ids, "a", -1), "c");
	assert.equal(stepped([], undefined, 1), undefined);
});

it("keeps the card on top through new ones, and goes on to the next when it is answered", () => {
	assert.equal(onTop(ids, ["new", ...ids], "a"), "a");
	assert.equal(onTop(ids, ["a", "c"], "b"), "c");
	assert.equal(onTop(ids, ["new", "a", "b"], "c"), "b");
	assert.equal(onTop(["a"], [], "a"), undefined);
	assert.equal(onTop([], ids, undefined), "a");
});

const key = (name: string, more: object = {}) =>
	({ key: name, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: false, isComposing: false, target: null, ...more }) as Parameters<typeof cue>[0];

it("hears arrows and digits, but never in a field or with another key held", () => {
	assert.equal(cue(key("ArrowRight")), "next");
	assert.equal(cue(key("ArrowLeft")), "prev");
	assert.equal(cue(key("3")), 3);
	assert.equal(cue(key("0")), undefined);
	assert.equal(cue(key("Enter")), undefined);
	for (const field of [{ closest: () => ({}) }]) for (const name of ["ArrowLeft", "ArrowRight", "1"]) assert.equal(cue(key(name, { target: field })), undefined);
	for (const held of ["altKey", "ctrlKey", "metaKey", "shiftKey", "defaultPrevented", "isComposing"]) assert.equal(cue(key("ArrowLeft", { [held]: true })), undefined);
});

it("tells a swipe from a scroll, and a short drag from a flick", () => {
	assert.equal(dragOf(5, 3), undefined);
	assert.equal(dragOf(-20, 6), "swipe");
	assert.equal(dragOf(12, 30), "scroll");
	assert.equal(swiped(-120, 378, 400), 1);
	assert.equal(swiped(120, 378, 400), -1);
	assert.equal(swiped(-40, 378, 600), undefined);
	assert.equal(swiped(-40, 378, 60), 1);
});

const node = (slug: string, name: string, more: Partial<WorkProjectValue> = {}): WorkProjectValue =>
	({ slug, name, mode: "moving", lastResult: "", nextStep: "", needsJon: "", private: false, updatedAt: "", ...more });
const NODES = [node("edgepilot", "EdgePilot"), node("nc-land", "Land"), node("work", "Career plans", { nodeType: "realm" }), node("private-client", "PrivateClient", { private: true })];

it("finds the node a request names, else its chat's, and never a locked or an everyday one", () => {
	assert.equal(nodeFor("Send the EdgePilot film?", "nc-land", NODES), "edgepilot");
	assert.equal(nodeFor("About nc-land, then EdgePilot", undefined, NODES), "nc-land");
	assert.equal(nodeFor("Where does the plane Land?", undefined, NODES), undefined);
	assert.equal(nodeFor("Career plans", undefined, NODES), undefined);
	assert.equal(nodeFor("PrivateClient invoice", "private-client", NODES), undefined);
	assert.equal(nodeFor("Which door?", "nc-land", NODES), "nc-land");
	assert.equal(nodeFor("EdgePilots", undefined, NODES), undefined);
});

const pi = "pi" as WorkspaceId;
const chat = (sessionId: string, project?: string) => ({ sessionId, name: sessionId, state: "idle", ...(project === undefined ? {} : { project }) }) as PulseSessionValue;
const request = (id: string, workspace: string, description: string, why = "") => ({ request: id, workspace, description, why, asker: "Builder's agent" }) as unknown as RequestView;
const WAITING = {
	count: 4,
	rows: [request("r1", "s1", "Send the EdgePilot film?"), request("r2", "s2", "Blood test results"), request("r3", "pi", "Pay", "For PrivateClient"), request("r4", "s3", "New chat")],
};

it("gives Work Only no word of any request, and no card of a chat it doesn't show", () => {
	const { rows, count } = askedOf(WAITING, [chat("s1", "edgepilot")], NODES.filter((each) => !each.private), "work", pi);
	assert.deepEqual(rows, [{ id: "r1", request: undefined, node: "edgepilot" }]);
	assert.equal(count, 1);
	assert.doesNotMatch(JSON.stringify(rows), /film|Blood|PrivateClient|New chat/u);
});

it("shuts in All Mine what names a locked project or comes from an unknown chat", () => {
	const { rows, count } = askedOf(WAITING, [chat("s1", "edgepilot"), chat("s2")], NODES, "all", pi);
	assert.deepEqual(rows.map((row) => [row.id, row.request !== undefined, row.node]), [["r1", true, "edgepilot"], ["r2", true, undefined], ["r3", false, undefined], ["r4", false, undefined]]);
	assert.equal(count, 4);
});
