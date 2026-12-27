import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
	AsideMcp,
	CallBudget,
	CLOUD_BUDGET,
	LOCAL_BUDGET,
	MAC_ASIDE_BIN,
	MAC_SSH_HOST,
	OfflineError,
} from "../aside-mcp.ts";
import { parsePageMap } from "../extract.ts";
import { sseParser } from "../helpers.ts";
import { BrowserHub, LOCAL_POLL_MS, openStream, POLL_MS } from "../hub.ts";

const until = async (check, maxMs = 2000) => {
	const deadline = Date.now() + maxMs;
	while (Date.now() < deadline) {
		if (check()) return;
		await new Promise((r) => setTimeout(r, 10));
	}
	assert.fail("timed out");
};

const TINY_MCP_SERVER = `
const label = process.argv[1] || "mock";
let shotCount = 0;
const page = {
  targetId: "T1",
  url: () => "https://example.com/",
  title: async () => "Example (" + label + ")",
  setViewportSize: async () => {},
  emulate: async () => {},
  evaluate: async (fn, arg) => {
    const src = String(fn);
    if (src.includes("CompressionStream")) {
      // Simulate browser page compressing payload via zlib in Node mock
      const { gzipSync } = require("node:zlib");
      return gzipSync(Buffer.from(arg)).toString("base64");
    }
    if (src.includes("querySelectorAll")) {
      return {
        nodes: [[10, 20, 120, 40, "button", "button", "Go", "Go", ["#go"], { type: "button" }]],
        partial: false,
      };
    }
    if (src.includes("getBoundingClientRect")) {
      return { viewport: [960, 720], scroll: [0, 0], rects: [[10, 20]] };
    }
    if (src.includes("viewport:")) {
      return { viewport: [960, 720], scroll: [0, 0], url: "https://example.com/" };
    }
    return { deviceWidth: 960, deviceHeight: 720, scrollOffsetX: 0, scrollOffsetY: 0, editing: false };
  },
  screenshot: async () => Buffer.from("jpeg-" + (++shotCount)),
  on: () => {},
};
Object.assign(globalThis, {
  pwd: "/s",
  fs: { readdir: async () => [], rm: async () => {} },
  sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
  display: () => {},
  getTabByTargetId: () => page,
  attachBrowserTab: async () => page,
  listBrowserTabs: async () => [{ targetId: "T1", url: "https://example.com/", title: "Example (" + label + ")", active: false }],
  tabs: [page],
});
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
  if (msg.method === "initialize") return reply({});
  if (msg.method !== "tools/call") return;
  const printed = [];
  const run = new Function("console", "Response", "CompressionStream", "Blob", "return (async () => { " + msg.params.arguments.code + " })()");
  // Hide Response/CompressionStream/Blob to simulate Aside's QuickJS REPL sandbox!
  run({ log: (x) => printed.push(String(x)) }, undefined, undefined, undefined).then(
    () => reply({ content: [
      { type: "image", mimeType: "image/jpeg", data: "aW1n" },
      { type: "text", text: printed.join("\\n") },
    ] }),
    (e) => reply({ isError: true, content: [{ type: "text", text: "Error: " + e.message }] }),
  );
});
`;

function spawnMock(label) {
	return spawn(process.execPath, ["-e", TINY_MCP_SERVER, label], { stdio: ["pipe", "pipe", "pipe"] });
}

describe("Tailscale SSH local daemon transport + cloud fallback", () => {
	it("prefers local-ssh primary transport when available", async () => {
		let fallbackCalls = 0;
		const aside = await AsideMcp.openPreferred({
			primary: () => spawnMock("local-ssh"),
			fallback: () => {
				fallbackCalls++;
				return spawnMock("cloud");
			},
		});
		assert.equal(aside.transport, "local-ssh");
		assert.equal(fallbackCalls, 0);
		const tabs = await aside.tabs();
		assert.equal(tabs[0].title, "Example (local-ssh)");
		aside.close();
	});

	it("automatically falls back to cloud relay when primary SSH exits with error", async () => {
		const aside = await AsideMcp.openPreferred({
			primary: () => spawn(process.execPath, ["-e", "process.stderr.write('ssh: connect refused\\n'); process.exit(255);"], { stdio: ["pipe", "pipe", "pipe"] }),
			fallback: () => spawnMock("cloud"),
		});
		assert.equal(aside.transport, "cloud");
		const tabs = await aside.tabs();
		assert.equal(tabs[0].title, "Example (cloud)");
		aside.close();
	});

	it("falls back to cloud relay on primary init timeout and kills the stalled primary child", async () => {
		let primaryChild;
		const aside = await AsideMcp.openPreferred({
			primary: () => {
				primaryChild = spawn(process.execPath, ["-e", "setInterval(() => {}, 10000);"], { stdio: ["pipe", "pipe", "pipe"] });
				return primaryChild;
			},
			fallback: () => spawnMock("cloud"),
			primaryTimeoutMs: 80,
		});
		assert.equal(aside.transport, "cloud");
		await until(() => primaryChild.exitCode !== null || primaryChild.signalCode !== null);
		aside.close();
	});

	it("falls back to cloud relay when primary spawn throws synchronously, and rejects if both fail", async () => {
		const aside = await AsideMcp.openPreferred({
			primary: () => {
				throw new Error("ENOENT ssh");
			},
			fallback: () => spawnMock("cloud"),
		});
		assert.equal(aside.transport, "cloud");
		aside.close();

		await assert.rejects(
			AsideMcp.openPreferred({
				primary: () => spawn(process.execPath, ["-e", "process.exit(1)"], { stdio: ["pipe", "pipe", "pipe"] }),
				fallback: () => spawn(process.execPath, ["-e", "process.exit(1)"], { stdio: ["pipe", "pipe", "pipe"] }),
			}),
			OfflineError,
		);
	});

	it("uses higher LOCAL_BUDGET for local-ssh without cloud 1-RPC/s throttling", () => {
		const local = new CallBudget(0, LOCAL_BUDGET);
		const cloud = new CallBudget(0, CLOUD_BUDGET);
		let localWait = 0;
		let cloudWait = 0;
		// Simulate 100 rapid calls spaced 50ms apart (20 RPC/s for 5s)
		for (let i = 0; i < 100; i++) {
			const t = i * 50;
			localWait += local.take(t);
			cloudWait += cloud.take(t);
		}
		assert.equal(localWait, 0, "local-ssh should not throttle 20 RPC/s bursts");
		assert.ok(cloudWait > 20_000, `cloud should heavily pace 20 RPC/s bursts (got ${cloudWait}ms)`);
		assert.ok(LOCAL_POLL_MS < POLL_MS);
		assert.equal(MAC_SSH_HOST, "mac");
		assert.equal(MAC_ASIDE_BIN, "/Users/YOUR_USER/.local/bin/aside");
	});

	it("supports QuickJS REPL snapshot compression fallback via pg.evaluate", async () => {
		const aside = await AsideMcp.openPreferred({
			primary: () => spawnMock("local-ssh"),
			fallback: () => spawnMock("cloud"),
		});
		const snap = await aside.snapshot("T1");
		assert.equal(snap.picture, "aW1n");
		assert.equal(snap.url, "https://example.com/");
		const parsed = parsePageMap(snap.mapBase64);
		assert.equal(parsed.nodes.length, 1);
		assert.equal(parsed.nodes[0].tag, "button");
		assert.equal(parsed.nodes[0].text, "Go");
		aside.close();
	});

	it("streams and tears down local-ssh hub cleanly on idle with zero zombie children", async () => {
		const spawned = [];
		const openLocal = () =>
			AsideMcp.openPreferred({
				primary: () => {
					const child = spawnMock("local-ssh");
					spawned.push(child);
					return child;
				},
				fallback: () => spawnMock("cloud"),
			});
		const hubs = { view: new BrowserHub(openLocal, 30), input: new BrowserHub(openLocal, 30) };
		const stream = await openStream(hubs, "T1", { width: 960, height: 720 });
		const got = [];
		const parse = sseParser((event, data) => got.push([event, data]));
		for (let i = 0; i < 10 && !got.some(([e]) => e === "frame"); i++) {
			parse(Buffer.from(await stream.read()).toString());
		}
		assert.ok(got.some(([e]) => e === "frame"));
		assert.equal(spawned.length, 2);
		stream.close();
		await until(() => spawned.every((c) => c.exitCode !== null || c.signalCode !== null));
	});

	it("never touches :9222, DevToolsActivePort, or Mac focus-stealing APIs", () => {
		const files = ["aside-mcp.ts", "hub.ts", "server.ts", "web.tsx", "helpers.ts"];
		for (const file of files) {
			const src = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
			assert.doesNotMatch(src, /9222|DevToolsActivePort|bringToFront|focusTab/u, file);
		}
	});
});
