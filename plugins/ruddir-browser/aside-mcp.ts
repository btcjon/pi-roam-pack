// Native Aside MCP client over stdio JSON-RPC: prefers Mac's local daemon over Tailscale SSH (`--host local`, no cloud 1 RPC/s cap, no consent prompts), falling back automatically to the local cloud relay `aside mcp`.

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import type { BrowserAction, BrowserTab, FrameEvent, FrameMeta, NavEvent } from "./contract.ts";
import { EXTRACT_SOURCE, MAX_MAP_NODES } from "./extract.ts";
import { filterTabs } from "./helpers.ts";

export type AsideTransport = "local-ssh" | "cloud";

export const ASIDE_BIN = "/home/dev/.aside/cli/aside";
export const MAC_SSH_HOST = "mac";
export const MAC_ASIDE_BIN = "/Users/YOUR_USER/.local/bin/aside";
export const SSH_INIT_TIMEOUT_MS = 6_000;
export const INIT_TIMEOUT_MS = 15_000;
export const CALL_TIMEOUT_MS = 30_000;
const KILL_GRACE_MS = 2_000;
const MAX_STDERR = 4096;
/** How long an unviewed tab keeps the panel's size, and how old the knowledge of what is in front on the Mac may be. */
/** How long Aside looks for a new picture in one call: longer saves calls, but holds up a change of tab. */
const LOOK_MS = 1_500;
const RESTORE_MS = 1_500;
const FRONT_MS = 4_000;

/** Aside or the owner's Mac can't be reached through Aside Remote Control. */
export class OfflineError extends Error {
	constructor(message = "Aside Remote Control couldn't reach your Mac.") {
		super(message);
		this.name = "OfflineError";
	}
}

/** The tab being viewed was closed or detached on the Mac. */
export class TabClosedError extends Error {
	constructor(message = "That tab is no longer open.") {
		super(message);
		this.name = "TabClosedError";
	}
}

/** Aside closes only the tabs opened here; the person's own stay open. */
export class NotOwnTabError extends Error {
	constructor() {
		super("This tab was opened on your Mac. Close it there.");
		this.name = "NotOwnTabError";
	}
}

type Pending = {
	readonly resolve: (result: unknown) => void;
	readonly reject: (error: Error) => void;
	readonly timer: NodeJS.Timeout;
};

type McpContent =
	| { readonly type: "text"; readonly text: string }
	| { readonly type: "image"; readonly mimeType?: string; readonly data: string };

type ToolCallResult = {
	readonly content?: readonly McpContent[];
	readonly isError?: boolean;
};

const OFFLINE_RE = /offline|not connected|unreachable|no remote host|disconnected|connect failed|econnrefused|enoent/iu;
/** Remote Control refuses calls beyond its limit without running them. */
const BUSY_RE = /too many remote control rpcs/iu;
const BUSY_TRIES = 8;
const BUSY_MS = 1_000;
/** A page that wouldn't load says nothing about Aside's own connection. */
const PAGE_RE = /net::ERR_/u;
const CLOSED_TAB_RE = /no open browser tab|target closed|no target|tab.*not found|not found.*tab|cannot find.*tab|target.*destroyed|page.*closed|session closed/iu;

function classifyError(message: string): Error {
	if (PAGE_RE.test(message)) return new Error(message);
	if (CLOSED_TAB_RE.test(message)) return new TabClosedError(message);
	if (OFFLINE_RE.test(message)) return new OfflineError(message);
	return new Error(message);
}

/** Marks the line that answers: Aside prints its own `[system]` lines before and after it. */
const MARK = "@@ruddir:";

/** Starts a page load immediately without blocking on a slow server: the stream paints progressive frames instead. */
const started = (load: string) =>
	`void ${load}.catch((e) => { if (/closed|destroyed/iu.test(String(e?.message))) console.error(String(e?.message)); });`;

/** A Playwright chord (e.g. `Meta+a`) for a key with modifiers held; Shift alone counts only for keys that type nothing. */
function modifierChord(key: string, modifiers: number): string | undefined {
	const parts: string[] = [];
	if ((modifiers & 2) !== 0) parts.push("Control");
	if ((modifiers & 1) !== 0) parts.push("Alt");
	if ((modifiers & 4) !== 0) parts.push("Meta");
	if (parts.length === 0 && ((modifiers & 8) === 0 || key.length === 1)) return undefined;
	if ((modifiers & 8) !== 0) parts.push("Shift");
	parts.push(key);
	return parts.join("+");
}

/** Builds the JS body for one `BrowserAction` inside the Aside REPL sandbox (assumes `pg` is attached when needed). */
export function actionSnippet(action: BrowserAction): string {
	switch (action.kind) {
		case "newTab":
			// `openTab` opens in the background; waiting for the default "stable" would take seconds.
			return `pg = await openTab("about:blank", { waitUntil: "domcontentloaded" }); _opened = pg.targetId; ${
				action.url === undefined ? "" : started(`pg.goto(${JSON.stringify(action.url)}, { waitUntil: "commit" })`)
			}`;
		case "closeTab":
			return `await closeTab(pg);`;
		case "activateTab":
			// Never foreground Aside or steal focus on the Mac — tab switching stays strictly inside Pi Roam.
			return "";
		case "navigate":
			return started(`pg.goto(${JSON.stringify(action.url)}, { waitUntil: "commit" })`);
		case "back":
			return started(`pg.goBack({ waitUntil: "commit" })`);
		case "forward":
			return started(`pg.goForward({ waitUntil: "commit" })`);
		case "reload":
			return started(`pg.reload({ waitUntil: "commit" })`);
		case "text":
			return `await pg.keyboard.insertText(${JSON.stringify(action.text)});`;
		case "mouse": {
			const x = action.x;
			const y = action.y;
			const btn = action.button === "right" || action.button === "middle" ? action.button : "left";
			const clicks = action.clickCount ?? 1;
			if (action.type === "mouseMoved") return `await pg.mouse.move(${x}, ${y});`;
			if (action.type === "mousePressed") {
				const press = `await pg.mouse.move(${x}, ${y}); await pg.mouse.down({ button: ${JSON.stringify(btn)}, clickCount: ${clicks} });`;
				return ((action.modifiers ?? 0) & 8) === 0
					? press
					: `await pg.keyboard.down("Shift"); try { ${press} } finally { await pg.keyboard.up("Shift"); }`;
			}
			if (action.type === "mouseReleased") {
				return `await pg.mouse.move(${x}, ${y}); await pg.mouse.up({ button: ${JSON.stringify(btn)}, clickCount: ${clicks} });`;
			}
			return `await pg.mouse.move(${x}, ${y}); await pg.mouse.wheel(${action.deltaX ?? 0}, ${action.deltaY ?? 0});`;
		}
		case "key": {
			const mods = action.modifiers ?? 0;
			const chord = modifierChord(action.key, mods);
			if (chord !== undefined) {
				// Command shortcuts (e.g. Meta+a, Meta+Shift+z) fire as a single press on keyDown.
				return action.type === "keyDown" ? `await pg.keyboard.press(${JSON.stringify(chord)});` : "";
			}
			const key = action.key === " " ? "Space" : action.key;
			return action.type === "keyDown"
				? `await pg.keyboard.down(${JSON.stringify(key)});`
				: `await pg.keyboard.up(${JSON.stringify(key)});`;
		}
	}
}

/** `frame` is left out while the picture stays the same; `front`: the tab is in front in its window on the Mac. */
export type CaptureResult = { readonly frame?: FrameEvent; readonly nav: NavEvent; readonly front: boolean };
export type PageSize = { readonly width: number; readonly height: number };
export type SnapshotRawResult = {
	readonly picture: string;
	readonly viewport: readonly [number, number];
	readonly scroll: readonly [number, number];
	readonly url: string;
	readonly title: string;
	readonly takenAt: number;
	readonly mapBase64: string;
	readonly partial: boolean;
};

export type AsideSpawn = () => ChildProcessWithoutNullStreams;

export function spawnAsideMcp(): ChildProcessWithoutNullStreams {
	return spawn(ASIDE_BIN, ["mcp"], { stdio: ["pipe", "pipe", "pipe"] });
}

/** Runs Aside's local daemon directly on the Mac over Tailscale SSH (bypasses cloud relay & 1 RPC/s cap, zero popups). */
export function spawnAsideLocalSsh(host = MAC_SSH_HOST, asideBin = MAC_ASIDE_BIN): ChildProcessWithoutNullStreams {
	return spawn(
		"ssh",
		[
			"-o",
			"BatchMode=yes",
			"-o",
			"ConnectTimeout=5",
			"-o",
			"ServerAliveInterval=15",
			"-o",
			"ServerAliveCountMax=2",
			host,
			`${asideBin} mcp --host local`,
		],
		{ stdio: ["pipe", "pipe", "pipe"] },
	);
}

export type CallBudgetLimits = {
	readonly calls: number;
	readonly easy: number;
	readonly perSecond: number;
};

/** Cloud Remote Control relay: ~60 burst, then ~1 RPC/sec per connection. */
export const CLOUD_BUDGET: CallBudgetLimits = { calls: 55, easy: 25, perSecond: 0.95 };
/** Local daemon over Tailscale SSH: measured 75+ consecutive calls at ~20.7 RPC/s with zero throttling. */
export const LOCAL_BUDGET: CallBudgetLimits = { calls: 240, easy: 120, perSecond: 20 };

/**
 * Token bucket pacing RPC calls to the active transport's ceiling.
 * On the cloud relay it stays under ~60 burst / 1 RPC/sec; on the local SSH daemon it allows rapid bursts (~20 RPC/sec).
 */
export class CallBudget {
	readonly #limits: CallBudgetLimits;
	#left: number;
	#at: number;

	constructor(now = Date.now(), limits: CallBudgetLimits = CLOUD_BUDGET) {
		this.#limits = limits;
		this.#left = limits.calls;
		this.#at = now;
	}

	/** Takes one call; how long to wait before making it. */
	take(now = Date.now()): number {
		const { calls, easy, perSecond } = this.#limits;
		this.#left = Math.min(calls, this.#left + ((now - this.#at) / 1_000) * perSecond);
		this.#at = now;
		const wait =
			this.#left >= easy ? 0 : Math.round(((easy - Math.max(0, this.#left)) / easy) * (1_000 / perSecond));
		this.#left = Math.max(0, this.#left - 1);
		return wait;
	}
}

export type OpenPreferredOptions = {
	readonly primary?: AsideSpawn;
	readonly fallback?: AsideSpawn;
	readonly primaryTimeoutMs?: number;
	readonly fallbackTimeoutMs?: number;
};

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Persistent stdio JSON-RPC client to `aside mcp`, shared by all open browser panes. */
export class AsideMcp {
	readonly #child: ChildProcessWithoutNullStreams;
	readonly #transport: AsideTransport;
	readonly #pending = new Map<number, Pending>();
	readonly #onClose = new Set<() => void>();
	readonly #onAction = new Map<string, Set<(actions: readonly BrowserAction[]) => void>>();
	#nextId = 1;
	#buffer = "";
	#stderr = "";
	#closed = false;
	#chain: Promise<unknown> = Promise.resolve();
	/** Tabs this connection opened: the only ones it closes. Aside closes them itself when the connection ends. */
	readonly #own = new Set<string>();
	readonly #viewers = new Map<string, { readonly key: number; readonly size: PageSize }[]>();
	#nextViewer = 1;
	readonly #budget: CallBudget;

	private constructor(child: ChildProcessWithoutNullStreams, transport: AsideTransport = "cloud") {
		this.#child = child;
		this.#transport = transport;
		this.#budget = new CallBudget(Date.now(), transport === "local-ssh" ? LOCAL_BUDGET : CLOUD_BUDGET);
		child.stdout.setEncoding("utf8");
		child.stderr.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => this.#onData(chunk));
		child.stderr.on("data", (chunk: string) => {
			this.#stderr = (this.#stderr + chunk).slice(-MAX_STDERR);
		});
		child.stdin.on("error", (error) => this.#finish(new OfflineError(`Aside Remote Control pipe closed: ${error.message}`)));
		child.on("error", (error) => this.#finish(new OfflineError(`Aside CLI failed to start: ${error.message}`)));
		child.on("close", (code, signal) => {
			const detail = this.#stderr.trim().split("\n").at(-1);
			const why =
				detail !== undefined && detail !== ""
					? detail
					: `Aside Remote Control exited (${signal ?? code ?? "unknown"}).`;
			this.#finish(new OfflineError(why));
		});
	}

	/**
	 * Opens an `AsideMcp` client.
	 * When `spawnFn` is omitted, prefers the Mac's local daemon over Tailscale SSH (`--host local`)
	 * and falls back automatically to the local cloud relay `aside mcp` if SSH is unavailable.
	 */
	static async open(
		spawnFn?: AsideSpawn,
		initTimeoutMs = INIT_TIMEOUT_MS,
		transport: AsideTransport = "cloud",
	): Promise<AsideMcp> {
		if (spawnFn === undefined) return AsideMcp.openPreferred({ fallbackTimeoutMs: initTimeoutMs });
		let child: ChildProcessWithoutNullStreams;
		try {
			child = spawnFn();
		} catch (error) {
			throw new OfflineError(error instanceof Error ? error.message : String(error));
		}
		const client = new AsideMcp(child, transport);
		try {
			await client.#request(
				"initialize",
				{
					protocolVersion: "2024-11-05",
					capabilities: {},
					clientInfo: { name: "ruddir-browser", version: "0.2.0" },
				},
				initTimeoutMs,
			);
			client.#notify("notifications/initialized");
			return client;
		} catch (error) {
			client.close();
			throw error instanceof OfflineError ? error : new OfflineError(error instanceof Error ? error.message : String(error));
		}
	}

	/** Tries the Mac local daemon over Tailscale SSH first, falling back cleanly to the cloud relay if unavailable. */
	static async openPreferred(options: OpenPreferredOptions = {}): Promise<AsideMcp> {
		const primary = options.primary ?? spawnAsideLocalSsh;
		const fallback = options.fallback ?? spawnAsideMcp;
		const primaryTimeoutMs = options.primaryTimeoutMs ?? SSH_INIT_TIMEOUT_MS;
		const fallbackTimeoutMs = options.fallbackTimeoutMs ?? INIT_TIMEOUT_MS;
		try {
			return await AsideMcp.open(primary, primaryTimeoutMs, "local-ssh");
		} catch {
			return await AsideMcp.open(fallback, fallbackTimeoutMs, "cloud");
		}
	}

	get transport(): AsideTransport {
		return this.#transport;
	}

	get closed(): boolean {
		return this.#closed;
	}

	onClose(listener: () => void): () => void {
		if (this.#closed) {
			listener();
			return () => undefined;
		}
		this.#onClose.add(listener);
		return () => this.#onClose.delete(listener);
	}

	/** Whether tabs opened here would be closed with this connection. */
	get holdsTabs(): boolean {
		return this.#own.size > 0;
	}

	/** Subscribes to the end of each batch of actions on `targetId`. */
	onAction(targetId: string, listener: (actions: readonly BrowserAction[]) => void): () => void {
		let set = this.#onAction.get(targetId);
		if (set === undefined) {
			set = new Set();
			this.#onAction.set(targetId, set);
		}
		set.add(listener);
		return () => {
			set.delete(listener);
			if (set.size === 0) this.#onAction.delete(targetId);
		};
	}

	#onData(chunk: string): void {
		this.#buffer += chunk;
		for (;;) {
			const nl = this.#buffer.indexOf("\n");
			if (nl < 0) return;
			const line = this.#buffer.slice(0, nl).trim();
			this.#buffer = this.#buffer.slice(nl + 1);
			if (line === "") continue;
			let message: { id?: number; result?: unknown; error?: { message?: string } };
			try {
				message = JSON.parse(line);
			} catch {
				continue;
			}
			if (typeof message.id !== "number") continue;
			const pending = this.#pending.get(message.id);
			if (pending === undefined) continue;
			this.#pending.delete(message.id);
			clearTimeout(pending.timer);
			if (message.error !== undefined) {
				pending.reject(classifyError(message.error.message ?? "Aside MCP request failed."));
			} else {
				pending.resolve(message.result);
			}
		}
	}

	#notify(method: string, params?: Record<string, unknown>): void {
		if (this.#closed || this.#child.stdin.destroyed || !this.#child.stdin.writable) return;
		const payload = params === undefined ? { jsonrpc: "2.0", method } : { jsonrpc: "2.0", method, params };
		this.#child.stdin.write(`${JSON.stringify(payload)}\n`);
	}

	#request(method: string, params: Record<string, unknown>, timeoutMs = CALL_TIMEOUT_MS): Promise<unknown> {
		if (this.#closed || this.#child.stdin.destroyed || !this.#child.stdin.writable) {
			return Promise.reject(new OfflineError("Aside Remote Control connection is closed."));
		}
		const id = this.#nextId++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.#pending.delete(id);
				reject(new OfflineError(`Aside Remote Control timed out waiting for ${method}.`));
			}, timeoutMs);
			timer.unref();
			this.#pending.set(id, { resolve, reject, timer });
			this.#child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
		});
	}

	/** Runs `code` inside the warm Aside `repl` tool, serialized so actions and captures never collide. */
	repl(code: string, timeoutMs = CALL_TIMEOUT_MS): Promise<readonly McpContent[]> {
		const once = async (): Promise<readonly McpContent[]> => {
			const raw = (await this.#request(
				"tools/call",
				{ name: "repl", arguments: { code } },
				timeoutMs,
			)) as ToolCallResult | undefined;
			const content = Array.isArray(raw?.content) ? raw.content : [];
			if (raw?.isError === true) {
				const text = content
					.filter((c): c is Extract<McpContent, { type: "text" }> => c.type === "text")
					.map((c) => c.text)
					.join("\n")
					.trim();
				throw classifyError(text || "Aside REPL call failed.");
			}
			return content;
		};
		const run = async (): Promise<readonly McpContent[]> => {
			for (let tries = 1; ; tries++) {
				const wait = this.#budget.take();
				if (wait > 0) await pause(wait);
				try {
					return await once();
				} catch (error) {
					if (tries >= BUSY_TRIES || !(error instanceof Error) || !BUSY_RE.test(error.message)) throw error;
					await pause(BUSY_MS);
				}
			}
		};
		const next = this.#chain.then(run, run);
		this.#chain = next.catch(() => undefined);
		return next;
	}

	/** Runs `body` in the REPL and reads what it passes to `say(...)`. */
	async #ask<T>(body: string): Promise<{ readonly answer: T; readonly content: readonly McpContent[] }> {
		const content = await this.repl(`await (async () => {
			const say = (value) => console.log(${JSON.stringify(MARK)} + JSON.stringify(value));
			${body}
		})();`);
		return { answer: markedJson(content) as T, content };
	}

	async tabs(): Promise<BrowserTab[]> {
		const { answer } = await this.#ask<{ i: string; t: string; u: string }[]>(`
			const own = new Set(${JSON.stringify([...this.#own])});
			const raw = await listBrowserTabs();
			const list = Array.isArray(raw) ? raw.slice() : [];
			const rank = (t) => (own.has(t?.targetId) ? 0 : t?.focusedWindow && t?.active ? 1 : t?.active ? 2 : 3);
			list.sort((a, b) => rank(a) - rank(b));
			const out = [];
			let size = 2;
			for (const t of list) {
				const row = {
					i: String(t?.targetId ?? t?.id ?? ""),
					t: String(t?.title ?? "").slice(0, 100),
					u: String(t?.url ?? "").slice(0, 160),
				};
				const piece = JSON.stringify(row);
				// Aside cuts what is printed at 32 KB.
				if (size + piece.length + 1 > 28000) break;
				out.push(row);
				size += piece.length + 1;
			}
			say(out);`);
		const open = new Set(answer.map((row) => row.i));
		for (const id of this.#own) if (!open.has(id)) this.#own.delete(id);
		return filterTabs(
			answer.map((row) => ({ targetId: row.i, type: "page", title: row.t, url: row.u, own: this.#own.has(row.i) })),
		);
	}

	/** Lays `targetId` out at `size` while it is viewed; of several viewers the last one counts. Call the result to stop. */
	view(targetId: string, size: PageSize): () => void {
		const key = this.#nextViewer++;
		this.#viewers.set(targetId, [...(this.#viewers.get(targetId) ?? []), { key, size }]);
		return () => {
			const left = (this.#viewers.get(targetId) ?? []).filter((each) => each.key !== key);
			if (left.length > 0) {
				this.#viewers.set(targetId, left);
				return;
			}
			this.#viewers.delete(targetId);
			// A resize or a reconnect comes back at once: only a tab nobody views gets its own size back.
			const timer = setTimeout(() => {
				if (this.closed || this.#viewers.has(targetId)) return;
				this.repl(`await (async () => {
					const g = globalThis.__ruddir;
					const id = ${JSON.stringify(targetId)};
					if (!g?.fit[id]) return;
					delete g.fit[id];
					await getTabByTargetId(id)?.emulate(null);
				})();`).catch(() => undefined);
			}, RESTORE_MS);
			timer.unref();
		};
	}

	/**
	 * Waits up to `waitMs` for a picture of `targetId` other than the last one sent to `viewer`. A tab in the background on
	 * the Mac is laid out at the panel's size; one in front there is left as it is.
	 */
	async capture(targetId: string, viewer = 0, waitMs = LOOK_MS): Promise<CaptureResult> {
		const size = this.#viewers.get(targetId)?.at(-1)?.size;
		const { answer, content } = await this.#ask<{
			meta?: FrameMeta & { editing?: boolean };
			nav: NavEvent;
			front: boolean;
		}>(`
			const id = ${JSON.stringify(targetId)};
			const viewer = ${viewer};
			const size = ${JSON.stringify(size ?? null)};
			const g = (globalThis.__ruddir ??= { fit: {}, front: {}, last: {} });
			let pg = getTabByTargetId(id);
			if (!pg) { pg = await attachBrowserTab(id); delete g.fit[id]; }
			if (!g.front[id] || Date.now() - g.front[id].at > ${FRONT_MS}) {
				const row = (await listBrowserTabs()).find((t) => t.targetId === id);
				if (!row) throw new Error("Target closed");
				g.front[id] = { at: Date.now(), on: row.active === true };
			}
			const front = g.front[id].on;
			const want = front || !size ? undefined : size.width + "x" + size.height;
			if (g.fit[id] !== want) {
				if (want) await pg.setViewportSize(size);
				else await pg.emulate(null);
				if (want) g.fit[id] = want; else delete g.fit[id];
				await pg.evaluate(() => document.activeElement !== document.body && document.activeElement?.scrollIntoView({ block: "nearest" })).catch(() => {});
			}
			const until = Date.now() + ${waitMs};
			let changed = false;
			for (;;) {
				const shot = await pg.screenshot({ type: "jpeg", quality: 60 });
				const last = g.last[viewer];
				if (!last || last.length !== shot.length || Buffer.compare(last, shot) !== 0) {
					// Aside writes each displayed picture to the Mac's disk: only the newest stays.
					const kept = pwd + "/.internal/";
					for (const name of await fs.readdir(kept).catch(() => [])) {
						if (name.startsWith("repl-display-")) await fs.rm(kept + name).catch(() => {});
					}
					for (const key of Object.keys(g.last)) if (Number(key) < viewer - 20) delete g.last[key];
					g.last[viewer] = shot;
					display(shot);
					changed = true;
					break;
				}
				if (Date.now() >= until) break;
				await sleep(${this.#transport === "local-ssh" ? 50 : 150});
			}
			const meta = await pg.evaluate(() => {
				let at = document.activeElement;
				while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
				const quiet = ["button", "checkbox", "radio", "submit", "reset", "range", "color", "file", "image"];
				return {
					deviceWidth: window.innerWidth || 1280,
					deviceHeight: window.innerHeight || 960,
					scrollOffsetX: window.scrollX || 0,
					scrollOffsetY: window.scrollY || 0,
					editing: !!at && (at.isContentEditable || at.tagName === "TEXTAREA" || at.tagName === "IFRAME" || (at.tagName === "INPUT" && !quiet.includes(at.type))),
				};
			}).catch(() => undefined);
			const title = await pg.title().catch(() => "");
			say({ meta: changed ? meta : undefined, nav: { url: pg.url(), title }, front });`);
		const nav = { url: answer.nav?.url ?? "", title: answer.nav?.title ?? "" };
		const image = content.find((c): c is Extract<McpContent, { type: "image" }> => c.type === "image");
		if (image === undefined || image.data === "") return { nav, front: answer.front === true };
		return {
			frame: {
				data: image.data,
				deviceWidth: answer.meta?.deviceWidth || size?.width || 1280,
				deviceHeight: answer.meta?.deviceHeight || size?.height || 960,
				scrollOffsetX: answer.meta?.scrollOffsetX || 0,
				scrollOffsetY: answer.meta?.scrollOffsetY || 0,
				editing: answer.meta?.editing === true,
			},
			nav,
			front: answer.front === true,
		};
	}

	/**
	 * Single-RPC snapshot for Annotate: optionally scrolls, runs the leak-free extractor, takes a screenshot
	 * (retrying up to 2 more times on transient masking errors), verifies minimal movement (re-running once if moved >2 px),
	 * displays the picture, and prints one marked gzipped map line (trimmed if > 28,000 chars).
	 */
	async snapshot(
		targetId: string,
		options: { readonly scroll?: { readonly x: number; readonly y: number } } = {},
	): Promise<SnapshotRawResult> {
		const scrollArg = options.scroll === undefined ? null : { x: Math.round(options.scroll.x), y: Math.round(options.scroll.y) };
		const { answer, content } = await this.#ask<{
			viewport: [number, number];
			scroll: [number, number];
			url: string;
			title: string;
			takenAt: number;
			map: string;
			partial: boolean;
		}>(`
			const id = ${JSON.stringify(targetId)};
			const scrollToPos = ${JSON.stringify(scrollArg)};
			let pg = getTabByTargetId(id) ?? (await attachBrowserTab(id));
			if (scrollToPos) {
				await pg.evaluate(({ x, y }) => {
					window.scrollTo({ left: x, top: y, behavior: "instant" });
				}, scrollToPos).catch(() => {});
				await pg.evaluate(() => new Promise((resolve) => {
					let done = false;
					const finish = () => { if (!done) { done = true; resolve(); } };
					setTimeout(finish, 150);
					requestAnimationFrame(() => requestAnimationFrame(finish));
				})).catch(() => {});
			}
			const extractFn = ${EXTRACT_SOURCE};
			const takeShot = async () => {
				let lastErr;
				for (let attempt = 0; attempt < 3; attempt++) {
					try {
						return await pg.screenshot({ type: "jpeg", quality: 75 });
					} catch (err) {
						lastErr = err;
						if (attempt < 2) await sleep(400);
					}
				}
				throw lastErr ?? new Error("Screenshot failed.");
			};
			const readState = () => pg.evaluate(() => ({
				viewport: [window.innerWidth || 1280, window.innerHeight || 960],
				scroll: [Math.round(window.scrollX || 0), Math.round(window.scrollY || 0)],
				url: location.href,
			})).catch(() => ({ viewport: [1280, 960], scroll: [0, 0], url: pg.url() }));

			const readProbe = (selectors) => pg.evaluate((list) => {
				const rects = [];
				for (const parts of list) {
					try {
						let doc = document;
						let el = null;
						for (let i = 0; i < parts.length; i++) {
							el = doc.querySelector(parts[i]);
							if (!el) break;
							if (i < parts.length - 1) doc = el.shadowRoot || el.contentDocument;
							if (!doc) { el = null; break; }
						}
						if (el) {
							const r = el.getBoundingClientRect();
							rects.push([Math.round(r.left), Math.round(r.top)]);
						} else {
							rects.push(null);
						}
					} catch {
						rects.push(null);
					}
				}
				return {
					viewport: [window.innerWidth || 1280, window.innerHeight || 960],
					scroll: [Math.round(window.scrollX || 0), Math.round(window.scrollY || 0)],
					rects,
				};
			}, selectors).catch(() => null);

			let extracted = { nodes: [], partial: false };
			let shot;
			let state;
			for (let round = 0; round < 2; round++) {
				extracted = await pg.evaluate(extractFn, ${MAX_MAP_NODES});
				shot = await takeShot();
				state = await readState();
				if (round === 1) break;
				const sample = extracted.nodes.slice(0, 20);
				const probe = await readProbe(sample.map((n) => n[8]));
				if (!probe) break;
				let moved = Math.abs(probe.scroll[0] - state.scroll[0]) > 2 ||
					Math.abs(probe.scroll[1] - state.scroll[1]) > 2 ||
					Math.abs(probe.viewport[0] - state.viewport[0]) > 2 ||
					Math.abs(probe.viewport[1] - state.viewport[1]) > 2;
				if (!moved) {
					for (let i = 0; i < sample.length; i++) {
						const pr = probe.rects[i];
						if (!pr) continue;
						if (Math.abs(pr[0] - sample[i][0]) > 2 || Math.abs(pr[1] - sample[i][1]) > 2) {
							moved = true;
							break;
						}
					}
				}
				if (!moved) break;
			}
			const kept = pwd + "/.internal/";
			for (const name of await fs.readdir(kept).catch(() => [])) {
				if (name.startsWith("repl-display-")) await fs.rm(kept + name).catch(() => {});
			}
			display(shot);
			const zipB64 = async (payload) => {
				const text = JSON.stringify(payload);
				if (typeof Response === "function" && typeof Blob === "function" && typeof CompressionStream === "function") {
					const bytes = await new Response(
						new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))
					).arrayBuffer();
					let bin = "";
					const arr = new Uint8Array(bytes);
					for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
					return btoa(bin);
				}
				return await pg.evaluate(async (raw) => {
					const bytes = await new Response(
						new Blob([raw]).stream().pipeThrough(new CompressionStream("gzip"))
					).arrayBuffer();
					let bin = "";
					const arr = new Uint8Array(bytes);
					for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
					return btoa(bin);
				}, text);
			};
			let nodes = extracted.nodes ?? [];
			let partial = extracted.partial === true;
			let map = await zipB64({ nodes, partial });
			while (map.length > 28000 && nodes.length > 0) {
				nodes = nodes.slice(0, Math.floor(nodes.length / 2));
				partial = true;
				map = await zipB64({ nodes, partial });
			}
			const title = await pg.title().catch(() => "");
			say({
				viewport: state.viewport,
				scroll: state.scroll,
				url: state.url || pg.url(),
				title,
				takenAt: Date.now(),
				map,
				partial,
			});`);
		const image = content.find((c): c is Extract<McpContent, { type: "image" }> => c.type === "image");
		if (image === undefined || image.data === "") {
			throw new Error("Aside returned no screenshot.");
		}
		return {
			picture: image.data,
			viewport: [answer.viewport?.[0] || 1280, answer.viewport?.[1] || 960],
			scroll: [answer.scroll?.[0] || 0, answer.scroll?.[1] || 0],
			url: answer.url ?? "",
			title: answer.title ?? "",
			takenAt: typeof answer.takenAt === "number" ? answer.takenAt : Date.now(),
			mapBase64: answer.map ?? "",
			partial: answer.partial === true,
		};
	}

	/** Executes a single action on `targetId` (or opens a new tab). */
	async act(targetId: string | undefined, action: BrowserAction): Promise<string | undefined> {
		return this.actBatch(targetId, [action]);
	}

	/** Executes a batch of actions in order in one warm REPL round-trip; the tab it opened. */
	async actBatch(targetId: string | undefined, actions: readonly BrowserAction[]): Promise<string | undefined> {
		const needsPage = actions.some((each) => each.kind !== "newTab");
		if (needsPage && targetId === undefined) throw new Error("No tab named.");
		const closes = actions.some((each) => each.kind === "closeTab");
		// Aside would only let go of a tab of the person's and leave it open.
		if (closes && !this.#own.has(targetId ?? "")) throw new NotOwnTabError();
		const steps = actions.map(actionSnippet).filter((s) => s !== "").join("\n");
		const attach = needsPage
			? `const id = ${JSON.stringify(targetId)};
			pg = getTabByTargetId(id) ?? (await attachBrowserTab(id));
			const heard = (globalThis.__ruddirPopups ??= { on: {}, opened: {} });
			if (heard.on[id] !== pg) {
				heard.on[id] = pg;
				// It says only the address: the tab itself joins \`tabs\` a moment later.
				pg.on("popup", (each) => (heard.opened[id] ??= []).push({ url: String(each?.url ?? ""), at: Date.now(), before: tabs.map((t) => t.targetId) }));
			}`
			: "";
		const { answer } = await this.#ask<{ targetId?: unknown }>(`
			let _opened = null;
			let pg;
			${attach}
			${steps}
			say({ targetId: _opened });`);
		const opened = typeof answer.targetId === "string" && answer.targetId !== "" ? answer.targetId : undefined;
		if (opened !== undefined) this.#own.add(opened);
		if (closes && targetId !== undefined) this.#own.delete(targetId);
		if (targetId !== undefined) for (const each of this.#onAction.get(targetId) ?? []) each(actions);
		return opened;
	}

	/** The tabs that input here on `targetId` opened since the last call (a link to a new tab). They count as opened here. */
	async popups(targetId: string): Promise<string[]> {
		const { answer } = await this.#ask<string[]>(`
			const heard = globalThis.__ruddirPopups?.opened ?? {};
			const id = ${JSON.stringify(targetId)};
			const found = [];
			heard[id] = (heard[id] ?? []).filter((each) => {
				const fresh = tabs.filter((t) => !each.before.includes(t.targetId) && !found.includes(t.targetId));
				// A redirect may have changed its address; then only a single new tab is surely it.
				const it = fresh.find((t) => t.url() === each.url) ?? (fresh.length === 1 ? fresh[0] : undefined);
				if (it) found.push(it.targetId);
				return !it && Date.now() - each.at < 10_000;
			});
			say(found);`);
		for (const id of answer) this.#own.add(id);
		return answer;
	}

	#finish(error: Error): void {
		if (this.#closed) return;
		this.#closed = true;
		for (const pending of this.#pending.values()) {
			clearTimeout(pending.timer);
			pending.reject(error);
		}
		this.#pending.clear();
		for (const listener of this.#onClose) listener();
		this.#onClose.clear();
	}

	close(): void {
		if (this.#closed) return;
		this.#finish(new OfflineError("Aside Remote Control connection closed."));
		if (!this.#child.stdin.destroyed) {
			try {
				this.#child.stdin.end();
			} catch {
				// Ignore already-closed stdin.
			}
		}
		if (this.#child.exitCode === null && this.#child.signalCode === null) {
			this.#child.kill("SIGTERM");
			const killTimer = setTimeout(() => {
				if (this.#child.exitCode === null && this.#child.signalCode === null) {
					this.#child.kill("SIGKILL");
				}
			}, KILL_GRACE_MS);
			killTimer.unref();
		}
	}
}

/** What the REPL code answered, wherever Aside's own lines went. */
function markedJson(content: readonly McpContent[]): unknown {
	for (const item of content) {
		if (item.type !== "text") continue;
		const line = item.text.split("\n").findLast((each) => each.startsWith(MARK));
		if (line !== undefined) return JSON.parse(line.slice(MARK.length));
	}
	throw new Error("Aside gave no answer.");
}
