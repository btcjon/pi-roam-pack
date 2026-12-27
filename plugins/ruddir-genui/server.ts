// The plugin on the server: the tools' switches, the store, and who may read, write and fill in a rendered UI.

import { readFile, realpath, stat } from "node:fs/promises";
import { basename } from "node:path";
import {
	type Admission,
	type Admit,
	allow,
	constant,
	contribute,
	defineFacet,
	deny,
	type FacetHost,
	forbidden,
	invalid,
	type JsonValue,
	type PiRoamPrincipal,
	type SignInId,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import {
	callerKey,
	callerOfPrincipal,
	givesTo,
	Http,
	type HttpRequest,
	type HttpResponse,
	SessionAccess,
	WorkspaceKindOf,
} from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { SignIns as PagesSignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { GENUI_SWITCHES, GenuiToolsKind, ImageAccess, RenderedUi } from "./contract.ts";
import {
	ALLOWED_IMAGE_ROOTS,
	checkLocalImagePath,
	IMAGE_MAX_BYTES,
	IMAGE_ROUTE,
	imageMimeOf,
	isAllowedRealPath,
} from "./core/image.ts";
import { readSurface } from "./core/read.ts";
import { genuiPlugin } from "./plugin.ts";
import { serveStore, UiStore } from "./store.ts";

const Switches = genuiPlugin.thingValue(GenuiToolsKind, "switches", switchesValue(GENUI_SWITCHES));

/** How long a signed image URL is reused per sign-in: well inside the day its token lasts. */
const MEDIA_MS = 12 * 60 * 60 * 1000;
const IMAGE_PATH = genuiPlugin.route("img");

export default defineFacet((host, self) => {
	serveToolSwitches(host, GenuiToolsKind, GENUI_SWITCHES, Switches);
	serveStore(host);
	serveRenderedUi(host);
	serveImageAccess(host);
	serveImages(host);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(UiStore, {})).forget({ session }, ctx);
	});
});

/** Hands each signed-in person a reusable URL-token prefix for `GET /x/ruddir.genui/img` (since `<img>` sends no header). */
function serveImageAccess(host: FacetHost<PiRoamPrincipal>): void {
	const media = new Map<SignInId, { readonly url: string; readonly until: number }>();
	host.serve(
		ImageAccess,
		(_params, _principal, _admitted, self) => {
			const signIns = self.get(PagesSignIns, {});
			return {
				media: async ({ again }, ctx) => {
					const principal = ctx.principal;
					if (principal?.kind !== "person" || principal.signIn === undefined) {
						throw forbidden("genui: image access needs a person's sign-in");
					}
					const signIn = principal.signIn;
					const kept = media.get(signIn);
					if (kept !== undefined && kept.until > Date.now() && !again) return { url: kept.url };
					const { url } = await signIns.urlToken({ signIn, path: IMAGE_PATH, lasts: "day" }, ctx);
					for (const [key, { until }] of media) if (until < Date.now()) media.delete(key);
					media.set(signIn, { url, until: Date.now() + MEDIA_MS });
					return { url };
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({ granted: ["use"] }) : deny("genui: signed-in persons only")),
		},
	);
}

/** Serves validated local raster images to signed-in readers on the same origin as Pi Roam. */
function serveImages(host: FacetHost<PiRoamPrincipal>): void {
	if (IMAGE_PATH !== IMAGE_ROUTE) {
		throw new Error(`genui: IMAGE_ROUTE (${IMAGE_ROUTE}) does not match genuiPlugin.route("img") (${IMAGE_PATH})`);
	}
	let cachedRoots: string[] | undefined;
	const getAllowedRealRoots = async (): Promise<string[]> => {
		if (cachedRoots !== undefined) return cachedRoots;
		const resolved: string[] = [];
		for (const root of ALLOWED_IMAGE_ROOTS) {
			try {
				resolved.push(await realpath(root));
			} catch {
				// Root doesn't exist yet; skip.
			}
		}
		cachedRoots = resolved;
		return resolved;
	};
	contribute(host, genuiPlugin.id("images"), (self) => {
		self.contribute(Http, {
			csp: { "img-src": ["'self'", "data:", "blob:", "https:"] },
			routes: {
				[`GET ${IMAGE_PATH}`]: async (request: HttpRequest): Promise<HttpResponse> => {
					const rawPath = request.query.get("path") ?? "";
					const checked = checkLocalImagePath(rawPath);
					if (!checked.ok) return { kind: "error", status: 403 };
					let realPath: string;
					try {
						realPath = await realpath(checked.path);
					} catch {
						return { kind: "error", status: 404 };
					}
					const allowedRoots = await getAllowedRealRoots();
					if (!isAllowedRealPath(realPath, allowedRoots)) return { kind: "error", status: 403 };
					const mime = imageMimeOf(realPath);
					if (mime === undefined) return { kind: "error", status: 403 };
					let info: Awaited<ReturnType<typeof stat>>;
					try {
						info = await stat(realPath);
					} catch {
						return { kind: "error", status: 404 };
					}
					if (!info.isFile() || info.size > IMAGE_MAX_BYTES) return { kind: "error", status: 403 };
					let bytes: Buffer;
					try {
						bytes = await readFile(realPath);
					} catch {
						return { kind: "error", status: 404 };
					}
					return {
						kind: "bytes",
						mime,
						size: bytes.length,
						ranges: true,
						inline: true,
						download: basename(realPath),
						read: async (offset, length) => bytes.subarray(offset, offset + length),
						headers: {
							"X-Content-Type-Options": "nosniff",
							"Cache-Control": "private, max-age=3600",
							"Content-Security-Policy": "default-src 'none'; sandbox",
						},
					};
				},
			},
		});
	});
}

function serveRenderedUi(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		RenderedUi,
		({ session, surface }, _principal, _admitted, self) => {
			const store = self.get(UiStore, {});
			const rows = self.liveQuery(store.one.ofSurface, { session, surface }, { first: 1 });
			const key = { session, surface };
			return {
				shown: self.derive([rows], ([{ rows: found }]) => found[0] ?? null),
				render: async ({ surface: written }, ctx) => {
					const { surface: content, errors } = readSurface(written);
					if (content === undefined || errors.length > 0) throw invalid("args", `genui: ${errors.join("; ")}`);
					return { revision: await store.put({ ...key, content: content as unknown as JsonValue }, ctx) };
				},
				change: async ({ patches }, ctx) => ({ revision: await store.patch({ ...key, patches }, ctx) }),
				fill: async ({ patches }, ctx) => ({ revision: await store.patch({ ...key, patches }, ctx) }),
			};
		},
		{ admit },
	);
}

const READ = allow({});
const WRITE = allow({ granted: ["write"] });
const FILL = allow({ granted: ["act"] });
const NOT_HERE: Admission<never> = deny("genui: no session of yours there");

/** The session's own agents write, people who may send to them fill in, everyone else in the session reads. */
const admit: Admit<typeof RenderedUi, PiRoamPrincipal> = ({ session }, principal, self) => {
	const caller = callerOfPrincipal(principal);
	const kind = self.get(WorkspaceKindOf, { workspace: session }).kind;
	const access = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
	return self.derive([kind, givesTo(self, session, caller), access.answer], ([of, answers, agent]) => {
		// A place, an unknown id and a session they aren't in are denied alike.
		if (of !== SessionWorkspace.name || !Object.hasOwn(answers, session)) return NOT_HERE;
		if (principal.kind === "worker") return principal.session === session ? WRITE : NOT_HERE;
		return principal.kind === "person" && agent?.ticks.includes("send") === true ? FILL : READ;
	});
};
