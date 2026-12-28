// Server side of ruddir.canvas: supervises loopback blood-canvasd (127.0.0.1:29985),
// registers tool switches, and exposes owner-authenticated same-origin HTTP proxy routes.

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
	allow,
	constant,
	contribute,
	type Ctx,
	defineFacet,
	deny,
	type FacetHost,
	type JsonValue,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import {
	callerKey,
	Http,
	type HttpRequest,
	type HttpResponse,
	OwnerAccess,
} from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import {
	BLOOD_CANVASD_PORT,
	BLOOD_CANVASD_URL,
	CANVAS_SWITCHES,
	CanvasService,
	type CanvasState,
	CANVAS_FRAME_PATH,
	CanvasToolsKind,
	formatLiveUrlMarker,
} from "./contract.ts";
import { framePage } from "./frame-page.ts";
import { assertFrameable, fetchSnapshotHtml, readValidatedImportFile, validateImportUrl } from "./import-validate.ts";
import { canvasPlugin } from "./plugin.ts";

const BLOOD_CANVASD_BIN = process.env.BLOOD_CANVASD_BIN || join(homedir(), "work", "blood-canvas", "blood_canvasd");
const BLOOD_CANVASD_DATA = process.env.BLOOD_CANVASD_DATA || join(homedir(), "work", "blood-canvas", "data", "canvas.json");

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };
const API_ROUTE_WILDCARD = canvasPlugin.route("api/*");
const API_ROUTE_BASE = canvasPlugin.route("api");

/** The daemon gives an artboard without CSS its card look (padding, a font), which would restyle an imported page. */
const IMPORTED_CSS = "/* Your CSS over this page's own. */";

const DAEMON_SLOT = Symbol.for("ruddir.canvas.daemon");
const globalSlot = globalThis as { [DAEMON_SLOT]?: { stop(): void } };

let child: ChildProcess | undefined;
let starting: Promise<void> | undefined;
let exitHookRegistered = false;

function stopSpawned(): void {
	if (child !== undefined) {
		try {
			child.kill("SIGTERM");
		} catch {
			// Process may already have exited.
		}
		child = undefined;
	}
}

async function isHealthy(): Promise<boolean> {
	try {
		const res = await fetch(`${BLOOD_CANVASD_URL}/health`, {
			signal: AbortSignal.timeout(800),
		});
		if (!res.ok) return false;
		const body = (await res.json()) as { ok?: boolean; engine?: string };
		return body.ok === true && body.engine === "blood-canvasd";
	} catch {
		return false;
	}
}

async function ensureDaemon(): Promise<void> {
	if (await isHealthy()) return;
	if (starting !== undefined) {
		await starting;
		return;
	}
	starting = (async () => {
		try {
			if (await isHealthy()) return;
			if (!existsSync(BLOOD_CANVASD_BIN)) {
				throw new Error(`blood-canvasd binary not found at ${BLOOD_CANVASD_BIN}`);
			}
			globalSlot[DAEMON_SLOT]?.stop();
			const spawned = spawn(BLOOD_CANVASD_BIN, [], {
				env: {
					...process.env,
					PORT: String(BLOOD_CANVASD_PORT),
					BLOOD_CANVAS_DATA: BLOOD_CANVASD_DATA,
				},
				stdio: ["ignore", "ignore", "pipe"],
			});
			child = spawned;
			spawned.once("exit", () => {
				if (child === spawned) child = undefined;
			});
			if (!exitHookRegistered) {
				exitHookRegistered = true;
				process.once("exit", stopSpawned);
			}
			globalSlot[DAEMON_SLOT] = { stop: stopSpawned };

			const deadline = Date.now() + 4_000;
			while (Date.now() < deadline) {
				if (await isHealthy()) return;
				await new Promise((r) => setTimeout(r, 120));
			}
			throw new Error(`blood-canvasd failed to become healthy on ${BLOOD_CANVASD_URL} within 4s`);
		} finally {
			starting = undefined;
		}
	})();
	await starting;
}

async function isOwner(ctx: Ctx): Promise<boolean> {
	const principal = ctx.principal as PiRoamPrincipal | undefined;
	if (principal?.kind !== "person") return false;
	const access = await ctx.get(OwnerAccess, { callerKey: callerKey(principal) });
	try {
		return access.owner.value === true;
	} finally {
		access.release();
	}
}

function jsonReply(value: unknown, status = 200): HttpResponse {
	return { kind: "json", status, value: value as JsonValue, headers: NO_STORE };
}

function resolveUpstreamPath(requestPath: string): string {
	const idx = requestPath.indexOf("/api");
	const tail = idx >= 0 ? requestPath.slice(idx + 4) : "";
	if (tail === "" || tail === "/") return "/api/canvas";
	if (tail === "/health") return "/health";
	return `/api${tail}`;
}

function isAllowedUpstreamPath(path: string): boolean {
	if (path === "/health" || path === "/api/canvas" || path === "/api/events") return true;
	if (path === "/api/artboards" || path === "/api/tokens") return true;
	if (path === "/api/undo" || path === "/api/redo" || path === "/api/finish") return true;
	if (path.startsWith("/api/artboards/") && !path.includes("..")) return true;
	return false;
}

async function proxyHandler(request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	if (!(await isOwner(ctx))) {
		return jsonReply({ ok: false, error: "Only the owner of this Pi can use Blood Canvas." }, 403);
	}
	const upstreamPath = resolveUpstreamPath(request.path);
	if (!isAllowedUpstreamPath(upstreamPath)) {
		return jsonReply({ ok: false, error: `Route not allowed: ${upstreamPath}` }, 404);
	}
	try {
		await ensureDaemon();
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return jsonReply({ ok: false, error: message }, 503);
	}

	const method = request.method.toUpperCase();
	const init: RequestInit = {
		method,
		signal: AbortSignal.timeout(8_000),
		headers: {
			"Content-Type": "application/json",
		},
	};
	if (method === "POST" || method === "PUT" || method === "PATCH") {
		const body = await request.json(MAX_BODY_BYTES).catch(() => undefined);
		init.body = JSON.stringify(body ?? {});
	}

	try {
		const upstream = await fetch(`${BLOOD_CANVASD_URL}${upstreamPath}`, init);
		if (upstreamPath === "/api/events") {
			const text = await upstream.text();
			const bytes = new TextEncoder().encode(text);
			let sent = false;
			return {
				kind: "bytes",
				mime: "text/event-stream",
				headers: { "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" },
				read: async () => {
					if (sent) return new Uint8Array(0);
					sent = true;
					return bytes;
				},
			};
		}
		const text = await upstream.text();
		let parsed: unknown;
		try {
			parsed = JSON.parse(text);
		} catch {
			parsed = { ok: upstream.ok, text };
		}
		return jsonReply(parsed, upstream.status);
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return jsonReply({ ok: false, error: `blood-canvasd proxy error: ${message}` }, 502);
	}
}

async function callDaemonJson<T>(path: string, init?: RequestInit): Promise<T> {
	await ensureDaemon();
	const method = (init?.method ?? "GET").toUpperCase();
	const reqInit: RequestInit = {
		...init,
		method,
		signal: AbortSignal.timeout(8_000),
		headers: {
			"Content-Type": "application/json",
			...(init?.headers ?? {}),
		},
	};
	const upstream = await fetch(`${BLOOD_CANVASD_URL}${path}`, reqInit);
	const text = await upstream.text();
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		if (!upstream.ok) {
			throw new Error(`blood-canvasd returned HTTP ${upstream.status}`);
		}
		return { ok: upstream.ok, text } as T;
	}
	if (!upstream.ok) {
		const msg =
			typeof parsed === "object" && parsed !== null && "error" in parsed && typeof (parsed as { error?: unknown }).error === "string"
				? (parsed as { error: string }).error
				: `blood-canvasd returned HTTP ${upstream.status}`;
		throw new Error(msg);
	}
	return parsed as T;
}

function clampDimension(value: number | undefined, fallback: number): number {
	if (value === undefined || !Number.isFinite(value)) return fallback;
	return Math.max(100, Math.min(4096, Math.round(value)));
}

function defaultTitleFromUrl(parsed: URL): string {
	const path = parsed.pathname === "/" ? "" : parsed.pathname;
	const raw = `${parsed.host}${path}`;
	return raw.length > 80 ? `${raw.slice(0, 77)}…` : raw;
}

function serveCanvasService(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		CanvasService,
		() => ({
			getCanvas: async () => await callDaemonJson<CanvasState>("/api/canvas"),
			createArtboard: async (input) =>
				await callDaemonJson<JsonValue>("/api/artboards", {
					method: "POST",
					body: JSON.stringify(input),
				}),
			updateArtboard: async ({ id, ...rest }) =>
				await callDaemonJson<JsonValue>(`/api/artboards/${encodeURIComponent(id)}`, {
					method: "PUT",
					body: JSON.stringify(rest),
				}),
			deleteArtboard: async ({ id }) =>
				await callDaemonJson<JsonValue>(`/api/artboards/${encodeURIComponent(id)}`, {
					method: "DELETE",
				}),
			updateTokens: async (input) =>
				await callDaemonJson<JsonValue>("/api/tokens", {
					method: "PUT",
					body: JSON.stringify(input),
				}),
			undo: async (input) =>
				await callDaemonJson<JsonValue>("/api/undo", {
					method: "POST",
					body: JSON.stringify(input),
				}),
			redo: async (input) =>
				await callDaemonJson<JsonValue>("/api/redo", {
					method: "POST",
					body: JSON.stringify(input),
				}),
			finish: async (input) =>
				await callDaemonJson<JsonValue>("/api/finish", {
					method: "POST",
					body: JSON.stringify(input),
				}),
			importUrl: async (input) => {
				const parsed = validateImportUrl(input.url);
				const mode = input.mode ?? "live";
				const width = clampDimension(input.width, 1440);
				const height = clampDimension(input.height, 900);
				const actor = input.actor ?? "human";
				const title = input.title?.trim() || defaultTitleFromUrl(parsed);

				if (mode === "snapshot") {
					const snap = await fetchSnapshotHtml(parsed.href);
					return await callDaemonJson<JsonValue>("/api/artboards", {
						method: "POST",
						body: JSON.stringify({
							title,
							width,
							height,
							html: snap.html,
							css: IMPORTED_CSS,
							actor,
						}),
					});
				}

				await assertFrameable(parsed.href);
				return await callDaemonJson<JsonValue>("/api/artboards", {
					method: "POST",
					body: JSON.stringify({
						title,
						width,
						height,
						html: formatLiveUrlMarker(parsed.href),
						css: IMPORTED_CSS,
						actor,
					}),
				});
			},
			importFile: async (input) => {
				const file = await readValidatedImportFile(input.path);
				const width = clampDimension(input.width, 1440);
				const height = clampDimension(input.height, 900);
				const actor = input.actor ?? "human";
				const title = input.title?.trim() || file.title;
				const css = file.isSvg
					? "html, body { margin: 0; width: 100%; height: 100%; display: grid; place-items: center; background: #ffffff; }\nsvg { max-width: 100%; max-height: 100%; }"
					: IMPORTED_CSS;

				return await callDaemonJson<JsonValue>("/api/artboards", {
					method: "POST",
					body: JSON.stringify({
						title,
						width,
						height,
						html: file.content,
						css,
						actor,
					}),
				});
			},
		}),
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "person"
						? allow({ granted: ["use"] })
						: deny("ruddir.canvas: signed-in persons only"),
				),
		},
	);
}

const Switches = canvasPlugin.thingValue(CanvasToolsKind, "switches", switchesValue(CANVAS_SWITCHES));

export default defineFacet((host, self) => {
	serveToolSwitches(host, CanvasToolsKind, CANVAS_SWITCHES, Switches);
	serveCanvasService(host);
	// Warm up blood-canvasd lazily in background; failures are surfaced on requests.
	void ensureDaemon().catch(() => {});

	contribute(host, canvasPlugin.id("routes"), (part) => {
		part.contribute(Http, {
			// Live frames are other sites' pages; without this Pi's page may frame only itself.
			csp: { "frame-src": ["'self'", "https:", "http:"] },
			routes: {
				// Public: it is the same empty page for everyone, and a frame's request carries no sign-in.
				[`GET ${CANVAS_FRAME_PATH}`]: { public: true, handler: async (request) => framePage(request.framer) },
				[`GET ${API_ROUTE_BASE}`]: { handler: proxyHandler },
				[`GET ${API_ROUTE_WILDCARD}`]: { handler: proxyHandler },
				[`POST ${API_ROUTE_WILDCARD}`]: { handler: proxyHandler },
				[`PUT ${API_ROUTE_WILDCARD}`]: { handler: proxyHandler },
				[`DELETE ${API_ROUTE_WILDCARD}`]: { handler: proxyHandler },
			},
		});
	});

	self.onDispose?.(() => {
		stopSpawned();
	});
});
