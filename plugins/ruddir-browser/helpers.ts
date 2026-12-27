// Pure helpers of the panel and the server: coordinates, addresses, tabs, CDP input payloads, the event stream.

import {
	type AnnotateNote,
	type AnnotateRequest,
	type BrowserAction,
	type BrowserTab,
	type FrameMeta,
	type MapNode,
	MAX_ACTIONS,
	MAX_TEXT,
	MAX_URL,
	type MouseButton,
	type ResumeRequest,
} from "./contract.ts";

export type Rect = { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
export type Point = { readonly x: number; readonly y: number };

/**
 * Where a pointer over `rect` is in the page, whose picture is drawn in it as `object-fit: contain` does. On the bars
 * beside the picture: `undefined`, or with `clamp` (a drag that left it) the nearest point.
 */
export function mapPoint(
	client: Point,
	rect: Rect,
	frame: Pick<FrameMeta, "deviceWidth" | "deviceHeight">,
	clamp = false,
): Point | undefined {
	const { deviceWidth, deviceHeight } = frame;
	if (!(rect.width > 0 && rect.height > 0 && deviceWidth > 0 && deviceHeight > 0)) return undefined;
	const scale = Math.min(rect.width / deviceWidth, rect.height / deviceHeight);
	const x = (client.x - rect.left - (rect.width - deviceWidth * scale) / 2) / scale;
	const y = (client.y - rect.top - (rect.height - deviceHeight * scale) / 2) / scale;
	if (!clamp && (x < 0 || y < 0 || x >= deviceWidth || y >= deviceHeight)) return undefined;
	const within = (value: number, size: number) => Math.round(Math.min(Math.max(value, 0), size - 1) * 100) / 100;
	return { x: within(x, deviceWidth), y: within(y, deviceHeight) };
}

/** The `http(s):` address typed as `input` (`https://` when it names no scheme), or `undefined` for anything else. */
export function normalizeUrl(input: string): string | undefined {
	const typed = input.trim();
	if (typed === "" || typed.length > MAX_URL || /\s/u.test(typed)) return undefined;
	const local = /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])(?=[:/?#]|$)/iu.test(typed);
	// `host:8080` is a host and its port, `name:rest` a scheme.
	if (/^(?:javascript|vbscript|data|file|blob|about):/iu.test(typed)) return undefined;
	const schemed = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/iu.test(typed);
	const full = schemed ? typed : `${local ? "http" : "https"}://${typed}`;
	if (!/^https?:\/\//iu.test(full)) return undefined;
	try {
		const url = new URL(full);
		if (url.hostname === "") return undefined;
		return url.href;
	} catch {
		return undefined;
	}
}

/** What Enter in the address bar opens: an address, or a web search for anything else. A scheme that isn't http(s): `undefined`. */
export function addressFor(input: string): string | undefined {
	const typed = input.trim();
	if (typed === "" || typed.length > MAX_TEXT_QUERY) return typed === "" ? undefined : normalizeUrl(typed);
	if (/^(?:javascript|vbscript|data|file|blob|about|chrome|aside):/iu.test(typed)) return undefined;
	const url = normalizeUrl(typed);
	const site = /^https?:\/\//iu.test(typed) || /^(?:localhost|\[[\da-f:]+\]|[^\s/?#]+\.[^\s/?#.]+|[^\s/?#:]+:\d+)(?=[:/?#]|$)/iu.test(typed);
	if (url !== undefined && site) return url;
	return `https://www.google.com/search?q=${encodeURIComponent(typed)}`;
}
const MAX_TEXT_QUERY = 1_000;

const INTERNAL = /^(?:devtools|chrome-devtools|chrome-extension|chrome-untrusted|aside-extension):/iu;

/** The tabs among CDP's targets (`Target.getTargets`' rows, or `/json/list`'s). */
export function filterTabs(targets: unknown): BrowserTab[] {
	if (!Array.isArray(targets)) return [];
	return targets.flatMap((each: Record<string, unknown> | null) => {
		const id = each?.targetId ?? each?.id;
		if (each?.type !== "page" || typeof id !== "string") return [];
		const url = typeof each.url === "string" ? each.url : "";
		if (INTERNAL.test(url)) return [];
		const title = typeof each.title === "string" && each.title !== "" ? each.title : url;
		return [{ id, url, title, ...(each.own === true ? { own: true } : {}) }];
	});
}

/** The tab's site as people say it (no `www.`), or "" for an address without one. */
export function tabHost(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./u, "");
	} catch {
		return "";
	}
}

/** The letter that stands for a tab: its site's, else its title's. */
export function tabInitial(tab: BrowserTab): string {
	return /[\p{L}\p{N}]/u.exec(tabHost(tab.url) || tab.title)?.[0].toUpperCase() ?? "•";
}

/** The tabs whose title or address has every word of `query`, in their order. */
export function searchTabs(tabs: readonly BrowserTab[], query: string): readonly BrowserTab[] {
	const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
	if (words.length === 0) return tabs;
	return tabs.filter((tab) => {
		const text = `${tab.title} ${tab.url}`.toLowerCase();
		return words.every((word) => text.includes(word));
	});
}

export type Modifiers = {
	readonly altKey: boolean;
	readonly ctrlKey: boolean;
	readonly metaKey: boolean;
	readonly shiftKey: boolean;
};

const ALT = 1;
const CTRL = 2;
const META = 4;
const SHIFT = 8;

export function modifierMask(event: Modifiers): number {
	return (
		(event.altKey ? ALT : 0) | (event.ctrlKey ? CTRL : 0) | (event.metaKey ? META : 0) | (event.shiftKey ? SHIFT : 0)
	);
}

/** A DOM `MouseEvent.button` as CDP names it. */
export function buttonName(button: number): MouseButton {
	return (["left", "middle", "right", "back", "forward"] as const)[button] ?? "none";
}

/** A wheel's turn in pixels, whatever unit the browser gave it in. */
export function wheelPixels(delta: number, mode: number, page: number): number {
	return mode === 1 ? delta * 16 : mode === 2 ? delta * page : delta;
}

/** Windows key codes of the keys that aren't letters or digits, by `KeyboardEvent.key`. */
const NAMED_KEYS: Readonly<Record<string, number>> = {
	Backspace: 8, Tab: 9, Enter: 13, Escape: 27, " ": 32, PageUp: 33, PageDown: 34, End: 35, Home: 36,
	ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Insert: 45, Delete: 46,
	F1: 112, F2: 113, F3: 114, F4: 115, F5: 116, F6: 117, F7: 118, F8: 119, F9: 120, F10: 121, F11: 122, F12: 123,
};

/** The same by `KeyboardEvent.code`: a symbol's code is its key's, shifted or not. */
const SYMBOL_CODES: Readonly<Record<string, number>> = {
	Semicolon: 186, Equal: 187, Comma: 188, Minus: 189, Period: 190, Slash: 191, Backquote: 192,
	BracketLeft: 219, Backslash: 220, BracketRight: 221, Quote: 222,
	NumpadMultiply: 106, NumpadAdd: 107, NumpadSubtract: 109, NumpadDecimal: 110, NumpadDivide: 111,
};

/** macOS needs its own codes for these (the Mac's Aside is what gets them). */
const MAC_KEYS: Readonly<Record<string, number>> = { ArrowUp: 126, ArrowDown: 125, Home: 115 };

/** What a Mac's Edit menu does for Cmd and a letter; a key event over CDP reaches no menu, so it names the command. */
const EDIT_COMMANDS: Readonly<Record<string, string>> = { a: "selectAll", c: "copy", x: "cut", z: "undo" };

export function keyCode(key: string, code: string): number | undefined {
	const named = NAMED_KEYS[key];
	if (named !== undefined) return named;
	if (/^[a-z]$/iu.test(key)) return key.toUpperCase().charCodeAt(0);
	const digit = /^(Digit|Numpad)(\d)$/u.exec(code);
	if (digit !== null) return (digit[1] === "Digit" ? 48 : 96) + Number(digit[2]);
	return SYMBOL_CODES[code];
}

/**
 * What a key pressed or let go in the panel sends: nothing (`undefined`) for what stays with the person's own browser
 * (its shortcuts, paste, which arrives as text) and for characters no US key makes, which come as text (`text`).
 */
export function keyAction(
	event: Modifiers & { readonly key: string; readonly code: string; readonly repeat?: boolean },
	type: "keyDown" | "keyUp",
	mac: boolean,
): BrowserAction | undefined {
	const { key, code } = event;
	const printable = [...key].length === 1;
	if (!printable && NAMED_KEYS[key] === undefined) return undefined;
	const repeat = event.repeat === true ? { repeat: true } : {};
	const command = mac ? event.metaKey : event.ctrlKey && !event.altKey;
	if (command) {
		const letter = key.toLowerCase();
		const edits = EDIT_COMMANDS[letter] !== undefined;
		if (!edits && (printable || /^F\d/u.test(key) || key === "Tab")) return undefined;
		return { kind: "key", type, key: edits ? letter : key, code, modifiers: META | (event.shiftKey ? SHIFT : 0), ...repeat };
	}
	if (event.metaKey) return undefined;
	// Alt (a Mac's Option, AltGr) makes characters: their text, not their key.
	if (printable && (event.altKey || !/^[ -~]$/u.test(key))) {
		return type === "keyDown" ? { kind: "text", text: key } : undefined;
	}
	return { kind: "key", type, key, code, modifiers: modifierMask(event), ...repeat };
}

/** `Input.dispatchMouseEvent`'s parameters. */
export function mouseParams(action: Extract<BrowserAction, { kind: "mouse" }>) {
	return {
		type: action.type,
		x: action.x,
		y: action.y,
		button: action.button ?? "none",
		buttons: action.buttons ?? 0,
		modifiers: action.modifiers ?? 0,
		...(action.type === "mousePressed" || action.type === "mouseReleased"
			? { clickCount: action.clickCount ?? 1 }
			: {}),
		...(action.type === "mouseWheel" ? { deltaX: action.deltaX ?? 0, deltaY: action.deltaY ?? 0 } : {}),
	};
}

/** `Input.dispatchKeyEvent`'s parameters. */
export function keyParams(action: Extract<BrowserAction, { kind: "key" }>) {
	const { key, code, type } = action;
	const modifiers = action.modifiers ?? 0;
	const types = (modifiers & (ALT | CTRL | META)) === 0;
	const text = type === "keyUp" || !types ? undefined : key === "Enter" ? "\r" : key.length === 1 ? key : undefined;
	const windows = keyCode(key, code);
	const native = MAC_KEYS[key];
	const command =
		type === "keyDown" && (modifiers & META) !== 0
			? key === "z" && (modifiers & SHIFT) !== 0
				? "redo"
				: EDIT_COMMANDS[key]
			: undefined;
	return {
		// Without text it must be raw: a `keyDown` of a key that types nothing would still make a character.
		type: type === "keyDown" && text === undefined ? "rawKeyDown" : type,
		key,
		code,
		modifiers,
		...(windows === undefined ? {} : { windowsVirtualKeyCode: windows }),
		...(native === undefined ? {} : { nativeVirtualKeyCode: native }),
		...(text === undefined ? {} : { text, unmodifiedText: text }),
		...(action.repeat === true ? { autoRepeat: true } : {}),
		...(command === undefined ? {} : { commands: [command] }),
	};
}

/** Adds `action` to those waiting: moves become the last one, turns of the wheel and typed texts one. */
export function enqueue(queue: BrowserAction[], action: BrowserAction): void {
	const last = queue.at(-1);
	if (last?.kind === "text" && action.kind === "text" && last.text.length + action.text.length <= MAX_TEXT) {
		queue[queue.length - 1] = { kind: "text", text: last.text + action.text };
		return;
	}
	if (last?.kind === "mouse" && action.kind === "mouse" && last.type === action.type) {
		if (action.type === "mouseMoved" && last.buttons === action.buttons) {
			queue[queue.length - 1] = action;
			return;
		}
		if (action.type === "mouseWheel" && last.modifiers === action.modifiers) {
			queue[queue.length - 1] = {
				...action,
				deltaX: (last.deltaX ?? 0) + (action.deltaX ?? 0),
				deltaY: (last.deltaY ?? 0) + (action.deltaY ?? 0),
			};
			return;
		}
	}
	queue.push(action);
}

const MOUSE_TYPES = ["mousePressed", "mouseReleased", "mouseMoved", "mouseWheel"];
const BUTTONS = ["none", "left", "middle", "right", "back", "forward"];
const PLAIN = ["back", "forward", "reload", "newTab", "closeTab", "activateTab"];

export function isTargetId(value: unknown): value is string {
	return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/u.test(value);
}

const number = (value: unknown, max: number) =>
	value === undefined || (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= max);
const word = (value: unknown) => typeof value === "string" && value.length <= 32;

function isAction(value: unknown): value is BrowserAction {
	if (value === null || typeof value !== "object") return false;
	const it = value as Record<string, unknown>;
	if (it.kind === "mouse") {
		return (
			MOUSE_TYPES.includes(it.type as string) &&
			typeof it.x === "number" && number(it.x, 100_000) &&
			typeof it.y === "number" && number(it.y, 100_000) &&
			(it.button === undefined || BUTTONS.includes(it.button as string)) &&
			number(it.buttons, 31) && number(it.modifiers, 15) && number(it.clickCount, 3) &&
			number(it.deltaX, 100_000) && number(it.deltaY, 100_000)
		);
	}
	if (it.kind === "key") {
		return (it.type === "keyDown" || it.type === "keyUp") && word(it.key) && word(it.code) && number(it.modifiers, 15);
	}
	if (it.kind === "text") return typeof it.text === "string" && it.text.length <= MAX_TEXT;
	if (it.kind === "navigate") return typeof it.url === "string" && normalizeUrl(it.url) !== undefined;
	if (it.kind === "newTab" && it.url !== undefined) return typeof it.url === "string" && normalizeUrl(it.url) !== undefined;
	return PLAIN.includes(it.kind as string);
}

/** A posted `ActionRequest`, checked; `undefined` when it isn't one. */
export function parseActions(
	body: unknown,
): { readonly targetId: string | undefined; readonly actions: readonly BrowserAction[] } | undefined {
	if (body === null || typeof body !== "object") return undefined;
	const { targetId, actions } = body as Record<string, unknown>;
	if (!Array.isArray(actions) || actions.length === 0 || actions.length > MAX_ACTIONS || !actions.every(isAction)) {
		return undefined;
	}
	if (targetId === undefined) {
		return actions.every((each) => each.kind === "newTab") ? { targetId: undefined, actions } : undefined;
	}
	return isTargetId(targetId) ? { targetId, actions } : undefined;
}

/** The page's size asked for by the panel, in CSS pixels, kept to what pages are made for. */
export function streamSide(asked: number, fallback: number): number {
	if (!Number.isFinite(asked) || asked <= 0) return fallback;
	return Math.min(2560, Math.max(240, Math.round(asked)));
}

export function sseEvent(event: string, data: unknown): string {
	return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Takes the event stream's text as it comes and calls `on` for each whole event. */
export function sseParser(on: (event: string, data: unknown) => void): (chunk: string) => void {
	let held = "";
	return (chunk) => {
		// Only the new part (and the newline before it) can end an event: a frame comes in many chunks.
		let from = Math.max(0, held.length - 1);
		held += chunk;
		for (;;) {
			const end = held.indexOf("\n\n", from);
			if (end < 0) return;
			const lines = held.slice(0, end).split("\n");
			held = held.slice(end + 2);
			from = 0;
			const event = lines.find((line) => line.startsWith("event: "))?.slice(7);
			const data = lines.find((line) => line.startsWith("data: "))?.slice(6);
			if (event !== undefined && data !== undefined) on(event, JSON.parse(data));
		}
	};
}

// --- Annotate pure helpers (no DOM, no Node) ---

const MAX_HIT_SCAN = 1_200;

/** A viewport rect `[x, y, w, h]`. */
export type TupleRect = readonly [number, number, number, number];

function containsPoint(rect: TupleRect, point: Point): boolean {
	const [x, y, w, h] = rect;
	return point.x >= x && point.y >= y && point.x <= x + w && point.y <= y + h;
}

/**
 * Returns the index of the smallest mapped node containing `point`, scanning at most 1,200 rects.
 * Returns `-1` when nothing contains it.
 */
export function hitTest(nodes: readonly Pick<MapNode, "rect">[], point: Point): number {
	const limit = Math.min(nodes.length, MAX_HIT_SCAN);
	let bestIndex = -1;
	let bestArea = Number.POSITIVE_INFINITY;
	for (let i = 0; i < limit; i++) {
		const rect = nodes[i]?.rect;
		if (rect === undefined || !containsPoint(rect, point)) continue;
		const area = rect[2] * rect[3];
		if (area < bestArea) {
			bestArea = area;
			bestIndex = i;
		}
	}
	return bestIndex;
}

/** All node indices containing `point`, sorted from smallest area to largest (for `−` / `+` stepping). */
export function chainAt(nodes: readonly Pick<MapNode, "rect">[], point: Point): number[] {
	const limit = Math.min(nodes.length, MAX_HIT_SCAN);
	const hits: { index: number; area: number }[] = [];
	for (let i = 0; i < limit; i++) {
		const rect = nodes[i]?.rect;
		if (rect === undefined || !containsPoint(rect, point)) continue;
		hits.push({ index: i, area: rect[2] * rect[3] });
	}
	hits.sort((a, b) => a.area - b.area);
	return hits.map((each) => each.index);
}

/** Nodes mostly covered by `box` (>= 50% of the node's area lies inside `box`). */
export function boxCovers(nodes: readonly MapNode[], box: TupleRect): MapNode[] {
	const [bx, by, bw, bh] = box;
	if (bw <= 0 || bh <= 0) return [];
	const out: MapNode[] = [];
	const limit = Math.min(nodes.length, MAX_HIT_SCAN);
	for (let i = 0; i < limit; i++) {
		const node = nodes[i];
		if (node === undefined) continue;
		const [nx, ny, nw, nh] = node.rect;
		const area = nw * nh;
		if (area <= 0) continue;
		const ix = Math.max(0, Math.min(bx + bw, nx + nw) - Math.max(bx, nx));
		const iy = Math.max(0, Math.min(by + bh, ny + nh) - Math.max(by, ny));
		if (ix * iy >= area * 0.5) out.push(node);
	}
	return out;
}

export function toDocument(rect: TupleRect, scroll: readonly [number, number]): [number, number, number, number] {
	return [
		Math.round(rect[0] + scroll[0]),
		Math.round(rect[1] + scroll[1]),
		Math.round(rect[2]),
		Math.round(rect[3]),
	];
}

export function toViewport(docRect: TupleRect, scroll: readonly [number, number]): [number, number, number, number] {
	return [
		Math.round(docRect[0] - scroll[0]),
		Math.round(docRect[1] - scroll[1]),
		Math.round(docRect[2]),
		Math.round(docRect[3]),
	];
}

/** Expands `rect` by `padding` pixels on every side, clamped to `viewport`. */
export function zoomRect(
	rect: TupleRect,
	padding: number,
	viewport?: readonly [number, number],
): [number, number, number, number] {
	const x1 = Math.max(0, Math.floor(rect[0] - padding));
	const y1 = Math.max(0, Math.floor(rect[1] - padding));
	const rawX2 = Math.ceil(rect[0] + rect[2] + padding);
	const rawY2 = Math.ceil(rect[1] + rect[3] + padding);
	const x2 = viewport === undefined ? rawX2 : Math.min(viewport[0], rawX2);
	const y2 = viewport === undefined ? rawY2 : Math.min(viewport[1], rawY2);
	return [x1, y1, Math.max(1, x2 - x1), Math.max(1, y2 - y1)];
}

/** Validates a posted `AnnotateRequest`. */
export function parseAnnotate(body: unknown): AnnotateRequest | undefined {
	if (body === null || typeof body !== "object") return undefined;
	const { targetId, viewer, scroll } = body as Record<string, unknown>;
	if (!isTargetId(targetId)) return undefined;
	if (typeof viewer !== "number" || !Number.isInteger(viewer) || viewer < 0) return undefined;
	if (scroll === undefined) return { targetId, viewer };
	if (scroll === null || typeof scroll !== "object") return undefined;
	const { x, y } = scroll as Record<string, unknown>;
	if (typeof x !== "number" || !Number.isFinite(x) || Math.abs(x) > 1_000_000) return undefined;
	if (typeof y !== "number" || !Number.isFinite(y) || Math.abs(y) > 1_000_000) return undefined;
	return { targetId, viewer, scroll: { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) } };
}

/** Validates a posted `ResumeRequest`. */
export function parseResume(body: unknown): ResumeRequest | undefined {
	if (body === null || typeof body !== "object") return undefined;
	const { viewer } = body as Record<string, unknown>;
	if (typeof viewer !== "number" || !Number.isInteger(viewer) || viewer < 0) return undefined;
	return { viewer };
}

/** Renumbers notes sequentially 1..N. */
export function renumberNotes(notes: readonly AnnotateNote[]): AnnotateNote[] {
	return notes.map((note, index) => (note.n === index + 1 ? note : { ...note, n: index + 1 }));
}

/** Short label shown on hover and inside the note editor, e.g. `button "Save"`. */
export function nodeDisplayName(node: Pick<MapNode, "tag" | "label" | "text">): string {
	const name = (node.label || node.text).trim().slice(0, 32);
	return name === "" ? node.tag : `${node.tag} "${name}"`;
}

/** Whether an Elanor composer value has no non-whitespace text and no chips. */
export function isComposerEmpty(value: readonly unknown[]): boolean {
	for (const part of value) {
		if (typeof part !== "string") return false;
		if (part.trim() !== "") return false;
	}
	return true;
}

/** Counts chip (non-string) entries in an Elanor composer value. */
export function countComposerChips(value: readonly unknown[]): number {
	let count = 0;
	for (const part of value) {
		if (typeof part !== "string") count++;
	}
	return count;
}

/** Owner's Send-to-Chat decision: auto-send when composer is empty, stage when a draft exists. */
export function decideSendAction(composerValue: readonly unknown[]): "send" | "stage" {
	return isComposerEmpty(composerValue) ? "send" : "stage";
}

// --- Hybrid Direct <iframe> mode helpers ---

export type ViewMode = "direct" | "aside";
export type ViewModeOverride = "auto" | ViewMode;

/** True when `ip` is an IPv4 address inside Tailscale CGNAT space `100.64.0.0/10`. */
function isTailscaleIpv4(host: string): boolean {
	const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(host);
	if (match === null) return false;
	const a = Number(match[1]);
	const b = Number(match[2]);
	const c = Number(match[3]);
	const d = Number(match[4]);
	if (a > 255 || b > 255 || c > 255 || d > 255) return false;
	return a === 100 && b >= 64 && b <= 127;
}

/**
 * Whether `url` is one of Owner's own dev/preview hosts that should render in a native full-bleed `<iframe>`
 * at 60fps with zero Mac Aside round-trip. Guards against infinite self-recursion on the Pi Roam app root (`pi.example.com/`).
 */
export function isDirectIframeUrl(url: string): boolean {
	const normalized = normalizeUrl(url);
	if (normalized === undefined) return false;
	let parsed: URL;
	try {
		parsed = new URL(normalized);
	} catch {
		return false;
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
	const host = parsed.hostname.toLowerCase().replace(/\.$/u, "");
	if (host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]" || host === "::1") {
		return true;
	}
	if (isTailscaleIpv4(host) || host.endsWith(".ts.net")) {
		return true;
	}
	if (host === "ce.example.com" || host.endsWith(".ce.example.com")) {
		return true;
	}
	if (host === "example.org" || host.endsWith(".example.org")) {
		return true;
	}
	if (host === "pi.example.com") {
		// Only Ruddir Sites (`/s/` or `/sites/`). Never frame the Pi Roam app root to avoid self-recursion.
		return /^\/(?:s|sites)(?:\/|$)/iu.test(parsed.pathname);
	}
	return false;
}

/** Effective rendering mode for `url`: explicit user override wins, otherwise auto-selects Direct for eligible previews. */
export function resolveViewMode(url: string, override: ViewModeOverride = "auto"): ViewMode {
	if (override === "direct" || override === "aside") return override;
	return isDirectIframeUrl(url) ? "direct" : "aside";
}
