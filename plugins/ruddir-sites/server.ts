import { randomUUID } from "node:crypto";
import {
	arr,
	BACKGROUND_CONTEXT,
	contribute,
	type Ctx,
	defineFacet,
	type FacetHost,
	invalid,
	isChordError,
	Locate,
	NOT_ASKED,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Static,
	obj,
	opt,
	ThingId,
	ThingPlace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type WidgetId, WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { type DocumentId, DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	Http,
	type HttpRequest,
	type HttpResponse,
	Marked,
	OneThing,
	ServerRuntime,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { type SitesId, SiteRecord, type SiteRecordValue, SitesKind } from "./contract.ts";
import { readSiteFile, removeSite, sitesRoot, writePage } from "./files.ts";
import {
	describeFindings,
	freeSlug,
	isPrivatePlace,
	isScanned,
	isValidSlug,
	mimeOf,
	SITES_PATH,
	scanForSecrets,
	siteUrl,
} from "./helpers.ts";
import { messages } from "./messages.ts";
import { markdownPage, widgetPage } from "./page-html.ts";
import { sitesPlugin } from "./plugin.ts";

function stripUndefinedDeep<T>(value: T): T {
	if (Array.isArray(value)) return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
	if (value && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			if (v !== undefined) out[k] = stripUndefinedDeep(v);
		}
		return out as T;
	}
	return value;
}

/** A site as stored: with the widget or document it was shared from (sharing that again replaces this site). */
const StoredSite = obj({ site: SiteRecord, source: opt(ThingId) });

const Sites = sitesPlugin.thingValue(SitesKind, "sites", {
	version: 2,
	schema: arr(StoredSite),
	empty: [],
	// Version 1 kept the bare records.
	migrate: (old): Static<typeof StoredSite>[] => (old as SiteRecordValue[]).map((site) => ({ site })),
});

function mustBeSlug(slug: string): void {
	if (!isValidSlug(slug)) {
		throw invalid("args", "ruddir-sites: not a slug", { message: messages.message("badSlug") });
	}
}

function mustHoldNoSecret(content: string): void {
	const findings = scanForSecrets(content);
	if (findings.length === 0) return;
	const what = describeFindings(findings);
	throw invalid("args", `ruddir-sites: leak guard: ${what}`, { message: messages.message("secretFound", what) });
}

/** What `ask` answers, `undefined` where the caller isn't let in or there is no such place. */
async function ifGiven<T>(ask: Promise<T>): Promise<T | undefined> {
	try {
		return await ask;
	} catch (error) {
		if (isChordError(error) && (error.code === "forbidden" || error.code === "invalid")) return undefined;
		throw error;
	}
}

type Artifact = { readonly title: string; readonly text: string; readonly page: string };

/**
 * The widget or document `thing` as the caller may read it, from where it lives or else from `workspace`. A person holds
 * no widget's HTML as text, only its frame, so that is read as the server, once they are known to be let in.
 */
async function artifactOf(
	thing: ThingId,
	workspace: WorkspaceId,
	runtime: ServerRuntime,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Artifact> {
	const home = (await ifGiven(ctx.get(ThingPlace, { thing })))?.workspace.value;
	for (const place of home ? [home, workspace] : [workspace]) {
		const located = (await ifGiven(ctx.get(Locate, { ...NOT_ASKED, workspace: place, thing })))?.located.value;
		if (located?.kind !== "ready" || (located.placement !== "here" && located.placement !== "above")) continue;
		const { row } = located;
		if (!row.letIn) continue;
		if (isPrivatePlace([row.name, ...located.path.map(({ name }) => name)])) {
			throw invalid("args", "ruddir-sites: in a private place", { message: messages.message("privatePlace") });
		}
		const title = row.name.trim().slice(0, 160) || "Shared";
		if (row.kind === WidgetKind.name) {
			const at = { workspace: place, thing: thing as WidgetId };
			if ((await ctx.get(WidgetKind.contract, at)).frame === undefined) continue;
			const { html } = await runtime.host.root(
				async (root) => (await root.get(WidgetKind.contract, at)).readVersion!({}, root),
				BACKGROUND_CONTEXT,
			);
			return { title, text: html, page: widgetPage(html) };
		}
		if (row.kind === DocumentKind.name) {
			const document = await ctx.get(DocumentKind.contract, { workspace: place, thing: thing as DocumentId });
			if (document.readText === undefined) continue;
			const { markdown } = await document.readText({}, ctx);
			if (markdown.trim() === "") {
				throw invalid("args", "ruddir-sites: empty", { message: messages.message("emptyDocument") });
			}
			return { title, text: markdown, page: markdownPage(Marked, title, markdown) };
		}
		throw invalid("args", `ruddir-sites: ${row.kind}`, { message: messages.message("notShareable") });
	}
	throw invalid("args", "ruddir-sites: not reachable", { message: messages.message("notReachable") });
}

export default defineFacet((host) => {
	// Saves and deletes one after another, so a site's files and its record always change together.
	let last: Promise<unknown> = Promise.resolve();
	const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
		const next = last.then(work, work);
		last = next.catch(() => undefined);
		return next;
	};

	thingServer(host, SitesKind, {
		values: [Sites],
		implement: ({ thing, self }) => {
			const sites = Sites.at(self, thing);
			const runtime = self.registry(ServerRuntime);
			const root = sitesRoot(runtime.value.home);
			const records = self.derive([sites.value], ([stored]) => stored.map(({ site }) => site));
			const find = (slug: string) => sites.value.value.find(({ site }) => site.slug === slug)?.site;
			/** Puts `saved` first, in the place of the one at its slug. */
			const keep = (saved: SiteRecordValue, source: ThingId | undefined, ctx: Ctx<PiRoamPrincipal>) =>
				sites.update(
					(prev) => [
						source === undefined ? { site: saved } : { site: saved, source },
						...stripUndefinedDeep(prev.filter(({ site }) => site.slug !== saved.slug)),
					],
					ctx,
				);

			return {
				sites: () => records,

				saveSite: ({ slug, title, description, html, createOnly }, ctx) =>
					inTurn(async () => {
						mustBeSlug(slug);
						mustHoldNoSecret(`${html}\n${title}\n${description ?? ""}`);
						const before = find(slug);
						if (createOnly === true && before !== undefined) {
							throw invalid("args", `ruddir-sites: ${slug} is taken`, {
								message: messages.message("slugTaken", slug),
							});
						}
						const filesCount = await writePage(root, slug, html);
						const now = new Date().toISOString();
						const saved: SiteRecordValue = stripUndefinedDeep({
							id: before?.id ?? randomUUID(),
							slug,
							title: title.trim() || slug,
							description: (description ?? before?.description ?? "").trim(),
							url: siteUrl(slug),
							status: "published" as const,
							filesCount,
							createdAt: before?.createdAt ?? now,
							updatedAt: now,
						});
						await keep(saved, undefined, ctx);
						return saved;
					}),

				shareThing: ({ thing: source, workspace }, ctx) =>
					inTurn(async () => {
						const { title, text, page } = await artifactOf(source, workspace, runtime.value, ctx);
						// The source, whose line numbers a person can find, then the page as it will be served.
						mustHoldNoSecret(`${text}\n${title}`);
						mustHoldNoSecret(page);
						const before = sites.value.value.find((stored) => stored.source === source)?.site;
						const slug = before?.slug ?? freeSlug(title, (taken) => find(taken) !== undefined);
						const filesCount = await writePage(root, slug, page);
						const now = new Date().toISOString();
						const saved: SiteRecordValue = {
							id: before?.id ?? randomUUID(),
							slug,
							title,
							description: before?.description ?? "",
							url: siteUrl(slug),
							status: "published",
							filesCount,
							createdAt: before?.createdAt ?? now,
							updatedAt: now,
						};
						await keep(saved, source, ctx);
						return saved;
					}),

				deleteSite: ({ slug }, ctx) =>
					inTurn(async () => {
						mustBeSlug(slug);
						if (find(slug) === undefined) return { deleted: false };
						await removeSite(root, slug);
						await sites.update((prev) => stripUndefinedDeep(prev.filter(({ site }) => site.slug !== slug)), ctx);
						return { deleted: true };
					}),
			};
		},
	});
	serveSites(host);
});

/**
 * A site's own CSP: https resources and inline code, and a sandbox without `allow-same-origin`, so a page an agent wrote
 * has an origin of its own and reaches none of the Pi's sign-in, storage or objects.
 */
const SITE_CSP = [
	"default-src 'none'",
	"script-src 'unsafe-inline' 'unsafe-eval' https:",
	"style-src 'unsafe-inline' https:",
	"img-src data: blob: https:",
	"font-src data: https:",
	"media-src data: blob: https:",
	"connect-src https:",
	"base-uri 'none'",
	"form-action 'none'",
	"sandbox allow-scripts allow-modals allow-popups allow-popups-to-escape-sandbox",
].join("; ");

/** Framed by the Pi's own page and the shell around it, by no one else; shared by its link, not found by search. */
function siteHeaders(framer: string | undefined): Readonly<Record<string, string>> {
	const shared = { "X-Robots-Tag": "noindex" };
	return framer === undefined
		? {
				...shared,
				"Content-Security-Policy": `${SITE_CSP}; frame-ancestors 'self'`,
				"X-Frame-Options": "SAMEORIGIN",
			}
		: { ...shared, "Content-Security-Policy": `${SITE_CSP}; frame-ancestors 'self' ${framer}` };
}

/** Serves the sites to anyone, signed in or not: a saved site is public. */
function serveSites(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, sitesPlugin.id("pages"), (self) => {
		const one = self.get(OneThing, { kind: SitesKind.name });
		const runtime = self.registry(ServerRuntime);
		/** Whether Sites lists `slug`, read as the server: a visitor holds nothing here. */
		const listed = async (slug: string): Promise<boolean> => {
			const thing = one.thing.value as SitesId | "";
			if (thing === "") return false;
			return runtime.value.host.root(async (ctx) => {
				const held = await ctx.get(SitesKind.contract, { workspace: PI_WORKSPACE, thing });
				try {
					return held.sites?.value.some((site) => site.slug === slug) === true;
				} finally {
					held.release();
				}
			}, BACKGROUND_CONTEXT);
		};
		self.contribute(Http, {
			csp: { "frame-src": ["'self'"] },
			routes: {
				[`GET ${SITES_PATH}/:slug/*`]: {
					public: true,
					handler: async (request) => {
						const { slug = "" } = request.params;
						if (!isValidSlug(slug) || !(await listed(slug))) return NOT_FOUND;
						return serveFile(request, slug, sitesRoot(runtime.value.home));
					},
				},
			},
		});
	});
}

async function serveFile(request: HttpRequest, slug: string, root: string): Promise<HttpResponse> {
	const file = await readSiteFile(root, slug, request.params["*"] ?? "");
	if (file === undefined) return NOT_FOUND;
	const { name, bytes } = file;
	const mime = mimeOf(name);
	// Checked again on the way out: a file put into the folder by hand passed no save.
	if (isScanned(mime) && scanForSecrets(bytes.toString("utf8")).length > 0) return NOT_FOUND;
	const headers = siteHeaders(request.framer);
	if (mime.startsWith("text/html")) return { kind: "html", body: bytes.toString("utf8"), headers };
	return {
		kind: "bytes",
		mime,
		size: bytes.length,
		ranges: true,
		inline: true,
		download: name,
		read: async (offset, length) => bytes.subarray(offset, offset + length),
		headers,
	};
}

const NOT_FOUND: HttpResponse = { kind: "error", status: 404 };
