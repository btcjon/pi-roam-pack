import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { ASK, alertWords, cardOf, RULE2, SEND, soundsLikeRule2, type Waiting } from "../cards.ts";

const waiting = (input: object, more: Partial<Waiting> = {}): Waiting =>
	({ request: "r", type: ASK, input, description: "d", why: "", secluded: false, ...more }) as Waiting;

it("gives buttons only for a question he can read whole", () => {
	const fits = alertWords(waiting({ question: "Which color?", choices: ["Red", "Blue"] }));
	assert.deepEqual(fits, { level: "ask", text: "Which color?", choices: ["Red", "Blue"] });
	for (const [name, one] of Object.entries({
		long: waiting({ question: "?".repeat(3000) }),
		"long in bytes": waiting({ question: "\u{1F600}".repeat(800) }),
		"long choice": waiting({ question: "Which?", choices: ["a", "b".repeat(61)] }),
		"many choices": waiting({ question: "Which?", choices: [..."abcdefg"] }),
		"private place": waiting({ question: "Which?", choices: ["a", "b"] }, { secluded: true }),
	}))
		assert.deepEqual(alertWords(one), { level: "open", approval: false }, name);
});

it("never puts an approval's words or buttons in an alert, and knows an unknown request for neither", () => {
	for (const type of [RULE2, SEND]) assert.deepEqual(alertWords(waiting({ summary: "Pay" }, { type })), { level: "open", approval: true });
	assert.deepEqual(alertWords(waiting({ question: "Hi?" }, { type: "pi.things.question" })), { level: "open", approval: false });
	assert.equal(cardOf(waiting({}, { type: "pi.things.access" })).kind, "other");
	assert.equal(cardOf(waiting({}, { type: "pi.things.access" })).level, "face");
});

it("hears Rule 2 in the question, the reason and the choices", () => {
	for (const text of [
		"Shall I send it?", "Pay the invoice now?", "Delete the old backups?", "Give Anna access?", "Restart Pi?", "Is $40 fine?",
		"Publish the page?", "Approve this?", "Reply to Tom?", "Cancel the plan?", "Overwrite the file?", "40 dollars, ok?",
	])
		assert.equal(soundsLikeRule2(text), true, text);
	for (const text of ["Which color?", "Tea or coffee?", "Morning or evening for the call?", "Dark or light header?"])
		assert.equal(soundsLikeRule2(text), false, text);
	assert.equal(cardOf(waiting({ question: "Go ahead?", choices: ["Yes, send it", "No"] })).level, "face");
	assert.equal(cardOf(waiting({ question: "Go ahead?" }, { why: "It deletes the folder." })).level, "face");
});

it("shows a send whole: recipient, cost, words, doubts and the call", () => {
	const send = { service: "Gmail", action: "sends an email", to: ["a@x.com", "b@x.com"], text: "Hello", cost: "$3", unsure: "maybe" };
	const card = cardOf(waiting({ sends: [send, { ...send, to: ["c@x.com"] }], tool: "t", call: "gmail.send()", secluded: false }, { type: SEND }));
	const shown = JSON.stringify(card.facts);
	for (const part of ["a@x.com, b@x.com", "c@x.com", "$3", "Hello", "maybe", "gmail.send()"]) assert.ok(shown.includes(part), part);
});

it("names the requests as your plugins do", async () => {
	const live = process.env.RUDDIR_PLUGINS ?? join(homedir(), ".config/pi/plugins");
	const names = async (plugin: string, name: string) =>
		[...(await readFile(join(live, plugin, "contract.ts"), "utf8")).matchAll(/Plugin\.request\("([^"]+)"/g)].map(([, own]) => `${name}.${own}`);
	assert.deepEqual(await names("ruddir-inbox", "ruddir.inbox"), [ASK]);
	assert.deepEqual((await names("ruddir-approvals", "ruddir.approvals")).sort(), [RULE2, SEND].sort());
});
