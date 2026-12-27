// Two connections to Aside, opened when first needed: one shows pictures, one takes input, so neither waits for the other.

import { AsideMcp, OfflineError, TabClosedError } from "./aside-mcp.ts";
import type { BrowserAction } from "./contract.ts";
import { sseEvent } from "./helpers.ts";

export const IDLE_MS = 5 * 60_000;
/** Aside closes the tabs opened here with their connection, and ends one unused for 30 min itself. */
export const IDLE_WITH_TABS_MS = 25 * 60_000;
const PING_MS = 15_000;
/** Between two looks; each waits in Aside for a new picture. */
export const POLL_MS = 30;
/** Tighter inter-frame pause when running against Mac's local daemon over Tailscale SSH. */
export const LOCAL_POLL_MS = 10;
const MAX_TRANSIENT_ERRORS = 5;
const ERROR_MS = 400;
/** Single delayed check for a tab a click opened (avoids burning 2× CallBudget per click). */
export const POPUP_MS: readonly number[] = [700];

export class BrowserHub {
	readonly #connect: () => Promise<AsideMcp>;
	readonly #idleMs: number;
	#link: Promise<AsideMcp> | undefined;
	#uses = 0;
	#idle: NodeJS.Timeout | undefined;

	constructor(connect: () => Promise<AsideMcp> = () => AsideMcp.open(), idleMs = IDLE_MS) {
		this.#connect = connect;
		this.#idleMs = idleMs;
	}

	/** The shared Aside MCP client, held open until `release` is called (once). */
	async use(): Promise<{ readonly aside: AsideMcp; release(): void }> {
		this.#uses++;
		clearTimeout(this.#idle);
		let aside: AsideMcp | undefined;
		let released = false;
		const release = () => {
			if (released) return;
			released = true;
			if (--this.#uses > 0) return;
			this.#idle = setTimeout(() => this.close(), aside?.holdsTabs === true ? IDLE_WITH_TABS_MS : this.#idleMs);
			this.#idle.unref();
		};
		try {
			aside = await this.#open();
			return { aside, release };
		} catch (error) {
			release();
			throw error;
		}
	}

	/** One `aside mcp` subprocess under way for all concurrent callers. */
	#open(): Promise<AsideMcp> {
		if (this.#link !== undefined) return this.#link;
		const opening = this.#connect();
		this.#link = opening;
		const forget = () => {
			if (this.#link === opening) this.#link = undefined;
		};
		opening.then((aside) => {
			if (aside.closed) forget();
			else aside.onClose(forget);
		}, forget);
		return opening;
	}

	close(): void {
		clearTimeout(this.#idle);
		const link = this.#link;
		this.#link = undefined;
		link?.then(
			(aside) => aside.close(),
			() => undefined,
		);
	}
}

export type BrowserHubs = { readonly view: BrowserHub; readonly input: BrowserHub };

/** Input that can open another tab. */
const mayOpen = (action: BrowserAction) =>
	(action.kind === "mouse" && action.type === "mouseReleased") ||
	(action.kind === "key" && action.type === "keyDown" && action.key === "Enter");

let viewers = 0;
type ViewerControl = { pause(): void; resume(): void };
const VIEWER_CONTROLS = Symbol.for("ruddir.browser.viewers");
const viewerSlot = globalThis as { [VIEWER_CONTROLS]?: Map<number, ViewerControl> };
function viewerControls(): Map<number, ViewerControl> {
	if (viewerSlot[VIEWER_CONTROLS] === undefined) viewerSlot[VIEWER_CONTROLS] = new Map();
	return viewerSlot[VIEWER_CONTROLS];
}

export function pauseViewer(viewer: number): boolean {
	const control = viewerControls().get(viewer);
	if (control === undefined) return false;
	control.pause();
	return true;
}

export function resumeViewer(viewer: number): boolean {
	const control = viewerControls().get(viewer);
	if (control === undefined) return false;
	control.resume();
	return true;
}

/** Tab `targetId`'s event stream, laid out at `size`, read a piece at a time (an empty piece: its end). */
export async function openStream(
	hubs: BrowserHubs,
	targetId: string,
	size: { readonly width: number; readonly height: number },
	pollMs?: number,
	popupMs: readonly number[] = POPUP_MS,
): Promise<{ readonly viewer: number; read(): Promise<Uint8Array>; close(): void }> {
	const [view, input] = await Promise.allSettled([hubs.view.use(), hubs.input.use()]);
	if (view.status === "rejected" || input.status === "rejected") {
		for (const each of [view, input]) if (each.status === "fulfilled") each.value.release();
		throw view.status === "rejected" ? view.reason : (input as PromiseRejectedResult).reason;
	}
	const { aside } = view.value;
	const hands = input.value.aside;
	const effectivePollMs = pollMs ?? (aside.transport === "local-ssh" ? LOCAL_POLL_MS : POLL_MS);
	const viewer = ++viewers;
	const unview = aside.view(targetId, size);
	const waiting: string[] = [sseEvent("hello", { viewer })];
	const timers = new Set<NodeJS.Timeout>();
	let frame: string | undefined;
	let ended = false;
	let closed = false;
	let paused = false;
	let wakeRead: (() => void) | undefined;
	let wakePump: (() => void) | undefined;
	let lastNav = "";
	let lastFront: boolean | undefined;
	let errors = 0;

	const control: ViewerControl = {
		pause: () => {
			paused = true;
		},
		resume: () => {
			if (!paused) return;
			paused = false;
			wakePump?.();
			wakePump = undefined;
		},
	};
	viewerControls().set(viewer, control);

	const notifyRead = () => {
		wakeRead?.();
		wakeRead = undefined;
	};
	const say = (event: string, data: unknown) => {
		waiting.push(sseEvent(event, data));
		notifyRead();
	};
	const finish = () => {
		if (ended) return;
		ended = true;
		wakePump?.();
		wakePump = undefined;
		notifyRead();
	};

	const lookForPopups = async () => {
		if (paused || ended) return;
		const [opened] = (await hands.popups(targetId).catch(() => [])).slice(-1);
		if (opened === undefined || ended) return;
		for (const each of timers) clearTimeout(each);
		timers.clear();
		say("popup", { targetId: opened });
	};
	const unsubAction = hands.onAction(targetId, (actions) => {
		if (paused || !actions.some(mayOpen)) return;
		for (const each of timers) clearTimeout(each);
		timers.clear();
		for (const ms of popupMs) {
			const timer = setTimeout(() => {
				timers.delete(timer);
				void lookForPopups();
			}, ms);
			timer.unref();
			timers.add(timer);
		}
	});
	const unsubClose = aside.onClose(finish);

	const pump = async () => {
		while (!ended && !closed && !aside.closed) {
			if (paused) {
				await new Promise<void>((resolve) => {
					wakePump = resolve;
				});
				continue;
			}
			let pause = effectivePollMs;
			try {
				const { frame: shot, nav, front } = await aside.capture(targetId, viewer);
				if (ended || closed) break;
				errors = 0;
				if (front !== lastFront) {
					lastFront = front;
					waiting.push(sseEvent("visibility", { visible: front }));
				}
				if (shot !== undefined) frame = sseEvent("frame", shot);
				const navKey = `${nav.url}\0${nav.title}`;
				if (navKey !== lastNav && nav.url !== "") {
					lastNav = navKey;
					waiting.push(sseEvent("nav", nav));
				}
				if (frame !== undefined || waiting.length > 0) notifyRead();
			} catch (error) {
				if (ended || closed) break;
				if (error instanceof TabClosedError) {
					say("ended", {});
					finish();
					break;
				}
				if (error instanceof OfflineError || aside.closed) {
					// Also after a timeout: the next stream gets a fresh connection. No tab is opened on this one.
					aside.close();
					finish();
					break;
				}
				if (++errors >= MAX_TRANSIENT_ERRORS) {
					finish();
					break;
				}
				pause = ERROR_MS;
			}
			await new Promise((resolve) => setTimeout(resolve, pause));
		}
	};

	void pump();

	const ping = setInterval(() => {
		if (waiting.length === 0 && frame === undefined) waiting.push(": ping\n\n");
		notifyRead();
	}, PING_MS);
	ping.unref();

	return {
		viewer,
		read: async () => {
			while (waiting.length === 0 && frame === undefined && !ended) {
				await new Promise<void>((resolve) => {
					wakeRead = resolve;
				});
			}
			const text = (frame ?? "") + waiting.splice(0).join("");
			frame = undefined;
			return Buffer.from(text);
		},
		close: () => {
			if (closed) return;
			closed = true;
			viewerControls().delete(viewer);
			clearInterval(ping);
			for (const each of timers) clearTimeout(each);
			unsubAction();
			unsubClose();
			unview();
			view.value.release();
			input.value.release();
			finish();
		},
	};
}
