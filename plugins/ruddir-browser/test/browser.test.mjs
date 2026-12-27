import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { actionSnippet, AsideMcp, CallBudget, NotOwnTabError, OfflineError, TabClosedError } from "../aside-mcp.ts";
import {
	addressFor, enqueue, filterTabs, isDirectIframeUrl, keyAction, keyParams, mapPoint, mouseParams, normalizeUrl, parseActions, resolveViewMode, searchTabs, sseEvent, sseParser, streamSide, tabHost, tabInitial,
} from "../helpers.ts";
import { BrowserHub, openStream, pauseViewer, POPUP_MS } from "../hub.ts";

const none = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
const until = async (check) => {
	for (let i = 0; i < 200; i++) {
		if (check()) return;
		await new Promise((r) => setTimeout(r, 10));
	}
	assert.fail("timed out");
};

/** Spawns a tiny Node child process speaking MCP stdio JSON-RPC for `repl` calls. */
function spawnFakeAside(script) {
	return spawn(process.execPath, ["-e", script], { stdio: ["pipe", "pipe", "pipe"] });
}

/** Runs the plugin's own REPL code against a stand-in for Aside's globals, answering as Aside does (its lines around ours). */
const FAKE_MCP_SERVER = `
const calls = [];
const files = new Set(["repl-display-old.jpeg", "keep.txt"]);
const state = { tabs: new Map(), attached: new Map(), n: 0, picture: "p1", image: undefined, own: new Set() };
const add = (targetId, url, title, active = false) => state.tabs.set(targetId, { targetId, url, title, active, focusedWindow: false });
add("A", "https://mail.example.com", "Mail"); add("B", "devtools://devtools/x", "DevTools"); add("FRONT", "https://front.example.com", "Front", true);
let resolveRow = (id) => { const row = state.tabs.get(id); if (!row) throw new Error("No open browser tab found for targetId " + id); return row; };
function pageOf(id) {
  let page = state.attached.get(id);
  if (page) return page;
  const heard = {};
  const log = (name) => async (...args) => { calls.push([id, name, ...args]); };
  page = {
    targetId: id,
    on: (event, fn) => { heard[event] = fn; },
    url: () => resolveRow(id).url, title: async () => resolveRow(id).title,
    goto: async (url) => { calls.push([id, "goto", url]); resolveRow(id).url = url; if (url.includes("slow")) await new Promise(() => {}); if (url.includes("bad")) throw new Error("net::ERR_INTERNET_DISCONNECTED"); },
    goBack: log("back"), goForward: log("forward"),
    reload: async () => { state.picture += "r"; },
    setViewportSize: log("fit"), emulate: log("emulate"),
    evaluate: async () => ({ deviceWidth: 390, deviceHeight: 700, scrollOffsetX: 0, scrollOffsetY: 12, editing: true }),
    screenshot: async () => { resolveRow(id); return Buffer.from(state.picture); },
    mouse: { move: log("move"), down: log("down"), wheel: log("wheel"), up: async () => { add("POP", "https://popup.example.com", "Popup"); heard.popup?.({ url: "https://popup.example.com", windowName: "" }); setTimeout(() => pageOf("POP"), 5); } },
    keyboard: { down: log("keydown"), up: log("keyup"), press: log("press"), insertText: log("insert") },
  };
  state.attached.set(id, page);
  return page;
}
Object.defineProperty(globalThis, "tabs", { get: () => [...state.attached.values()] });
Object.assign(globalThis, {
  pwd: "/s", fs: { readdir: async () => [...files], rm: async (p) => { files.delete(p.split("/").at(-1)); } },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms === 2500 ? 20 : Math.min(ms, 5))),
  display: (buffer) => { state.image = buffer; files.add("repl-display-" + ++state.n + ".jpeg"); },
  getTabByTargetId: (id) => state.attached.get(id),
  attachBrowserTab: async (id) => { resolveRow(id); return pageOf(id); },
  listBrowserTabs: async () => [...state.tabs.values()],
  openTab: async (url, options) => { calls.push(["openTab", url, options]); add("NEW1", url, ""); state.own.add("NEW1"); return pageOf("NEW1"); },
  closeTab: async (page) => { calls.push(["closeTab", page.targetId]); state.tabs.delete(page.targetId); state.attached.delete(page.targetId); },
  __calls: calls, __files: files, __state: state,
});
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
  if (msg.method === "initialize") return reply({});
  if (msg.method !== "tools/call") return;
  if (msg.params.arguments.code.includes("BUSY_ONCE") && !state.busy) { state.busy = true; return reply({ isError: true, content: [{ type: "text", text: "Too many Remote Control RPCs" }] }); }
  const printed = ["[system] page navigated to: [x](https://x)"];
  state.image = undefined;
  if (msg.params.arguments.code.includes("FORCE_OFFLINE")) return reply({ isError: true, content: [{ type: "text", text: "Remote host is offline" }] });
  const run = new Function("console", "return (async () => { " + msg.params.arguments.code + " })()");
  run({ log: (x) => printed.push(String(x)) }).then(() => reply({ content: [
    { type: "text", text: "Displayed image saved to: /x" },
    ...(state.image ? [{ type: "image", mimeType: "image/jpeg", data: state.image.toString() }] : []),
    { type: "text", text: [...printed, "[system] popup opened: x"].join("\\n") },
  ] }), (e) => reply({ isError: true, content: [{ type: "text", text: "Error: " + e.message }] }));
});
`;
const openFake = () => AsideMcp.open(() => spawnFakeAside(FAKE_MCP_SERVER));
/** What the stand-in keeps, read through the REPL as the plugin reads it. */
const peek = async (aside, expression) => {
	const content = await aside.repl(`console.log("PEEK" + JSON.stringify(${expression}))`);
	const line = content.flatMap((c) => (c.type === "text" ? c.text.split("\n") : [])).find((l) => l.startsWith("PEEK"));
	return JSON.parse(line.slice(4));
};

describe("coordinates", () => {
	const frame = { deviceWidth: 1000, deviceHeight: 500 };
	it("scales and takes the bars of object-fit: contain into account", () => {
		const rect = { left: 10, top: 20, width: 500, height: 500 };
		assert.deepEqual(mapPoint({ x: 10, y: 145 }, rect, frame), { x: 0, y: 0 });
		assert.deepEqual(mapPoint({ x: 260, y: 270 }, rect, frame), { x: 500, y: 250 });
		assert.equal(mapPoint({ x: 260, y: 100 }, rect, frame), undefined);
		assert.deepEqual(mapPoint({ x: 260, y: 100 }, rect, frame, true), { x: 500, y: 0 });
		assert.deepEqual(mapPoint({ x: 9999, y: 270 }, rect, frame, true), { x: 999, y: 250 });
	});
	it("answers nothing before there is a size", () => {
		assert.equal(mapPoint({ x: 1, y: 1 }, { left: 0, top: 0, width: 0, height: 0 }, frame), undefined);
	});
	it("asks for the pane's own size, within limits", () => {
		assert.deepEqual([streamSide(NaN, 1280), streamSide(500, 1), streamSide(9e9, 1), streamSide(1, 1)], [1280, 500, 2560, 240]);
	});
});

describe("addresses", () => {
	it("adds a scheme and takes only http(s)", () => {
		assert.equal(normalizeUrl(" example.com/a?b "), "https://example.com/a?b");
		assert.equal(normalizeUrl("example.com:8080/x"), "https://example.com:8080/x");
		assert.equal(normalizeUrl("localhost:3000"), "http://localhost:3000/");
		assert.equal(normalizeUrl("http://a.b"), "http://a.b/");
		for (const bad of ["", "two words", "javascript:alert(1)", "JavaScript:1", "file:///etc/passwd", "data:text/html,x", "chrome://settings", "https:", "about:blank"]) {
			assert.equal(normalizeUrl(bad), undefined, bad);
		}
	});
});

describe("the address bar", () => {
	it("opens addresses and searches for the rest", () => {
		assert.equal(addressFor(" example.com "), "https://example.com/");
		assert.equal(addressFor("localhost:3000/x"), "http://localhost:3000/x");
		assert.equal(addressFor("rig:8080"), "https://rig:8080/");
		assert.equal(addressFor("http://a.b"), "http://a.b/");
		assert.equal(addressFor("cats"), "https://www.google.com/search?q=cats");
		assert.equal(addressFor("what is 1.5?"), "https://www.google.com/search?q=what%20is%201.5%3F");
		assert.equal(addressFor("site:example.com cats"), "https://www.google.com/search?q=site%3Aexample.com%20cats");
		for (const bad of ["", "  ", "javascript:alert(1)", "file:///etc/passwd", "about:blank"]) assert.equal(addressFor(bad), undefined, bad);
	});
});

describe("tabs", () => {
	it("keeps pages, not devtools, extensions or workers", () => {
		assert.deepEqual(
			filterTabs([
				{ targetId: "A", type: "page", title: "Mail", url: "https://mail" },
				{ id: "B", type: "page", title: "", url: "https://b" },
				{ targetId: "C", type: "service_worker", url: "https://c" },
				{ targetId: "D", type: "page", url: "chrome-extension://x/y" },
				{ targetId: "E", type: "page", url: "devtools://devtools/x" },
				null,
			]),
			[
				{ id: "A", title: "Mail", url: "https://mail" },
				{ id: "B", title: "https://b", url: "https://b" },
			],
		);
		assert.deepEqual(filterTabs(undefined), []);
	});
	it("searches titles and addresses by every word, in order", () => {
		const tabs = [
			{ id: "A", title: "Inbox", url: "https://mail.example.com/" },
			{ id: "B", title: "Pull request", url: "https://www.github.com/x" },
			{ id: "C", title: "Mail rules", url: "https://docs.example.com/" },
		];
		const ids = (query) => searchTabs(tabs, query).map((each) => each.id);
		assert.deepEqual(ids("  "), ["A", "B", "C"]);
		assert.deepEqual(ids("MAIL"), ["A", "C"]);
		assert.deepEqual(ids("mail rules"), ["C"]);
		assert.deepEqual(ids("nothing"), []);
	});
	it("stands a letter for each tab", () => {
		assert.equal(tabHost("https://www.github.com/x"), "github.com");
		assert.equal(tabHost("nonsense"), "");
		assert.equal(tabInitial({ id: "A", title: "Pulls", url: "https://www.github.com/x" }), "G");
		assert.equal(tabInitial({ id: "A", title: "élan", url: "about:blank" }), "É");
		assert.equal(tabInitial({ id: "A", title: "", url: "" }), "•");
	});
});

describe("input", () => {
	it("types a character with its key", () => {
		const down = keyAction({ ...none, key: "A", code: "KeyA", shiftKey: true }, "keyDown", true);
		const params = keyParams(down);
		assert.equal(params.type, "keyDown");
		assert.equal(params.text, "A");
		assert.equal(params.windowsVirtualKeyCode, 65);
		assert.equal(params.modifiers, 8);
		assert.equal(keyParams({ ...down, type: "keyUp" }).text, undefined);
	});
	it("sends Enter as a return and arrows raw, with the Mac's code", () => {
		assert.equal(keyParams({ kind: "key", type: "keyDown", key: "Enter", code: "Enter" }).text, "\r");
		const up = keyParams({ kind: "key", type: "keyDown", key: "ArrowUp", code: "ArrowUp" });
		assert.equal(up.type, "rawKeyDown");
		assert.equal(up.nativeVirtualKeyCode, 126);
	});
	it("maps edit shortcuts to the Mac's commands from either system", () => {
		for (const [mac, held] of [[true, { metaKey: true }], [false, { ctrlKey: true }]]) {
			const params = keyParams(keyAction({ ...none, ...held, key: "a", code: "KeyA" }, "keyDown", mac));
			assert.deepEqual(params.commands, ["selectAll"]);
			assert.equal(params.modifiers, 4);
			assert.equal(params.text, undefined);
		}
		const redo = keyAction({ ...none, metaKey: true, shiftKey: true, key: "Z", code: "KeyZ" }, "keyDown", true);
		assert.deepEqual(keyParams(redo).commands, ["redo"]);
	});
	it("leaves the person's own shortcuts and paste alone", () => {
		for (const key of ["r", "w", "t", "v", "k"]) {
			assert.equal(keyAction({ ...none, metaKey: true, key, code: "" }, "keyDown", true), undefined, key);
		}
		assert.equal(keyAction({ ...none, key: "Shift", code: "ShiftLeft" }, "keyDown", true), undefined);
	});
	it("sends other characters as text, once", () => {
		assert.deepEqual(keyAction({ ...none, key: "é", code: "KeyE" }, "keyDown", true), { kind: "text", text: "é" });
		assert.equal(keyAction({ ...none, key: "é", code: "KeyE" }, "keyUp", true), undefined);
	});
	it("builds mouse and wheel events", () => {
		assert.deepEqual(mouseParams({ kind: "mouse", type: "mousePressed", x: 1, y: 2, button: "left", buttons: 1, clickCount: 2 }), {
			type: "mousePressed", x: 1, y: 2, button: "left", buttons: 1, modifiers: 0, clickCount: 2,
		});
		const wheel = mouseParams({ kind: "mouse", type: "mouseWheel", x: 1, y: 2, deltaY: 30 });
		assert.equal(wheel.deltaX, 0);
		assert.equal(wheel.deltaY, 30);
		assert.equal("clickCount" in wheel, false);
	});
	it("maps actions to Aside REPL Playwright snippets", () => {
		assert.match(actionSnippet({ kind: "navigate", url: "https://example.com" }), /pg\.goto\("https:\/\/example\.com"/);
		assert.match(actionSnippet({ kind: "mouse", type: "mousePressed", x: 10, y: 20, button: "left", clickCount: 2 }), /pg\.mouse\.down/);
		assert.match(actionSnippet({ kind: "mouse", type: "mouseWheel", x: 5, y: 6, deltaX: 0, deltaY: 120 }), /pg\.mouse\.wheel\(0, 120\)/);
		assert.match(actionSnippet({ kind: "key", type: "keyDown", key: "a", code: "KeyA", modifiers: 4 }), /pg\.keyboard\.press\("Meta\+a"\)/);
		assert.equal(actionSnippet({ kind: "key", type: "keyUp", key: "a", code: "KeyA", modifiers: 4 }), "");
		const key = (key, modifiers) => actionSnippet({ kind: "key", type: "keyDown", key, code: key, modifiers });
		assert.match(key("Tab", 8), /press\("Shift\+Tab"\)/);
		assert.match(key("ArrowLeft", 8), /press\("Shift\+ArrowLeft"\)/);
		assert.match(key("A", 8), /keyboard\.down\("A"\)/);
		assert.match(actionSnippet({ kind: "text", text: "hello" }), /pg\.keyboard\.insertText\("hello"\)/);
	});
	it("joins waiting moves, wheel turns and text but keeps the order", () => {
		const queue = [];
		const move = (x) => ({ kind: "mouse", type: "mouseMoved", x, y: 0, buttons: 0 });
		const press = { kind: "mouse", type: "mousePressed", x: 2, y: 0 };
		const wheel = { kind: "mouse", type: "mouseWheel", x: 0, y: 0, deltaY: 5 };
		for (const each of [move(1), move(2), press, move(3), wheel, wheel, { kind: "text", text: "a" }, { kind: "text", text: "b" }]) enqueue(queue, each);
		assert.deepEqual(queue.map((e) => e.type ?? e.text), ["mouseMoved", "mousePressed", "mouseMoved", "mouseWheel", "ab"]);
		assert.equal(queue[0].x, 2);
		assert.equal(queue[3].deltaY, 10);
	});
	it("checks what is posted", () => {
		const ok = (body) => parseActions(body) !== undefined;
		assert.ok(ok({ targetId: "A1", actions: [{ kind: "reload" }] }));
		assert.ok(ok({ actions: [{ kind: "newTab" }] }));
		assert.ok(ok({ actions: [{ kind: "newTab", url: "https://a.b" }] }));
		assert.ok(!ok({ actions: [{ kind: "newTab", url: "javascript:1" }] }));
		assert.ok(!ok({ actions: [{ kind: "reload" }] }));
		assert.ok(!ok({ targetId: "../x", actions: [{ kind: "reload" }] }));
		assert.ok(!ok({ targetId: "A", actions: [] }));
		assert.ok(!ok({ targetId: "A", actions: [{ kind: "navigate", url: "javascript:1" }] }));
		assert.ok(!ok({ targetId: "A", actions: [{ kind: "mouse", type: "mouseMoved", x: "1", y: 1 }] }));
		assert.ok(!ok({ targetId: "A", actions: [{ kind: "eval" }] }));
	});
});

describe("event stream", () => {
	it("reads events cut anywhere", () => {
		const text = `: ping\n\n${sseEvent("nav", { url: "u\n\nv" })}${sseEvent("frame", { data: "x" })}`;
		for (let size = 1; size < text.length; size++) {
			const got = [];
			const parse = sseParser((event, data) => got.push([event, data]));
			for (let at = 0; at < text.length; at += size) parse(text.slice(at, at + size));
			assert.deepEqual(got, [["nav", { url: "u\n\nv" }], ["frame", { data: "x" }]], `size ${size}`);
		}
	});
});

describe("Aside", () => {
	it("lists tabs, opens one in the background at its address, and closes only that one", async () => {
		const aside = await openFake();
		assert.deepEqual(await aside.tabs(), [
			{ id: "FRONT", title: "Front", url: "https://front.example.com" },
			{ id: "A", title: "Mail", url: "https://mail.example.com" },
		]);
		assert.equal(await aside.act(undefined, { kind: "newTab", url: "https://new.example.com/" }), "NEW1");
		assert.deepEqual((await aside.tabs())[0], { id: "NEW1", title: "https://new.example.com/", url: "https://new.example.com/", own: true });
		assert.equal(aside.holdsTabs, true);
		await assert.rejects(aside.act("A", { kind: "closeTab" }), NotOwnTabError);
		await aside.act("NEW1", { kind: "closeTab" });
		assert.equal(aside.holdsTabs, false);
		assert.deepEqual((await aside.tabs()).map((t) => t.id), ["FRONT", "A"]);
		assert.deepEqual(await peek(aside, `__calls.filter((c) => c[0] === "closeTab")`), [["closeTab", "NEW1"]]);
		aside.close();
		await assert.rejects(aside.tabs(), OfflineError);
	});

	it("isn't held up by a page that won't load, nor taken for offline", async () => {
		const aside = await openFake();
		await aside.act("A", { kind: "navigate", url: "https://slow.example.com/" });
		await aside.act("A", { kind: "navigate", url: "https://bad.example.com/" });
		assert.equal((await aside.capture("A")).nav.url, "https://bad.example.com/");
		await assert.rejects(aside.repl("FORCE_OFFLINE"), OfflineError);
		await assert.rejects(aside.repl(`throw new Error("net::ERR_INTERNET_DISCONNECTED")`), (e) => !(e instanceof OfflineError));
		aside.close();
	});

	it("keeps within Remote Control's limit and outlasts a refusal", async () => {
		const budget = new CallBudget(0);
		let now = 0;
		let calls = 0;
		// 200 ms each for two minutes: never more than 60 at once and one a second.
		for (; now < 120_000; calls++) {
			now += budget.take(now) + 200;
			assert.ok(calls <= 60 + now / 1_000, `${calls} calls after ${now} ms`);
		}
		assert.ok(calls > 120);
		const aside = await openFake();
		const content = await aside.repl(`/* BUSY_ONCE */ console.log("ran")`);
		assert.ok(content.some((c) => c.type === "text" && c.text.includes("ran")));
		aside.close();
	});

	it("lays a background tab out at the viewer's size, sends a picture once, and restores the tab", async () => {
		const aside = await openFake();
		const stop = aside.view("A", { width: 390, height: 700 });
		const first = await aside.capture("A", 1, 20);
		assert.equal(first.frame.data, "p1");
		assert.equal(first.frame.deviceWidth, 390);
		assert.equal(first.frame.editing, true);
		assert.equal(first.front, false);
		assert.equal((await aside.capture("A", 1, 20)).frame, undefined);
		assert.equal((await aside.capture("A", 2, 20)).frame.data, "p1");
		assert.deepEqual(await peek(aside, `__calls.filter((c) => c[1] === "fit")`), [["A", "fit", { width: 390, height: 700 }]]);
		assert.deepEqual(await peek(aside, `[...__files]`), ["keep.txt", "repl-display-2.jpeg"]);
		stop();
		await new Promise((r) => setTimeout(r, 1_700));
		assert.deepEqual(await peek(aside, `__calls.filter((c) => c[1] === "emulate")`), [["A", "emulate", null]]);
		aside.close();
	});

	it("leaves the size of a tab in front on the Mac alone", async () => {
		const aside = await openFake();
		aside.view("FRONT", { width: 390, height: 700 });
		assert.equal((await aside.capture("FRONT", 1, 20)).front, true);
		assert.deepEqual(await peek(aside, `__calls`), []);
		aside.close();
	});

	it("tells a closed tab from a lost connection", async () => {
		const aside = await openFake();
		await assert.rejects(aside.capture("GONE"), TabClosedError);
		aside.close();
		await assert.rejects(AsideMcp.open(() => spawn("false", [], { stdio: ["pipe", "pipe", "pipe"] })), OfflineError);
	});
});

describe("the stream", () => {
	const hubPair = (idle = 20) => ({ view: new BrowserHub(openFake, idle), input: new BrowserHub(openFake, idle) });
	const events = async (stream, wanted) => {
		const got = [];
		const parse = sseParser((event, data) => got.push([event, data]));
		for (let i = 0; i < 20 && !got.some(([event]) => event === wanted); i++) parse(Buffer.from(await stream.read()).toString());
		return got;
	};

	it("sends the picture and address, and closes its connections after idling", async () => {
		const hubs = hubPair();
		const stream = await openStream(hubs, "A", { width: 390, height: 700 }, 5);
		const got = await events(stream, "nav");
		assert.deepEqual(got.map(([event]) => event).sort(), ["frame", "hello", "nav", "visibility"]);
		const { aside, release } = await hubs.view.use();
		release();
		stream.close();
		await until(() => aside.closed);
		hubs.input.close();
	});

	it("follows a click that opens another tab, which then counts as opened here", async () => {
		const hubs = hubPair(1_000);
		const stream = await openStream(hubs, "A", { width: 390, height: 700 }, 5, [40]);
		const { aside, release } = await hubs.input.use();
		await aside.actBatch("A", [
			{ kind: "mouse", type: "mousePressed", x: 1, y: 1, button: "left" },
			{ kind: "mouse", type: "mouseReleased", x: 1, y: 1, button: "left" },
		]);
		const got = await events(stream, "popup");
		assert.deepEqual(got.find(([event]) => event === "popup")[1], { targetId: "POP" });
		assert.equal((await aside.tabs())[0].id, "POP");
		assert.equal((await aside.tabs())[0].own, true);
		release();
		stream.close();
		hubs.view.close();
		hubs.input.close();
	});

	it("takes input while it waits for a picture", async () => {
		const hubs = hubPair(1_000);
		const [view, input] = await Promise.all([hubs.view.use(), hubs.input.use()]);
		let looked = false;
		const look = view.aside.repl("await new Promise((r) => setTimeout(r, 400))").then(() => { looked = true; });
		await input.aside.act("A", { kind: "text", text: "a" });
		assert.equal(looked, false);
		await look;
		view.release(); input.release();
		hubs.view.close(); hubs.input.close();
	});

	it("ends when the tab closes", async () => {
		const hubs = hubPair();
		const stream = await openStream(hubs, "GONE", { width: 640, height: 480 }, 5);
		assert.equal((await events(stream, "ended")).at(-1)[0], "ended");
		assert.equal((await stream.read()).byteLength, 0);
		stream.close();
		hubs.view.close(); hubs.input.close();
	});

	it("connects once for concurrent callers and reconnects after a drop", async () => {
		let spawns = 0;
		const hub = new BrowserHub(async () => { spawns++; return openFake(); }, 10_000);
		const [a, b] = await Promise.all([hub.use(), hub.use()]);
		assert.equal(spawns, 1);
		a.aside.close();
		await until(() => a.aside.closed);
		const c = await hub.use();
		assert.equal(spawns, 2);
		for (const each of [a, b, c]) each.release();
		hub.close();
	});
});

it("styles with the theme's tokens only, and has no column of tabs", () => {
	const css = readFileSync(new URL("../browser.module.css", import.meta.url), "utf8");
	const web = readFileSync(new URL("../web.tsx", import.meta.url), "utf8");
	assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(/iu);
	assert.doesNotMatch(css + web, /sidebar/iu);
	for (const [, name] of web.matchAll(/styles\.(\w+)/gu)) assert.match(css, new RegExp(`\\.${name}\\b`), name);
});

it("never focuses Aside on the Mac", () => {
	const web = readFileSync(new URL("../web.tsx", import.meta.url), "utf8");
	const mcp = readFileSync(new URL("../aside-mcp.ts", import.meta.url), "utf8");
	assert.doesNotMatch(web, /activateTab|window\.open/u);
	assert.doesNotMatch(mcp, /focusTab|bringToFront/u);
	assert.equal(actionSnippet({ kind: "activateTab" }), "");
});

describe("hybrid direct iframe mode", () => {
	it("routes Owner's own dev/preview hosts to Direct iframe and guards against pi.example.com root self-recursion", () => {
		const yes = [
			"http://localhost:3000/",
			"localhost:5173/preview",
			"http://127.0.0.1:8080/app",
			"http://[::1]:4000/",
			"http://100.64.0.1:3000/",
			"https://100.100.100.100/",
			"http://100.127.255.254:8000/test",
			"https://primary-host.example-tailnet.ts.net/",
			"https://ce.example.com/",
			"https://demo.ce.example.com/flow",
			"https://example.org/",
			"https://www.example.org/about",
			"https://pi.example.com/s/demo-site",
			"https://pi.example.com/sites/edgepilot/index.html",
		];
		for (const url of yes) {
			assert.equal(isDirectIframeUrl(url), true, `expected direct: ${url}`);
		}

		const no = [
			"https://pi.example.com/",
			"https://pi.example.com",
			"https://pi.example.com/session/123",
			"https://pi.example.com/settings",
			"https://pi.example.com/sessions/abc",
			"http://100.63.255.255/",
			"http://100.128.0.1/",
			"https://ts.net/",
			"https://github.com/earendil-works/pi",
			"https://example.com/localhost:3000",
			"about:blank",
			"javascript:alert(1)",
			"data:text/html,<h1>hi</h1>",
			"",
		];
		for (const url of no) {
			assert.equal(isDirectIframeUrl(url), false, `expected aside: ${url}`);
		}
	});

	it("respects explicit Direct/Aside mode overrides", () => {
		assert.equal(resolveViewMode("http://localhost:3000/", "auto"), "direct");
		assert.equal(resolveViewMode("http://localhost:3000/", "aside"), "aside");
		assert.equal(resolveViewMode("https://github.com/", "auto"), "aside");
		assert.equal(resolveViewMode("https://github.com/", "direct"), "direct");
		assert.equal(resolveViewMode("https://pi.example.com/", "auto"), "aside");
	});

	it("keeps panel mounted with Direct/Aside toggle and Annotate-via-Aside wiring", () => {
		const web = readFileSync(new URL("../web.tsx", import.meta.url), "utf8");
		assert.match(web, /keepMounted:\s*true/u);
		assert.match(web, /usePaneShown/u);
		assert.match(web, /<iframe[\s\S]*className=\{styles\.directFrame\}/u);
		assert.match(web, /modeDirect/u);
		assert.match(web, /modeAside/u);
		assert.match(web, /annotateViaAside/u);
		assert.match(web, /pauseStream/u);
	});
});

describe("fast-path Aside fixes", () => {
	it("uses non-blocking navigation without a 2.5s blocking sleep wait", () => {
		for (const action of [
			{ kind: "navigate", url: "https://example.com" },
			{ kind: "newTab", url: "https://example.com" },
			{ kind: "reload" },
			{ kind: "back" },
			{ kind: "forward" },
		]) {
			const snippet = actionSnippet(action);
			assert.match(snippet, /waitUntil:\s*"commit"/u);
			assert.doesNotMatch(snippet, /Promise\.race|sleep\(2500\)|sleep\(LOAD_MS\)/u);
			assert.match(snippet, /^.*void pg\./u);
		}
	});

	it("cuts popup polling to a single delayed check and skips it while paused", async () => {
		assert.equal(POPUP_MS.length, 1);
		const hubs = { view: new BrowserHub(openFake, 1_000), input: new BrowserHub(openFake, 1_000) };
		const stream = await openStream(hubs, "A", { width: 390, height: 700 }, 5, [25]);
		assert.equal(pauseViewer(stream.viewer), true);
		const { aside, release } = await hubs.input.use();
		let popupCalls = 0;
		const origPopups = aside.popups.bind(aside);
		aside.popups = async (id) => {
			popupCalls++;
			return origPopups(id);
		};
		await aside.actBatch("A", [
			{ kind: "mouse", type: "mousePressed", x: 1, y: 1, button: "left" },
			{ kind: "mouse", type: "mouseReleased", x: 1, y: 1, button: "left" },
		]);
		await new Promise((r) => setTimeout(r, 80));
		assert.equal(popupCalls, 0);
		release();
		stream.close();
		hubs.view.close();
		hubs.input.close();
	});

	it("keeps Stage SSE stream alive across BrowserPane re-renders (no callback deps)", () => {
		const web = readFileSync(new URL("../web.tsx", import.meta.url), "utf8");
		assert.match(web, /const onHello = useCallback\(/u);
		assert.match(web, /onHello=\{onHello\}/u);
		assert.match(web, /const callbacksRef = useRef\(\{ onHello, onFrame, onNav, onStatus, onEnd, onPopup \}\);/u);
		const streamEffectEnd = web.match(/\}\s*,\s*\[started,\s*targetId,\s*attempt,\s*size,\s*showing\]\s*\);/u);
		assert.ok(streamEffectEnd, "followStream useEffect should depend only on [started, targetId, attempt, size, showing]");
		assert.doesNotMatch(web, /\[started,\s*targetId,\s*attempt,\s*size,\s*showing,\s*onHello/u);
	});
});
