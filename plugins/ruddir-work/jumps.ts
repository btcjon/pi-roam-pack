// Ghost jumps: connections the node in the middle of the Brain could have and hasn't, worked out from the board's own
// words and edges. Pure, for the server and plain node tests. Privacy comes first: every node is put through the lens and
// every locked one is taken out before anything is compared, so no score or reason is ever made from what may not show.

import type { DismissedJumpValue, EdgeKindValue, JumpSuggestionValue, LensValue, WorkProjectValue } from "./contract.ts";
import { lensOf, naming } from "./nodes.ts";

export const MAX_GHOSTS = 3;
/** What a pair has to reach: one rare name both write of does, one rare everyday word doesn't. */
const ENOUGH = 2.5;
/** A dismissed pair comes back only when it has this many more signals in common than when it was dismissed. */
const MUCH_MORE = 4;
const MAX_DISMISSED = 500;

const STOP = new Set(
	`a able about above across add added after again against ago all almost along already also although always am an and any anyone anything are area around as ask asked at away back
	be became because become been before being below best better between big both bring build building built but by call came can card change check checked clean clear client close
	come could create current currently daily data date day days decide decided decision did different direct do does doing done down draft each early easy else end enough even ever every everyone everything
	exact fast feel few file final find finish first fix focus follow for free from full further get give go goes going good got great had has have having he held help her here high him his home hour how however
	i idea if important in inside instead into is it item its itself owner jons just keep kept key kind know last late later lead least leave left less let life like line list little live long look made main make making many match
	may me meet meeting mia might mode more most move moving much must my name need needed needs never new next no node none nor not note nothing now number of off often old on once one online only open or order other our out over own
	page part past people per person place plan plus point private project projects public put quick rather read ready real really recent related result review right role room run running said same saw say see
	seen send sent set several shall she ship short should show side simple since single small so some something soon start started state status stay step still stop such sure switch take task team test tested than that the their them then
	there these they thing things think this those thought through time to today together tomorrow too took top toward try turn two three under until up update updated upon us use used user using very via view wait want was way
	we week weekly well went were what when where whether which while who whole why will wish with within without word work worked working works world would write written year yes yesterday yet you your
	january february march april june july august september october november december monday tuesday wednesday thursday friday saturday sunday jan feb mar apr jun jul aug sep sept oct nov dec`.split(/\s+/u),
);

/** A word to compare by: an "s" at its end counts for nothing. */
const keyOf = (word: string) => {
	const low = word.toLowerCase();
	return low.length > 4 && low.endsWith("s") && !low.endsWith("ss") ? low.slice(0, -1) : low;
};

/** `name`: written as a name; `title`: only in a node's own name, where every word has its capital. */
type Said = { readonly word: string; readonly name: boolean; readonly title: boolean };

/** The words of a text that say something, by key: how each is written, and whether as a name. */
function wordsOf(text: string, title: boolean): Map<string, Said> {
	const words = new Map<string, Said>();
	const open = text.replaceAll(/https?:\/\/\S+/gu, " ");
	for (const found of open.matchAll(/\p{L}[\p{L}\p{N}]*(?:[.'’&]\p{L}[\p{L}\p{N}]*)*/gu)) {
		const word = found[0].replace(/['’]s$/u, "");
		const key = keyOf(word);
		if (word.length < 3 || STOP.has(word.toLowerCase()) || STOP.has(key)) continue;
		// A capital says nothing where a sentence starts; one further in ("EdgePilot", "ADU") always does.
		const starts = /(?:^|[.!?:;\n•(\-–—]\s*|["“]\s*)$/u.test(open.slice(0, found.index));
		const name = /^.+\p{Lu}/u.test(word) || (/^\p{Lu}/u.test(word) && (title || !starts));
		if (!words.has(key) || (name && !words.get(key)!.name)) words.set(key, { word, name, title });
	}
	return words;
}

type Signals = {
	readonly node: WorkProjectValue;
	/** Everything it says about itself. */
	readonly text: string;
	readonly words: ReadonlyMap<string, Said>;
	/** What it is connected with, people and places aside. */
	readonly near: ReadonlySet<string>;
	/** Who is connected with it, or with a meeting it is connected with. */
	readonly people: ReadonlySet<string>;
};

/** Realms and areas hold others: what is under them is their connection already. */
const isPlace = ({ nodeType }: WorkProjectValue) => nodeType === "realm" || nodeType === "area";

/** Each pair that has a direct connection of any kind, from either end. */
function linked(slug: string, all: readonly WorkProjectValue[]): ReadonlySet<string> {
	const out = new Set<string>([slug]);
	for (const each of all) {
		const to = [each.parent, ...(each.links ?? []), ...(each.edges ?? []).map((edge) => edge.to)];
		if (each.slug === slug) for (const other of to) other !== undefined && out.add(other);
		else if (to.includes(slug)) out.add(each.slug);
	}
	return out;
}

/** What may be compared through a lens, each with its signals: nothing locked, hidden, or naming what is. */
function openSignals(lens: LensValue, resolved: readonly WorkProjectValue[]): ReadonlyMap<string, Signals> {
	const locked = resolved.filter((each) => each.private);
	const lensed = lensOf(lens, resolved);
	const namesLocked = naming(locked);
	const shut = (text: string) => namesLocked(text) || lensed.says(text);
	const lockedWords = new Set(locked.flatMap(({ slug, name }) => [...wordsOf(`${slug.replaceAll("-", " ")} ${name}`, true).keys()]));
	const shown = lensed.projects.filter((each) => !each.private && !shut(each.name));
	const by = new Map(shown.map((each) => [each.slug, each]));

	const around = new Map(shown.map(({ slug }) => [slug, new Set<string>()]));
	for (const { slug, links, edges } of shown)
		for (const to of [...(links ?? []), ...(edges ?? []).filter(({ kind }) => kind !== "contains").map((edge) => edge.to)]) {
			if (to === slug || !by.has(to)) continue;
			around.get(slug)!.add(to);
			around.get(to)!.add(slug);
		}
	const typed = (slug: string, type: WorkProjectValue["nodeType"]) => [...around.get(slug)!].filter((each) => by.get(each)!.nodeType === type);

	return new Map(
		shown
			.filter((node) => !isPlace(node))
			.map((node) => {
				const texts = [node.nextStep, ...(node.thoughts ?? []).map(({ text }) => text)].filter((text) => text !== "" && !shut(text));
				const words = wordsOf(node.name, true);
				for (const text of texts)
					for (const [key, said] of wordsOf(text, false)) if (!words.has(key) || (said.name && (!words.get(key)!.name || words.get(key)!.title))) words.set(key, said);
				for (const [key, { word }] of words) if (lockedWords.has(key) || shut(word)) words.delete(key);
				const near = new Set([...around.get(node.slug)!].filter((each) => by.get(each)!.nodeType !== "person" && !isPlace(by.get(each)!)));
				const people = new Set([...typed(node.slug, "person"), ...typed(node.slug, "meeting").flatMap((meeting) => typed(meeting, "person"))]);
				people.delete(node.slug);
				return [node.slug, { node, text: texts.join("\n"), words, near, people }];
			}),
	);
}

const both = <T>(a: { has(each: T): boolean }, b: Iterable<T>): T[] => [...b].filter((each) => a.has(each));
const evidenceOf = (a: Signals, b: Signals) =>
	both(a.people, b.people).length + both(a.near, b.near).length + both(a.words, b.words.keys()).length;
const samePair = (one: Pick<DismissedJumpValue, "from" | "to">, a: string, b: string) => (one.from === a && one.to === b) || (one.from === b && one.to === a);

const short = (text: string, most = 34) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);
/** Whether `text` writes out a node's name, whole. One everyday word isn't enough of a name. */
const writes = (text: string, name: string) => (name.length >= 6 || /\p{Lu}.*\p{Lu}|\p{N}/u.test(name)) && naming([{ slug: name, name, private: false } as WorkProjectValue])(text);

/** Up to three connections worth a look for `slug`, the strongest first. `resolved`: every node (`resolveNodes`). */
export function suggestJumps(
	slug: string,
	lens: LensValue,
	resolved: readonly WorkProjectValue[],
	dismissed: readonly DismissedJumpValue[] = [],
): JumpSuggestionValue[] {
	const open = openSignals(lens, resolved);
	const center = open.get(slug);
	if (center === undefined) return [];
	const known = linked(slug, resolved);
	const name = (of: string) => open.get(of)?.node.name ?? of;
	const sayers = new Map<string, number>();
	for (const { words } of open.values()) for (const key of words.keys()) sayers.set(key, (sayers.get(key) ?? 0) + 1);
	const common = Math.max(3, open.size * 0.2);

	const found: (JumpSuggestionValue & { readonly score: number })[] = [];
	for (const other of open.values()) {
		const { node } = other;
		if (known.has(node.slug)) continue;
		const before = dismissed.find((each) => samePair(each, slug, node.slug));
		if (before !== undefined && evidenceOf(center, other) < before.evidenceCount + MUCH_MORE) continue;

		const signals: { readonly score: number; readonly reason: string }[] = [];
		const people = both(center.people, other.people);
		if (people.length > 0) signals.push({ score: 3 + people.length, reason: `Both with ${short(name(people[0]!), 24)}${people.length > 1 ? ` +${people.length - 1}` : ""}` });
		const near = both(center.near, other.near).sort((a, b) => open.get(a)!.near.size - open.get(b)!.near.size);
		// What half the board is connected with says little about two of them.
		if (near.length > 0) signals.push({ score: near.reduce((sum, each) => sum + 4 / Math.max(2, open.get(each)!.near.size), 0), reason: `${open.get(near[0]!)!.node.nodeType === "meeting" ? "Both in" : "Both connected to"} ${short(name(near[0]!), 24)}` });
		if (writes(center.text, node.name)) signals.push({ score: 5, reason: `Mentions ${short(node.name)}` });
		else if (writes(other.text, center.node.name)) signals.push({ score: 5, reason: `Mentions ${short(center.node.name)}` });
		const words = both(center.words, other.words.keys())
			.filter((key) => sayers.get(key)! <= common)
			.map((key) => {
				const [a, b] = [center.words.get(key)!, other.words.get(key)!];
				return { word: a.name || !b.name ? a.word : b.word, score: (sayers.get(key)! <= 2 ? 1.5 : 1) + (a.name && b.name && !(a.title && b.title) ? 1.5 : 0) };
			})
			.sort((a, b) => b.score - a.score || b.word.length - a.word.length);
		if (words.length > 0) signals.push({ score: words.slice(0, 3).reduce((sum, { score }) => sum + score, 0), reason: `Both mention ${short(words[0]!.word, 24)}` });
		if (signals.length === 0) continue;

		// Two that live in different areas are the find: nothing else brings them together.
		const bridge = center.node.parent !== undefined && node.parent !== undefined && center.node.parent !== node.parent ? 0.5 : 0;
		const score = signals.reduce((sum, signal) => sum + signal.score, 0);
		if (score < ENOUGH) continue;
		found.push({
			to: node.slug,
			name: node.name,
			suggestedKind: kindOf(center, other),
			reason: signals.sort((a, b) => b.score - a.score)[0]!.reason,
			score: score + bridge,
		});
	}
	return found
		.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
		.slice(0, MAX_GHOSTS)
		.map(({ score: _score, ...suggestion }) => suggestion);
}

function kindOf(center: Signals, other: Signals): JumpSuggestionValue["suggestedKind"] {
	const types = [center.node.nodeType, other.node.nodeType];
	if (types.includes("person") && types.some((type) => type === "project" || type === "meeting")) return "participates_in";
	const next = center.node.nextStep;
	if (writes(next, other.node.name) && /\b(after|needs?|waits? (?:for|on)|depends on|blocked by|once)\b/iu.test(next)) return "depends_on";
	return other.node.nodeType === "idea" || other.node.nodeType === "faith" ? "inspired_by" : "related_to";
}

/** Refuses a pair the lens doesn't show, in the same words whether it is hidden or isn't there. */
function mustShow(slug: string, to: string, lens: LensValue, resolved: readonly WorkProjectValue[]): readonly [Signals, Signals] {
	const open = openSignals(lens, resolved);
	const [a, b] = [open.get(slug), open.get(to)];
	if (a === undefined || b === undefined || slug === to) throw new Error("These two can't be connected here.");
	return [a, b];
}

/** Makes a ghost jump a real edge of the focused node. One that is there already stays as it is. */
export function applyKeepJump(
	stored: readonly WorkProjectValue[],
	resolved: readonly WorkProjectValue[],
	{ slug, to, kind, lens }: { readonly slug: string; readonly to: string; readonly kind: EdgeKindValue; readonly lens: LensValue },
): WorkProjectValue[] {
	mustShow(slug, to, lens, resolved);
	if (linked(slug, resolved).has(to)) return [...stored];
	return stored.map((each) => (each.slug === slug ? { ...each, edges: [...(each.edges ?? []), { to, kind }] } : each));
}

export function applyDismissJump(
	dismissed: readonly DismissedJumpValue[],
	resolved: readonly WorkProjectValue[],
	{ slug, to, lens }: { readonly slug: string; readonly to: string; readonly lens: LensValue },
	nowIso: string,
): DismissedJumpValue[] {
	mustShow(slug, to, lens, resolved);
	// Counted over everything, so that a pair dismissed through the work lens doesn't come back in All Mine.
	const [a, b] = mustShow(slug, to, "all", resolved);
	const row = { from: slug, to, dismissedAt: nowIso, evidenceCount: evidenceOf(a, b) };
	return [row, ...dismissed.filter((each) => !samePair(each, slug, to))].slice(0, MAX_DISMISSED);
}
