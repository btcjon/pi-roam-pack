// The Brain's nodes: what a project may say about its place (kind, parent, zone, typed edges, pin), and what of the
// board the work lens lets through. Pure, for the server and plain node tests. The server alone applies the lens: what
// it hides never leaves for the page or an agent that asked for "work".

import type {
	AssetValue,
	BolderIdeaValue,
	EdgeKindValue,
	LensValue,
	NodeEdgeValue,
	NodeTypeValue,
	PulseActivityEntryValue,
	WorkItemValue,
	WorkProjectValue,
	WorkViewValue,
	ZoneValue,
} from "./contract.ts";

export const MAX_PINS = 7;

/** From open to strict: of two zones a node gets from above, the stricter counts. */
const ZONES: readonly ZoneValue[] = ["public", "work", "personal", "faith", "client:private", "vault"];
const NODE_TYPES: readonly NodeTypeValue[] = ["realm", "area", "project", "person", "meeting", "decision", "idea", "faith"];
const EDGE_KINDS: readonly EdgeKindValue[] = ["contains", "depends_on", "related_to", "inspired_by", "participates_in"];

/** Clients whose card is always locked, whatever a caller says. */
const CLIENTS: Readonly<Record<string, ZoneValue>> = { private-client: "client:private" };
export const isClient = (zone: ZoneValue | undefined) => zone?.startsWith("client:") === true;

/** What the work lens shows. */
export const isOpen = (zone: ZoneValue | undefined) => zone === undefined || zone === "work" || zone === "public";
export const stricter = (a: ZoneValue, b: ZoneValue): ZoneValue => (ZONES.indexOf(b) > ZONES.indexOf(a) ? b : a);

const ASSET_KINDS: readonly AssetValue["kind"][] = ["notion", "repo", "live", "card", "file", "note"];
export const MAX_ASSETS = 20;

type Placed = Pick<WorkProjectValue, "nodeType" | "parent" | "zone" | "edges" | "pinned">;

const slugOf = (raw: unknown) => (typeof raw === "string" ? raw.trim().toLowerCase().slice(0, 80) : "");

export function normalizeEdges(edges: unknown, self: string): NodeEdgeValue[] | undefined {
	if (!Array.isArray(edges)) return undefined;
	const out = new Map<string, NodeEdgeValue>();
	for (const raw of edges as readonly Partial<NodeEdgeValue>[]) {
		const to = slugOf(raw?.to);
		const kind = EDGE_KINDS.find((each) => each === raw?.kind);
		if (to === "" || to === self || kind === undefined) continue;
		const note = typeof raw.note === "string" ? raw.note.trim().slice(0, 200) : "";
		out.set(`${kind} ${to}`, { to, kind, ...(note === "" ? {} : { note }) });
	}
	return out.size === 0 ? undefined : [...out.values()];
}

/** A node's assets, cleaned: each target once, and nothing for none. */
export function normalizeAssets(assets: unknown): AssetValue[] | undefined {
	if (!Array.isArray(assets)) return undefined;
	const out = new Map<string, AssetValue>();
	for (const raw of assets as readonly Partial<AssetValue>[]) {
		const label = typeof raw?.label === "string" ? raw.label.trim().slice(0, 120) : "";
		const target = typeof raw?.target === "string" ? raw.target.trim() : "";
		if (label === "" || target === "" || target.length > 1000 || out.has(target)) continue;
		out.set(target, { label, kind: ASSET_KINDS.find((each) => each === raw.kind) ?? "note", target });
	}
	return out.size === 0 ? undefined : [...out.values()].slice(0, MAX_ASSETS);
}

/** A row's place in the Brain, cleaned; nothing where it says nothing. A zone nobody knows is the strictest. */
export function placeOf(row: Readonly<Record<string, unknown>>, slug: string): Placed {
	const nodeType = NODE_TYPES.find((each) => each === row.nodeType);
	const parent = slugOf(row.parent);
	const zone = CLIENTS[slug] ?? (typeof row.zone === "string" ? (ZONES.find((each) => each === row.zone) ?? "vault") : undefined);
	const edges = normalizeEdges(row.edges, slug);
	return {
		...(nodeType === undefined ? {} : { nodeType }),
		...(parent === "" || parent === slug ? {} : { parent }),
		...(zone === undefined ? {} : { zone }),
		...(edges === undefined ? {} : { edges }),
		...(row.pinned === true ? { pinned: true } : {}),
	};
}

/** Whether a card is locked by itself: marked so, or a client's. */
export const isLocked = (row: Pick<WorkProjectValue, "slug" | "private" | "zone">): boolean =>
	row.private || CLIENTS[row.slug] !== undefined || isClient(row.zone);

/** Refuses a parent that isn't there or that would put a node under itself. */
export function mustFitUnder(slug: string, parent: string, projects: readonly WorkProjectValue[]): void {
	const by = new Map(projects.map((each) => [each.slug, each]));
	if (!by.has(parent)) throw new Error(`Parent not found: ${parent}. Add it first.`);
	const seen = new Set<string>();
	for (let at: string | undefined = parent; at !== undefined && !seen.has(at); at = by.get(at)?.parent) {
		if (at === slug) throw new Error(`${slug} can't be under ${parent}, which is under ${slug}.`);
		seen.add(at);
	}
}

/** Stored rows as readers get them: every one says its kind and its zone, and a client's card is redacted. */
export function resolveNodes(stored: readonly WorkProjectValue[]): WorkProjectValue[] {
	const by = new Map(stored.map((each) => [each.slug, each]));
	const above = new Map(stored.map((each) => [each.slug, each.parent === undefined ? [] : [each.parent]]));
	for (const { slug, edges } of stored) for (const { to, kind } of edges ?? []) if (kind === "contains") above.get(to)?.push(slug);

	/** Its own zone, else the strictest from the nearest above that say one, else "work". */
	const zoneOf = (node: WorkProjectValue): ZoneValue => {
		const said: ZoneValue[] = [];
		const seen = new Set<string>();
		const walk = (slug: string) => {
			const each = by.get(slug);
			if (each === undefined || seen.has(slug)) return;
			seen.add(slug);
			// Under a locked card that says no zone, nothing is taken for work.
			const own = each.zone ?? (each.nodeType === "faith" ? "faith" : each.private && slug !== node.slug ? "personal" : undefined);
			if (own !== undefined) said.push(own);
			else for (const next of above.get(slug) ?? []) walk(next);
		};
		walk(node.slug);
		return said.reduce<ZoneValue | undefined>((a, b) => (a === undefined || ZONES.indexOf(b) > ZONES.indexOf(a) ? b : a), undefined) ?? "work";
	};
	return stored.map((node) => {
		const zone = zoneOf(node);
		const whole: WorkProjectValue = { ...node, nodeType: node.nodeType ?? "project", zone };
		if (!isLocked(whole)) return whole;
		const { links: _links, thoughts: _thoughts, edges: _edges, assets: _assets, ...rest } = whole;
		return { ...rest, private: true, lastResult: "", nextStep: "", needsJon: "" };
	});
}

/* ---------------------------------- The lens --------------------------------- */

const escaped = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

/** Whether a text names one of `hidden`. A realm's or an area's name is an everyday word: only its slug counts. */
export function naming(hidden: readonly WorkProjectValue[]): (...texts: readonly (string | undefined)[]) => boolean {
	const parts = hidden.flatMap(({ slug, name, nodeType, private: locked }) => {
		const names = nodeType === "realm" || nodeType === "area" ? [slug] : [slug, slug.replaceAll("-", " "), name];
		return names.map((each) => (locked ? escaped(each) : String.raw`(?<![\p{L}\p{N}])${escaped(each)}(?![\p{L}\p{N}])`));
	});
	if (parts.length === 0) return () => false;
	const any = new RegExp(parts.join("|"), "iu");
	return (...texts) => texts.some((text) => text !== undefined && any.test(text));
}

/** An address as words, so that a name in it is found: "Grandma-Ruth" and "Grandma%20Ruth" as "Grandma Ruth". */
function wordsIn(target: string): string {
	let text = target;
	try {
		text = decodeURIComponent(target);
	} catch {
		// Not an encoded one: as it is written.
	}
	return text.replaceAll(/[^\p{L}\p{N}]+/gu, " ");
}

/** What a lens lets through of a board whose nodes are resolved (`resolveNodes`). */
export function lensOf(lens: LensValue, projects: readonly WorkProjectValue[]) {
	const open = (node: WorkProjectValue) => lens === "all" || (!node.private && (node.zone === "work" || node.zone === "public"));
	const shut = projects.filter((node) => !open(node));
	const says = naming(shut);
	const shown = projects.filter((node) => open(node) && !says(node.name));
	const slugs = new Set(shown.map(({ slug }) => slug));

	const node = (each: WorkProjectValue): WorkProjectValue => {
		const { parent, links, edges, thoughts, assets, ...rest } = each;
		const text = (words: string) => (says(words) ? "" : words);
		return {
			...rest,
			lastResult: text(each.lastResult),
			nextStep: text(each.nextStep),
			needsJon: text(each.needsJon),
			...(parent !== undefined && slugs.has(parent) ? { parent } : {}),
			...(links === undefined ? {} : { links: links.filter((slug) => slugs.has(slug)) }),
			...(edges === undefined ? {} : { edges: edges.filter(({ to, note }) => slugs.has(to) && !says(note)) }),
			...(thoughts === undefined ? {} : { thoughts: thoughts.filter((thought) => !says(thought.text)) }),
			...(assets === undefined ? {} : { assets: assets.filter(({ label, target }) => !says(label, target, wordsIn(target))) }),
		};
	};
	/** Whether something filed under `project` (none: under nothing) may show. */
	const filed = (project: string | undefined) => project === undefined || slugs.has(project);
	const item = (each: WorkItemValue) =>
		filed(each.project) &&
		!says(each.title, each.wish, each.worksWhen, each.stretch, each.verdict?.summary, ...(each.verdict?.findings ?? []), each.proof.note);
	const all = lens === "all";
	return {
		projects: all ? projects : shown.map(node),
		items: (items: readonly WorkItemValue[]) => (all ? items : items.filter(item)),
		ideas: (ideas: readonly BolderIdeaValue[]) => (all ? ideas : ideas.filter(({ idea }) => !says(idea))),
		/** `items`: every item, to know those the lens hides. */
		activity(entries: readonly PulseActivityEntryValue[], items: readonly WorkItemValue[]) {
			if (all) return entries;
			const seen = new Set(items.filter(item).map(({ id }) => id));
			return entries.filter((entry) => filed(entry.project) && (entry.itemId === undefined || seen.has(entry.itemId)) && !says(entry.summary));
		},
		/** A chat shows in the work lens only when it is known to belong to a project that does. */
		session: (project: string | undefined, ...names: readonly (string | undefined)[]) =>
			all || (project !== undefined && slugs.has(project) && !says(...names)),
		says,
	};
}

export function workView(projects: readonly WorkProjectValue[], items: readonly WorkItemValue[], ideas: readonly BolderIdeaValue[]): WorkViewValue {
	const lens = lensOf("work", projects);
	return { projects: [...lens.projects], items: [...lens.items(items)], ideas: [...lens.ideas(ideas)] };
}
