// Has the signed-in page call Pi for the app: the page holds the sign-in.
const TIMEOUT_MS = 20_000;
/** `status` 0: the page or Pi didn't answer. */
export type Reply = { status: number; value: Record<string, unknown> };
export type Run = (script: string) => void;
const waiting = new Map<string, (reply: Reply) => void>();

const literal = (value: string) => JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

export const post = (path: string, body: object, run: Run) =>
	ask(`await (async () => {
		const token = sessionStorage.getItem("pi-roam.page-sign-in") ?? localStorage.getItem("pi.sign-in");
		const response = await fetch(${literal(path)}, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: "Bearer " + token },
			body: ${literal(JSON.stringify(body))},
		});
		return { status: response.status, value: await response.json().catch(() => ({})) };
	})()`, run);

/** The page's answer to `expression`, a `Reply`. */
export function ask(expression: string, run: Run): Promise<Reply> {
	const id = `${Date.now()}-${Math.random()}`;
	return new Promise((resolve) => {
		const finish = (reply: Reply) => {
			clearTimeout(timer);
			waiting.delete(id);
			resolve(reply);
		};
		const timer = setTimeout(() => finish({ status: 0, value: {} }), TIMEOUT_MS);
		waiting.set(id, finish);
		run(`(async () => {
	let reply = { status: 0, value: {} };
	try {
		reply = ${expression};
	} catch {}
	window.ReactNativeWebView.postMessage(JSON.stringify({ replied: ${literal(id)}, reply }));
})(); true;`);
	});
}

/** Whether `raw` was the page's reply to `post`. */
export function takeReply(raw: string): boolean {
	try {
		const { replied, reply } = JSON.parse(raw) as { replied?: string; reply?: Reply };
		if (replied === undefined) return false;
		const value = reply?.value;
		if (typeof reply?.status === "number")
			waiting.get(replied)?.({ status: reply.status, value: typeof value === "object" && value !== null ? value : {} });
		return true;
	} catch {
		return false;
	}
}
