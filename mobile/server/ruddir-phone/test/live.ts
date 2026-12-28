// A Pi to try the app against by hand or from a script, on this machine only: `node … test/live.ts`. Its orders come over
// HTTP on port 48766. It is a test's Pi with a scripted model; your live instance is never touched.
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RequestId, SessionId } from "@earendil-works/pi-roam/v1";
import { MySignIns } from "@earendil-works/pi-roam/v1/sign-in";
import { ask, LIVE, rule2, startPi } from "./stand.ts";

// The live-voice plugin reads its neighbours' contracts, which only the live folder allows: here a copy with them inside.
const voice = join(await mkdtemp(join(tmpdir(), "ruddir-voice-")), "ruddir-voice");
await cp(join(LIVE, "ruddir-voice"), voice, { recursive: true });
let server = await readFile(join(voice, "server.ts"), "utf8");
for (const [, name] of server.matchAll(/"\.\.\/([a-z-]+)\/contract\.ts"/gu)) await cp(join(LIVE, name!), join(voice, name!), { recursive: true });
server = server.replaceAll('"../ruddir-', '"./ruddir-');
await writeFile(join(voice, "server.ts"), server);
const pi = await startPi(voice);
const sessions: SessionId[] = [];
const orders: Record<string, (body: Record<string, unknown>) => Promise<unknown>> = {
	/** A device link, as his own signed-in page makes one. */
	link: () => pi.asOwner(async (ctx) => (await (await ctx.get(MySignIns, {})).linkDevice({ origin: pi.origin }, ctx)).url),
	ask: async ({ question, choices, why }) => {
		sessions.push(await pi.running(ask(question as string, choices as string[], why as string), "I wait.", "Thanks, got it."));
		return sessions.length - 1;
	},
	rule2: async ({ summary }) => {
		sessions.push(await pi.running(rule2(summary as string), "Thanks, got it."));
		return sessions.length - 1;
	},
	/** A chat whose agent gives `answers`, one for each request. Answers its id. */
	chat: async ({ answers }) => pi.running("Hello.", ...(answers as string[])),
	said: ({ session }) => pi.said(sessions[session as number]!, "Thanks, got it."),
	/** Answers in Pi itself, as if on his computer. */
	settle: async ({ request, answer }) => {
		await pi.answer(request as RequestId, answer as never);
	},
	waiting: async () => (await pi.waiting()).map(({ request, description }) => ({ request, description })),
	outcome: async ({ request }) => (await pi.read(request as RequestId)).outcome,
	pushes: () => pi.pushes(),
	errors: async () => pi.t.errors,
};
createServer((request, response) => {
	let body = "";
	request.on("data", (part) => (body += part));
	request.on("end", async () => {
		const order = orders[(request.url ?? "").slice(1)];
		try {
			if (order === undefined) throw new Error("no such order");
			response.end(JSON.stringify((await order(body === "" ? {} : JSON.parse(body))) ?? null));
		} catch (error) {
			response.statusCode = 500;
			response.end(String(error));
		}
	});
}).listen(48766, "127.0.0.1", () => console.log(`LIVE ${pi.t.port}`));
process.on("SIGTERM", () => void pi.stop().finally(() => process.exit(0)));
