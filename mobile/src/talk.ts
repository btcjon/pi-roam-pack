// Talking to the agent of the open chat, over the routes the live-voice plugin (`ruddir.voice`) already serves its own calls.
import type { Reply } from "./page.ts";

const ROUTE = "/x/ruddir-voice/delegate";
const EVERY_MS = 2000;
/** Idle this often without a new answer: the turn ended without one. The same as in the plugin. */
const IDLE_MAX = 15;
/** The plugin cuts a longer request without a word, so the app stops listening before that. */
export const WORDS_MAX = 1900;

export type Post = (path: string, body: object) => Promise<Reply>;

const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;

/** The chat open at `path`, the page's address without its query, or undefined. The address also names places: Pi itself says which id is a chat. */
export async function chatAt(path: string, post: Post): Promise<string | undefined> {
	for (const id of (path.match(ID) ?? []).reverse())
		if ((await post(ROUTE, { action: "poll_answer", sessionId: id })).status === 200) return id;
	return undefined;
}

/** Sends `words` to the chat; answers Pi's time of it, or undefined when Pi didn't take it. */
export async function say(session: string, words: string, post: Post): Promise<number | undefined> {
	const { status, value } = await post(ROUTE, { action: "ask_agent", sessionId: session, request: words });
	return status === 200 && typeof value.at === "number" ? value.at : undefined;
}

/** Waits for the answer given after `since`, in words to be read aloud; undefined when there is none, or `signal` ended it. */
export async function answerAfter(session: string, since: number, post: Post, signal: AbortSignal, everyMs = EVERY_MS): Promise<string | undefined> {
	for (let idle = 0; idle < IDLE_MAX; ) {
		await new Promise((done) => setTimeout(done, everyMs));
		if (signal.aborted) return undefined;
		const { status, value } = await post(ROUTE, { action: "poll_answer", sessionId: session });
		if (signal.aborted) return undefined;
		// No connection says nothing about the agent.
		if (status !== 200) continue;
		if (value.state !== "idle") {
			idle = 0;
			continue;
		}
		if (typeof value.at === "number" && value.at > since && typeof value.spokenText === "string" && value.spokenText !== "") return value.spokenText;
		idle += 1;
	}
	return undefined;
}
