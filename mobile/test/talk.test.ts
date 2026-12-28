import assert from "node:assert/strict";
import { it } from "node:test";
import { answerAfter, chatAt, type Post, say } from "../src/talk.ts";

const chat = "00000000-0000-0000-0000-000000000001";
const place = "00000000-0000-0000-0000-000000000002";
const working = { state: "working", at: 5, spokenText: "old" };
const idle = (at: number, spokenText: string | null) => ({ state: "idle", at, spokenText });
/** Pi, answering each poll with the next of `polls` (the last one again and again); null is no connection. */
const pi = (...polls: (object | null)[]): Post => {
	let count = 0;
	return async () => {
		const next = polls[Math.min(count++, polls.length - 1)];
		return next ? { status: 200, value: next as Record<string, unknown> } : { status: 0, value: {} };
	};
};
const wait = (post: Post, signal = new AbortController().signal) => answerAfter(chat, 10, post, signal, 0);

it("finds the chat in an address, not the place it is in, and none where there is none", async () => {
	const asked: string[] = [];
	const post: Post = async (_path, body) => {
		const { sessionId } = body as { sessionId: string };
		asked.push(sessionId);
		return { status: sessionId === chat ? 200 : 403, value: {} };
	};
	assert.equal(await chatAt(`/t/${place}/t/${chat}`, post), chat);
	assert.equal(await chatAt(`/t/${chat}/t/${place}`, post), chat);
	assert.equal(await chatAt(`/t/${place}`, post), undefined);
	asked.length = 0;
	assert.equal(await chatAt("/-/~inbox", post), undefined);
	assert.deepEqual(asked, []);
});

it("says when Pi didn't take the words", async () => {
	assert.equal(await say(chat, "hello", async () => ({ status: 200, value: { at: 7 } })), 7);
	assert.equal(await say(chat, "hello", async () => ({ status: 0, value: {} })), undefined);
	assert.equal(await say(chat, "hello", async () => ({ status: 403, value: {} })), undefined);
});

it("reads the answer to these words, never an older one", async () => {
	assert.equal(await wait(pi(idle(5, "old"), working, null, idle(12, "new"))), "new");
	assert.equal(await wait(pi(idle(5, "old"))), undefined);
	assert.equal(await wait(pi(working, idle(12, null))), undefined);
});

it("stops waiting when he closes it", async () => {
	const own = new AbortController();
	const polls = pi(working);
	let count = 0;
	const answer = await wait(async (path, body) => {
		if (++count === 3) own.abort();
		return polls(path, body);
	}, own.signal);
	assert.equal(answer, undefined);
	assert.equal(count, 3);
});
