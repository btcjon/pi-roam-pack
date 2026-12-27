import type {
	ActivityEntryValue,
	AssetValue,
	NodeEdgeValue,
	NodeTypeValue,
	ProjectModeUndoValue,
	ProjectModeValue,
	ProjectThoughtValue,
	PulseActivityEntryValue,
	RestoreProjectModeResultValue,
	SetProjectModeResultValue,
	ThoughtKindValue,
	WorkItemValue,
	WorkProjectValue,
	ZoneValue,
} from "./contract.ts";
import { isClient, isLocked, isOpen, MAX_PINS, mustFitUnder, normalizeAssets, normalizeEdges, placeOf, resolveNodes, stricter } from "./nodes.ts";

export function stripUndefinedDeep<T>(value: T): T {
	if (Array.isArray(value)) {
		return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
	}
	if (value && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			if (v !== undefined) out[k] = stripUndefinedDeep(v);
		}
		return out as T;
	}
	return value;
}

/**
 * Migrates stored WorkItem lists from v1 or v2 to v3 (adds optional `project` slug).
 * Pure and total: preserves every existing item and field without throwing on odd rows.
 */
export function migrateWorkItems(old: unknown): WorkItemValue[] {
	if (!Array.isArray(old)) return [];
	const out: WorkItemValue[] = [];
	for (const raw of old) {
		if (!raw || typeof raw !== "object") continue;
		const cleaned = stripUndefinedDeep(raw as Record<string, unknown>);
		if (typeof cleaned.id !== "string" || !cleaned.id.trim()) continue;
		if (typeof cleaned.title !== "string" || !cleaned.title.trim()) continue;
		const item = cleaned as unknown as WorkItemValue;
		if (typeof item.project === "string") {
			const trimmed = item.project.trim();
			if (trimmed) {
				out.push({ ...item, project: trimmed });
			} else {
				const { project: _dropped, ...rest } = item;
				out.push(rest as WorkItemValue);
			}
		} else {
			const { project: _dropped, ...rest } = item as WorkItemValue & { project?: unknown };
			out.push(rest as WorkItemValue);
		}
	}
	return out;
}

const VALID_THOUGHT_KINDS = new Set<string>(["thought", "decision", "taste", "intention"]);

export function normalizeLinks(links: unknown, selfSlug?: string): string[] | undefined {
	if (!Array.isArray(links)) return undefined;
	const seen = new Set<string>();
	const self = selfSlug ? selfSlug.trim().toLowerCase() : undefined;
	const out: string[] = [];
	for (const raw of links) {
		if (typeof raw !== "string") continue;
		const slug = raw.trim().toLowerCase();
		if (!slug || slug === self || seen.has(slug)) continue;
		seen.add(slug);
		out.push(slug.slice(0, 80));
	}
	return out.length > 0 ? out : undefined;
}

export function normalizeThoughts(thoughts: unknown): ProjectThoughtValue[] | undefined {
	if (!Array.isArray(thoughts)) return undefined;
	const out: ProjectThoughtValue[] = [];
	for (const raw of thoughts) {
		if (!raw || typeof raw !== "object") continue;
		const rec = raw as Record<string, unknown>;
		if (typeof rec.id !== "string" || !rec.id.trim()) continue;
		if (typeof rec.text !== "string" || !rec.text.trim()) continue;
		if (typeof rec.at !== "string" || !rec.at.trim()) continue;
		const kindRaw = typeof rec.kind === "string" ? rec.kind.trim().toLowerCase() : "thought";
		const kind: ThoughtKindValue = VALID_THOUGHT_KINDS.has(kindRaw)
			? (kindRaw as ThoughtKindValue)
			: "thought";
		out.push({
			id: rec.id.trim().slice(0, 80),
			text: rec.text.trim().slice(0, 600),
			kind,
			at: rec.at.trim(),
		});
	}
	return out.length > 0 ? out : undefined;
}

/**
 * Migrates stored WorkProject lists from v1 (no `links`, `thoughts`) v2 (no place in the Brain) or v3 (no `assets`) to v4.
 * Pure and total: preserves every existing project record without throwing on odd rows.
 */
export function migrateWorkProjects(old: unknown): WorkProjectValue[] {
	if (!Array.isArray(old)) return [];
	const out: WorkProjectValue[] = [];
	for (const raw of old) {
		if (!raw || typeof raw !== "object") continue;
		const cleaned = stripUndefinedDeep(raw as Record<string, unknown>);
		if (typeof cleaned.slug !== "string" || !cleaned.slug.trim()) continue;
		if (typeof cleaned.name !== "string" || !cleaned.name.trim()) continue;
		const slug = cleaned.slug.trim().toLowerCase();
		const modeRaw = typeof cleaned.mode === "string" ? cleaned.mode.trim().toLowerCase() : "parked";
		const mode: ProjectModeValue =
			modeRaw === "focus" || modeRaw === "moving" || modeRaw === "parked" ? modeRaw : "parked";
		const isPrivate = cleaned.private === true;
		const links = isPrivate ? undefined : normalizeLinks(cleaned.links, slug);
		const thoughts = isPrivate ? undefined : normalizeThoughts(cleaned.thoughts);
		out.push(
			sanitizeProject(
				stripUndefinedDeep({
					slug: slug.slice(0, 80),
					name: cleaned.name.trim().slice(0, 120),
					mode,
					lastResult: isPrivate || typeof cleaned.lastResult !== "string" ? "" : cleaned.lastResult.slice(0, 600),
					nextStep: isPrivate || typeof cleaned.nextStep !== "string" ? "" : cleaned.nextStep.slice(0, 600),
					needsJon: isPrivate || typeof cleaned.needsJon !== "string" ? "" : cleaned.needsJon.slice(0, 300),
					private: isPrivate,
					...(links ? { links } : {}),
					...(thoughts ? { thoughts } : {}),
					...placeOf(cleaned, slug),
					assets: normalizeAssets(cleaned.assets),
					updatedAt: typeof cleaned.updatedAt === "string" && cleaned.updatedAt.trim()
						? cleaned.updatedAt.trim()
						: new Date(0).toISOString(),
				}),
			),
		);
	}
	return enforceSingleFocus(out);
}

export function normalizeSlug(raw: string): string {
	const slug = raw.trim().toLowerCase();
	if (!slug) throw new Error("Project slug is required.");
	return slug;
}

export function sanitizeProject(project: WorkProjectValue): WorkProjectValue {
	const { edges, ...place } = placeOf(project, project.slug);
	if (isLocked({ ...project, ...place })) {
		return {
			slug: project.slug,
			name: project.name,
			mode: project.mode,
			lastResult: "",
			nextStep: "",
			needsJon: "",
			private: true,
			...place,
			updatedAt: project.updatedAt,
		};
	}
	const links = normalizeLinks(project.links, project.slug);
	const thoughts = normalizeThoughts(project.thoughts);
	const assets = normalizeAssets(project.assets);
	return stripUndefinedDeep({
		slug: project.slug,
		name: project.name,
		mode: project.mode,
		lastResult: project.lastResult,
		nextStep: project.nextStep,
		needsJon: project.needsJon,
		private: false,
		...(links ? { links } : {}),
		...(thoughts ? { thoughts } : {}),
		...place,
		...(edges ? { edges } : {}),
		...(assets ? { assets } : {}),
		updatedAt: project.updatedAt,
	});
}

/** Guarantees at most one project is in `focus`; any extra focused projects become `moving`. */
export function enforceSingleFocus(
	projects: readonly WorkProjectValue[],
	preferredFocusSlug?: string,
): WorkProjectValue[] {
	let keptFocus: string | undefined;
	if (preferredFocusSlug && projects.some((p) => p.slug === preferredFocusSlug && p.mode === "focus")) {
		keptFocus = preferredFocusSlug;
	}
	return projects.map((p) => {
		const clean = sanitizeProject(p);
		if (clean.mode !== "focus") return clean;
		if (keptFocus === undefined) {
			keptFocus = clean.slug;
			return clean;
		}
		if (clean.slug === keptFocus) return clean;
		return { ...clean, mode: "moving" };
	});
}

export type UpsertProjectInput = {
	readonly slug: string;
	readonly name: string;
	readonly mode?: ProjectModeValue;
	readonly lastResult?: string;
	readonly nextStep?: string;
	readonly needsJon?: string;
	readonly private?: boolean;
	readonly links?: readonly string[];
	readonly nodeType?: NodeTypeValue;
	/** "" takes it out from under its parent. */
	readonly parent?: string;
	readonly zone?: ZoneValue;
	readonly edges?: readonly NodeEdgeValue[];
	readonly pinned?: boolean;
	/** Replaces the whole list; [] empties it. */
	readonly assets?: readonly AssetValue[];
	readonly updatedAt?: string;
};

function sameStringArray(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
	if (!a && !b) return true;
	if (!a || !b || a.length !== b.length) return false;
	return a.every((v, i) => v === b[i]);
}

function sameThoughts(a: readonly ProjectThoughtValue[] | undefined, b: readonly ProjectThoughtValue[] | undefined): boolean {
	if (!a && !b) return true;
	if (!a || !b || a.length !== b.length) return false;
	return a.every((v, i) => v.id === b[i].id && v.text === b[i].text && v.kind === b[i].kind && v.at === b[i].at);
}

function sameProjectContent(a: WorkProjectValue, b: WorkProjectValue): boolean {
	return (
		a.slug === b.slug &&
		a.name === b.name &&
		a.mode === b.mode &&
		a.lastResult === b.lastResult &&
		a.nextStep === b.nextStep &&
		a.needsJon === b.needsJon &&
		a.private === b.private &&
		sameStringArray(a.links, b.links) &&
		a.nodeType === b.nodeType &&
		a.parent === b.parent &&
		a.zone === b.zone &&
		a.pinned === b.pinned &&
		JSON.stringify(a.edges ?? []) === JSON.stringify(b.edges ?? []) &&
		JSON.stringify(a.assets ?? []) === JSON.stringify(b.assets ?? []) &&
		sameThoughts(a.thoughts, b.thoughts)
	);
}

/** `card` at the place another has in the Brain, with its assets. */
const inPlaceOf = (card: WorkProjectValue, { nodeType, parent, zone, edges, pinned, assets }: WorkProjectValue): WorkProjectValue =>
	({ ...card, nodeType, parent, zone, edges, pinned, assets }) as WorkProjectValue;

export function applyUpsertProject(
	prev: readonly WorkProjectValue[],
	input: UpsertProjectInput,
	nowIso: string,
): { next: WorkProjectValue[]; project: WorkProjectValue; changed: boolean } {
	const slug = normalizeSlug(input.slug);
	const name = input.name.trim();
	if (!name) throw new Error("Project name is required.");

	const existing = prev.find((p) => p.slug === slug);
	const isPrivate = input.private ?? existing?.private ?? false;
	const mode: ProjectModeValue = input.mode ?? existing?.mode ?? "parked";
	const links = isPrivate
		? undefined
		: input.links !== undefined
			? normalizeLinks(input.links, slug)
			: normalizeLinks(existing?.links, slug);
	const thoughts = isPrivate ? undefined : normalizeThoughts(existing?.thoughts);

	const parent = input.parent === undefined ? existing?.parent : input.parent.trim().toLowerCase() || undefined;
	if (parent !== undefined && parent !== existing?.parent) mustFitUnder(slug, parent, prev);
	const pinned = input.pinned ?? existing?.pinned ?? false;
	if (pinned && existing?.pinned !== true) mustHavePinLeft(prev);

	const candidate: WorkProjectValue = sanitizeProject(
		stripUndefinedDeep({
			slug,
			name,
			mode,
			lastResult: isPrivate ? "" : (input.lastResult !== undefined ? input.lastResult.trim() : (existing?.lastResult ?? "")),
			nextStep: isPrivate ? "" : (input.nextStep !== undefined ? input.nextStep.trim() : (existing?.nextStep ?? "")),
			needsJon: isPrivate ? "" : (input.needsJon !== undefined ? input.needsJon.trim() : (existing?.needsJon ?? "")),
			private: isPrivate,
			...(links ? { links } : {}),
			...(thoughts ? { thoughts } : {}),
			nodeType: input.nodeType ?? existing?.nodeType,
			parent,
			zone: input.zone ?? existing?.zone,
			edges: input.edges === undefined ? existing?.edges : normalizeEdges(input.edges, slug),
			pinned: pinned || undefined,
			assets: normalizeAssets(input.assets ?? existing?.assets),
			updatedAt: input.updatedAt?.trim() || existing?.updatedAt || nowIso,
		}),
	);

	if (existing && sameProjectContent(existing, candidate)) {
		const requestedTime = input.updatedAt?.trim();
		if (!requestedTime || requestedTime === existing.updatedAt) {
			return { next: enforceSingleFocus(prev), project: sanitizeProject(existing), changed: false };
		}
	}

	const nextProject: WorkProjectValue = {
		...candidate,
		// Putting a card somewhere else in the Brain, or saying where its things are, is no work on it: it stays as old as it is.
		updatedAt: input.updatedAt?.trim() || (existing && sameProjectContent(inPlaceOf(existing, candidate), candidate) ? existing.updatedAt : nowIso),
	};

	const replaced = existing
		? prev.map((p) => (p.slug === slug ? nextProject : sanitizeProject(p)))
		: [...prev.map(sanitizeProject), nextProject];

	const withSingleFocus = replaced.map((p) => {
		if (nextProject.mode === "focus" && p.slug !== slug && p.mode === "focus") {
			return { ...p, mode: "moving" as const };
		}
		return p;
	});

	const normalized = enforceSingleFocus(withSingleFocus, nextProject.mode === "focus" ? slug : undefined);
	const saved = normalized.find((p) => p.slug === slug)!;
	return { next: normalized, project: saved, changed: true };
}

function mustHavePinLeft(projects: readonly WorkProjectValue[]): void {
	if (projects.filter((each) => each.pinned === true).length >= MAX_PINS) throw new Error(`At most ${MAX_PINS} pins: unpin one first.`);
}

/** Pins a node or takes its pin off. Its card stays as old as it is. */
export function applySetPinned(prev: readonly WorkProjectValue[], slugRaw: string, pinned: boolean): WorkProjectValue[] {
	const slug = normalizeSlug(slugRaw);
	const target = prev.find((each) => each.slug === slug);
	if (target === undefined) throw new Error(`Project not found: ${slug}`);
	if (pinned && target.pinned !== true) mustHavePinLeft(prev);
	return prev.map((each) => {
		if (each.slug !== slug) return sanitizeProject(each);
		const { pinned: _before, ...rest } = each;
		return sanitizeProject(pinned ? { ...rest, pinned } : rest);
	});
}

/**
 * Puts a node under a realm or an area, or ("") under nothing. Its card stays as old as it is. The zone follows the
 * place: one it had only from its old place goes, a private place gives its own, to what is below it too. A zone of the
 * node's own that is stricter than its old place, or a client's, stays: moving alone never opens it.
 */
export function applySetParent(prev: readonly WorkProjectValue[], slugRaw: string, parentRaw: string): WorkProjectValue[] {
	const slug = normalizeSlug(slugRaw);
	const parent = parentRaw.trim().toLowerCase();
	const now = new Map(resolveNodes(prev).map((each) => [each.slug, each]));
	const node = now.get(slug);
	if (node === undefined) throw new Error(`Project not found: ${slug}`);
	/** What a node takes from standing under `each`. */
	const gives = (each: WorkProjectValue | undefined): ZoneValue => (each === undefined ? "work" : each.private && isOpen(each.zone) ? "personal" : (each.zone ?? "work"));
	const place = now.get(parent);
	if (parent !== "") {
		mustFitUnder(slug, parent, prev);
		if (place?.nodeType !== "realm" && place?.nodeType !== "area") throw new Error(`${parent} is no realm or area.`);
		if (isClient(place.zone)) throw new Error(`${parent} is a client's: what goes there would lose its card.`);
	}
	if ((node.parent ?? "") === parent) return prev.map(sanitizeProject);
	const zone = node.zone ?? "work";
	const target = gives(place);
	// Out from under everything is no place that says who may see it.
	const came = node.parent !== undefined && place !== undefined && zone === gives(now.get(node.parent));
	const own = came ? target : stricter(zone, target);
	const below = new Set([slug]);
	for (const at of below) for (const each of prev) if (each.parent === at) below.add(each.slug);
	return prev.map((each) => {
		if (each.slug === slug) {
			const { parent: _parent, zone: _zone, ...rest } = each;
			return sanitizeProject({ ...rest, ...(parent === "" ? {} : { parent }), ...(isOpen(own) ? {} : { zone: own }) });
		}
		return sanitizeProject(!isOpen(own) && !isClient(own) && below.has(each.slug) && each.zone !== undefined && isOpen(each.zone) ? { ...each, zone: own } : each);
	});
}

export function applySetProjectMode(
	prev: readonly WorkProjectValue[],
	slugRaw: string,
	mode: ProjectModeValue,
	_nowIso?: string,
): { next: WorkProjectValue[]; result: SetProjectModeResultValue } {
	const slug = normalizeSlug(slugRaw);
	const target = prev.find((p) => p.slug === slug);
	if (!target) throw new Error(`Project not found: ${slug}`);

	const undo: ProjectModeUndoValue = {
		slug: target.slug,
		mode: target.mode,
		updatedAt: target.updatedAt,
	};

	const previousFocus = mode === "focus" ? prev.find((p) => p.mode === "focus" && p.slug !== slug) : undefined;
	if (previousFocus) {
		undo.demotedFocusSlug = previousFocus.slug;
		undo.demotedUpdatedAt = previousFocus.updatedAt;
	}

	if (target.mode === mode && !previousFocus) {
		const normalized = enforceSingleFocus(prev, mode === "focus" ? slug : undefined);
		const saved = sanitizeProject(normalized.find((p) => p.slug === slug)!);
		return {
			next: normalized,
			result: { project: saved, undo },
		};
	}

	const nextRaw = prev.map((p) => {
		if (p.slug === slug) {
			return sanitizeProject({ ...p, mode });
		}
		if (previousFocus && p.slug === previousFocus.slug) {
			return sanitizeProject({ ...p, mode: "moving" });
		}
		return sanitizeProject(p);
	});

	const next = enforceSingleFocus(nextRaw, mode === "focus" ? slug : undefined);
	const saved = next.find((p) => p.slug === slug)!;
	const demotedFocus = previousFocus ? next.find((p) => p.slug === previousFocus.slug) : undefined;

	return {
		next,
		result: stripUndefinedDeep({
			project: saved,
			...(demotedFocus ? { demotedFocus } : {}),
			undo,
		}),
	};
}

export function applyUndoProjectMode(
	prev: readonly WorkProjectValue[],
	undo: ProjectModeUndoValue,
	_nowIso?: string,
): { next: WorkProjectValue[]; result: RestoreProjectModeResultValue } {
	const slug = normalizeSlug(undo.slug);
	const target = prev.find((p) => p.slug === slug);
	if (!target) throw new Error(`Project not found: ${slug}`);

	const restoreSlug = undo.demotedFocusSlug ? normalizeSlug(undo.demotedFocusSlug) : undefined;
	const hasRestoreFocus = Boolean(restoreSlug && restoreSlug !== slug && prev.some((p) => p.slug === restoreSlug));

	const preferredFocus = hasRestoreFocus ? restoreSlug : undo.mode === "focus" ? slug : undefined;

	const nextRaw = prev.map((p) => {
		if (p.slug === slug) {
			return sanitizeProject({
				...p,
				mode: undo.mode,
			});
		}
		if (hasRestoreFocus && p.slug === restoreSlug) {
			return sanitizeProject({
				...p,
				mode: "focus",
			});
		}
		if (preferredFocus && p.slug !== preferredFocus && p.mode === "focus") {
			return sanitizeProject({ ...p, mode: "moving" });
		}
		return sanitizeProject(p);
	});

	const next = enforceSingleFocus(nextRaw, preferredFocus);
	const saved = next.find((p) => p.slug === slug)!;
	const restoredFocus = hasRestoreFocus ? next.find((p) => p.slug === restoreSlug) : undefined;

	return {
		next,
		result: stripUndefinedDeep({
			project: saved,
			...(restoredFocus ? { restoredFocus } : {}),
		}),
	};
}

const PRIVATE_SLUGS = new Set(["private-client"]);

const DEFAULT_MODES: Readonly<Record<string, ProjectModeValue>> = {
	edgepilot: "focus",
	"pi-roam": "moving",
	"nc-land": "moving",
	"young-official": "moving",
};

function cleanCardField(value: string, max: number): string {
	const trimmed = value.replace(/\s+/g, " ").trim();
	if (/^unknown\.?$/i.test(trimmed)) return "";
	return trimmed.slice(0, max);
}

function extractBullet(markdown: string, labelPattern: string): string {
	const re = new RegExp(`^-\\s+\\*\\*(?:${labelPattern})(?:\\s*\\([^)]*\\))?:\\*\\*\\s*(.+)$`, "im");
	const m = re.exec(markdown);
	return m ? m[1].trim() : "";
}

/** Parses one `~/.config/pi/projects/<slug>.md` card into a normalized `WorkProjectValue`. */
export function parseProjectCard(
	slugRaw: string,
	markdown: string,
	fallbackUpdatedAt: string,
): WorkProjectValue {
	const slug = normalizeSlug(slugRaw);
	const headingMatch = /^#\s+(.+)$/m.exec(markdown);
	const name = (headingMatch ? headingMatch[1].trim() : slug).slice(0, 120);
	const isPrivate = PRIVATE_SLUGS.has(slug);

	const checkedOn = extractBullet(markdown, "Checked on");
	const updatedAt = /^\d{4}-\d{2}-\d{2}$/.test(checkedOn)
		? `${checkedOn}T00:00:00.000Z`
		: fallbackUpdatedAt;

	const mode: ProjectModeValue = isPrivate ? "parked" : (DEFAULT_MODES[slug] ?? "parked");

	if (isPrivate) {
		return {
			slug,
			name,
			mode,
			lastResult: "",
			nextStep: "",
			needsJon: "",
			private: true,
			updatedAt,
		};
	}

	return {
		slug,
		name,
		mode,
		lastResult: cleanCardField(extractBullet(markdown, "State|Last result"), 600),
		nextStep: cleanCardField(extractBullet(markdown, "Next step"), 600),
		needsJon: cleanCardField(extractBullet(markdown, "Needs Owner"), 300),
		private: false,
		updatedAt,
	};
}

/** Plans an idempotent import of parsed cards into an existing project list. */
export function planProjectImport(
	existing: readonly WorkProjectValue[],
	incoming: readonly WorkProjectValue[],
	nowIso: string,
): { projects: WorkProjectValue[]; added: string[]; updated: string[]; unchanged: string[] } {
	let current = enforceSingleFocus(existing);
	const added: string[] = [];
	const updated: string[] = [];
	const unchanged: string[] = [];

	const sorted = [...incoming].sort((a, b) => a.slug.localeCompare(b.slug));
	for (const card of sorted) {
		const had = current.some((p) => p.slug === card.slug);
		const res = applyUpsertProject(current, card, nowIso);
		current = res.next;
		if (!had) added.push(card.slug);
		else if (res.changed) updated.push(card.slug);
		else unchanged.push(card.slug);
	}

	return { projects: current, added, updated, unchanged };
}

export type AddThoughtInput = {
	readonly slug: string;
	readonly text: string;
	readonly kind?: ThoughtKindValue;
	readonly links?: readonly string[];
};

const MAX_THOUGHTS_PER_PROJECT = 100;

export function applyAddThought(
	prev: readonly WorkProjectValue[],
	input: AddThoughtInput,
	nowIso: string,
	thoughtId: string,
): { next: WorkProjectValue[]; project: WorkProjectValue; thought: ProjectThoughtValue } {
	const slug = normalizeSlug(input.slug);
	const target = prev.find((p) => p.slug === slug);
	if (!target) throw new Error(`Project not found: ${slug}`);
	if (target.private) throw new Error(`Cannot add thoughts to private project: ${slug}`);

	const text = input.text.trim().slice(0, 600);
	if (!text) throw new Error("Thought text is required.");

	const kind: ThoughtKindValue = input.kind ?? "thought";
	const thought: ProjectThoughtValue = {
		id: thoughtId.trim().slice(0, 80),
		text,
		kind,
		at: nowIso,
	};

	const mergedLinks = input.links !== undefined
		? normalizeLinks([...(target.links ?? []), ...input.links], slug)
		: normalizeLinks(target.links, slug);

	const nextThoughts = [thought, ...(target.thoughts ?? [])].slice(0, MAX_THOUGHTS_PER_PROJECT);
	const updated = sanitizeProject(
		stripUndefinedDeep({
			...target,
			...(mergedLinks ? { links: mergedLinks } : {}),
			thoughts: nextThoughts,
			updatedAt: nowIso,
		}),
	);

	const next = prev.map((p) => (p.slug === slug ? updated : sanitizeProject(p)));
	return { next, project: updated, thought };
}

/**
 * Converts stored board activity entries into pulse timeline entries with resolved project slugs.
 */
export function buildPulseActivity(
	entries: readonly ActivityEntryValue[],
	items: readonly WorkItemValue[],
	limit = 50,
): PulseActivityEntryValue[] {
	const itemProject = new Map<string, string>();
	for (const it of items) {
		if (it.project && it.project.trim()) {
			itemProject.set(it.id, it.project.trim().toLowerCase());
		}
	}
	const capped = Math.max(1, Math.min(200, Math.floor(limit)));
	const sorted = [...entries].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
	return sorted.slice(0, capped).map((e) => {
		const isProjectEntry = e.itemId.startsWith("project:");
		const project = isProjectEntry
			? e.itemId.slice("project:".length).trim().toLowerCase() || undefined
			: itemProject.get(e.itemId);
		return stripUndefinedDeep({
			id: e.id,
			...(project ? { project } : {}),
			...(!isProjectEntry ? { itemId: e.itemId } : {}),
			action: e.action,
			by: e.by,
			summary: e.detail.slice(0, 400),
			at: e.at,
		});
	});
}

/**
 * Best-effort match of a Pi Roam session (and optional parent workspace) name to a non-private project slug.
 */
export function matchSessionProject(
	sessionName: string,
	parentName: string | undefined,
	projects: readonly WorkProjectValue[],
): string | undefined {
	const candidates = [sessionName, parentName ?? ""].map((s) => s.toLowerCase()).filter(Boolean);
	if (candidates.length === 0) return undefined;

	// Prefer exact slug or full name match first, then substring match for slugs >= 4 chars.
	// A chat belongs to a project: "Work" or a person's name in its title says nothing.
	const nonPrivate = projects.filter((p) => !p.private && (p.nodeType ?? "project") === "project");
	for (const p of nonPrivate) {
		const slug = p.slug.toLowerCase();
		const name = p.name.toLowerCase();
		for (const c of candidates) {
			if (c === slug || c === name) return p.slug;
		}
	}
	for (const p of nonPrivate) {
		const slug = p.slug.toLowerCase();
		const spaced = slug.replace(/-/g, " ");
		const name = p.name.toLowerCase();
		for (const c of candidates) {
			if (slug.length >= 4 && (c.includes(slug) || c.includes(spaced))) return p.slug;
			if (name.length >= 4 && c.includes(name)) return p.slug;
		}
	}
	return undefined;
}

/** Whether a session works, from how its row in its place stands (`ChildRow`'s `presence`: its summary holds its runs). */
export function sessionState(presence: unknown): "working" | "idle" {
	const { attention, summary } = (presence ?? {}) as {
		readonly attention?: unknown;
		readonly summary?: { readonly run?: unknown; readonly busy?: unknown } | null;
	};
	return attention === "working" || summary?.run === "busy" || Number(summary?.busy ?? 0) > 0 ? "working" : "idle";
}
