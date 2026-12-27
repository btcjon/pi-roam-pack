// The panel's routes, for the Pi's owner only: Aside's tabs, a tab's picture as an event stream, and input.

import { contribute, type Ctx, defineFacet, type JsonValue, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { callerKey, Http, type HttpRequest, type HttpResponse, OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import { OfflineError } from "./aside-mcp.ts";
import {
	type ActionResponse,
	BROWSER_ROUTES,
	type BrowserFailure,
	type ResumeResponse,
	type SnapshotResponse,
	type TabsResponse,
} from "./contract.ts";
import { parsePageMap, sanitizeText, stripUrl } from "./extract.ts";
import { isTargetId, parseActions, parseAnnotate, parseResume, streamSide } from "./helpers.ts";
import { BrowserHub, type BrowserHubs, openStream, pauseViewer, resumeViewer } from "./hub.ts";
import { browserPlugin } from "./plugin.ts";

const MAX_BODY = 256 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };

const HUBS = Symbol.for("ruddir.browser.hub");
const slot = globalThis as { [HUBS]?: { close?(): void } };
let own: (BrowserHubs & { close(): void }) | undefined;

/** This load's connections; those an earlier load of the plugin left are closed, with their `aside mcp` / SSH children. */
function hubs(): BrowserHubs {
	if (own === undefined) {
		slot[HUBS]?.close?.();
		const view = new BrowserHub();
		const input = new BrowserHub();
		const onExit = () => {
			view.close();
			input.close();
		};
		process.once("exit", onExit);
		own = {
			view,
			input,
			close: () => {
				process.off("exit", onExit);
				view.close();
				input.close();
			},
		};
		slot[HUBS] = own;
	}
	return own;
}

function json(value: TabsResponse | ActionResponse | SnapshotResponse | ResumeResponse, status = 200): HttpResponse {
	return { kind: "json", status, value: value as unknown as JsonValue, headers: NO_STORE };
}

function refused(status: number, error: string): HttpResponse {
	return json({ ok: false, offline: false, code: "failed", error }, status);
}

function failed(error: unknown): HttpResponse {
	const code: BrowserFailure["code"] = error instanceof OfflineError ? "offline" : "failed";
	const message = error instanceof Error ? error.message : "Aside Remote Control couldn't be reached.";
	return json({ ok: false, offline: code === "offline", code, error: message }, code === "failed" ? 502 : 503);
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

/** `handle`, for the owner; its failures answered as the panel shows them. */
function owned(handle: (request: HttpRequest, ctx: Ctx) => Promise<HttpResponse>) {
	return async (request: HttpRequest, ctx: Ctx): Promise<HttpResponse> => {
		if (!(await isOwner(ctx))) return refused(403, "Only the owner of this Pi can use Aside Browser.");
		try {
			return await handle(request, ctx);
		} catch (error) {
			return failed(error);
		}
	};
}

async function tabs(): Promise<HttpResponse> {
	const { aside, release } = await hubs().input.use();
	try {
		return json({ ok: true, tabs: await aside.tabs() });
	} finally {
		release();
	}
}

async function stream(request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	const targetId = request.query.get("targetId");
	if (!isTargetId(targetId)) return refused(400, "No tab named.");
	const side = (name: string, fallback: number) => streamSide(Number(request.query.get(name)), fallback);
	const { read, close } = await openStream(hubs(), targetId, { width: side("w", 1280), height: side("h", 960) });
	const signal = ctx.abortSignal;
	if (signal?.aborted === true) close();
	else signal?.addEventListener("abort", close, { once: true });
	return {
		kind: "bytes",
		mime: "text/event-stream",
		read: async () => {
			const piece = await read();
			// Its end: the request's own may come later.
			if (piece.byteLength === 0) close();
			return piece;
		},
		headers: { "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" },
	};
}

async function action(request: HttpRequest): Promise<HttpResponse> {
	const asked = parseActions(await request.json(MAX_BODY).catch(() => undefined));
	if (asked === undefined) return refused(400, "Not a valid action.");
	const { aside, release } = await hubs().input.use();
	try {
		const opened = await aside.actBatch(asked.targetId, asked.actions);
		return json({ ok: true, ...(opened === undefined ? {} : { targetId: opened }) });
	} finally {
		release();
	}
}

async function annotate(request: HttpRequest): Promise<HttpResponse> {
	const asked = parseAnnotate(await request.json(MAX_BODY).catch(() => undefined));
	if (asked === undefined) return refused(400, "Not a valid annotate request.");
	pauseViewer(asked.viewer);
	const { aside, release } = await hubs().input.use();
	try {
		const raw = await aside.snapshot(asked.targetId, asked.scroll === undefined ? {} : { scroll: asked.scroll });
		const { nodes, partial: mapPartial } = parsePageMap(raw.mapBase64);
		return json({
			ok: true,
			picture: raw.picture,
			viewport: raw.viewport,
			scroll: raw.scroll,
			url: stripUrl(raw.url),
			title: sanitizeText(raw.title, 200),
			takenAt: raw.takenAt,
			nodes,
			partial: raw.partial || mapPartial,
		});
	} finally {
		release();
	}
}

async function pause(request: HttpRequest): Promise<HttpResponse> {
	const asked = parseResume(await request.json(MAX_BODY).catch(() => undefined));
	if (asked === undefined) return refused(400, "Not a valid pause request.");
	pauseViewer(asked.viewer);
	return json({ ok: true });
}

async function resume(request: HttpRequest): Promise<HttpResponse> {
	const asked = parseResume(await request.json(MAX_BODY).catch(() => undefined));
	if (asked === undefined) return refused(400, "Not a valid resume request.");
	resumeViewer(asked.viewer);
	return json({ ok: true });
}

export default defineFacet((host) => {
	contribute(host, browserPlugin.id("routes"), (self) => {
		self.contribute(Http, {
			routes: {
				[`GET ${BROWSER_ROUTES.tabs}`]: { handler: owned(tabs) },
				[`GET ${BROWSER_ROUTES.stream}`]: { handler: owned(stream) },
				[`POST ${BROWSER_ROUTES.action}`]: { handler: owned(action) },
				[`POST ${BROWSER_ROUTES.annotate}`]: { handler: owned(annotate) },
				[`POST ${BROWSER_ROUTES.pause}`]: { handler: owned(pause) },
				[`POST ${BROWSER_ROUTES.resume}`]: { handler: owned(resume) },
			},
		});
	});
});
