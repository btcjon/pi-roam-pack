// What a call says about who gets it, what they read and what it costs, for the card. Pure.

import { OPEN, Unknown } from "./program.ts";

const TO = new Set(
	(
		"to cc bcc recipient recipients attendees addattendees removeattendees email emails emailaddress channel channelid " +
		"channelname chat chatid conversationid user userid username userids phone phonenumber member members invitee invitees " +
		"botid segmentid audienceid destination assignee reviewers customer customeremail teamid groupid party person"
	).split(" "),
);
const TITLE = new Set("subject title summary name".split(" "));
const TEXT = new Set(
	"body text html message content markdown markdowntext description comment commenttext note caption tweet status bodytext prompt"
		.split(" "),
);
const COST = new Set("amount amounttotal unitamount price cost maxcost maxprice maxcostusd total budget amountusd".split(" "));

const plain = (key: string) => key.replace(/[^a-z\d]/gi, "").toLowerCase();

/** Calls `see` with every key and value inside `value`. */
function walk(value: unknown, see: (key: string, value: unknown) => void, depth = 0): void {
	if (depth > 8 || typeof value !== "object" || value === null || value instanceof Unknown) return;
	if (Array.isArray(value)) {
		for (const item of value) walk(item, see, depth + 1);
		return;
	}
	for (const [key, item] of Object.entries(value)) {
		see(key, item);
		walk(item, see, depth + 1);
	}
}

/** Whether `key` is somewhere in `value` with something in it, or may be, as part of `value` isn't written out. */
export function mayHave(value: unknown, ...keys: string[]): boolean {
	if (isOpen(value)) return true;
	const wanted = new Set(keys.map(plain));
	let found = false;
	walk(value, (key, item) => {
		if (isOpen(item) && (CONTAINERS.has(key) || wanted.has(plain(key)))) found = true;
		if (!wanted.has(plain(key)) || item === undefined || item === null || item === false || item === "") return;
		if (Array.isArray(item) && item.length === 0) return;
		found = true;
	});
	return found;
}

/** The parts Executor and REST tools wrap their fields in. */
const CONTAINERS = new Set(["input", "body", "path", "query", "requestBody", "resource", "event", "events", "steps"]);

const isOpen = (value: unknown) =>
	value instanceof Unknown || (typeof value === "object" && value !== null && OPEN in value);

/** The first value under `wanted`, however deep; undefined when there is none. It may be a decoy: no reason to let a call pass. */
function valueOf(value: unknown, wanted: string): unknown {
	let found: unknown;
	walk(value, (key, item) => {
		if (found === undefined && plain(key) === wanted) found = item;
	});
	return found;
}

/** Every value under one of `keys`, however deep. `isOpen`: an object around one of them has parts that aren't written out. */
export function everyValue(value: unknown, ...keys: string[]): { readonly values: readonly unknown[]; readonly isOpen: boolean } {
	const wanted = new Set(keys.map(plain));
	const values: unknown[] = [];
	let isOpened = value instanceof Unknown;
	const left: { readonly part: unknown; readonly inOpen: boolean }[] = [{ part: value, inOpen: false }];
	for (let next = left.pop(); next !== undefined; next = left.pop()) {
		const { part, inOpen } = next;
		if (typeof part !== "object" || part === null || part instanceof Unknown) continue;
		const isIn = inOpen || OPEN in part;
		for (const [key, item] of Object.entries(part)) {
			if (item !== undefined && wanted.has(plain(key)) && !Array.isArray(part)) {
				values.push(item);
				isOpened ||= isIn;
			}
			left.push({ part: item, inOpen: isIn });
		}
	}
	return { values, isOpen: isOpened };
}

/**
 * Whether a call may pass because of what it has under `keys`: something stands where the tool reads it (in its input, or
 * in one of the input's `parts`), everything under these names is safe wherever it stands, and nothing that could
 * replace it is left open.
 */
export function isOnly(input: unknown, keys: readonly string[], safe: (value: unknown) => boolean, parts: readonly string[] = []): boolean {
	const { values, isOpen: isOpened } = everyValue(input, ...keys);
	if (isOpened || !values.every(safe)) return false;
	// Executor takes the tool's input as it is, or as `{ accountId, input }`.
	const inner = ownOf(input, "input");
	const isWrapped = typeof inner === "object" && inner !== null && Object.keys(input as object).every((key) => /^(?:accountId|input|contentType)$/.test(key));
	const own = isWrapped ? inner : input;
	const places = [own, ...parts.map((part) => ownOf(own, part))];
	const isReplaceable = [input, ...places].some(isOpen) || (typeof inner === "object" && inner !== null && !(inner instanceof Unknown) && OPEN in inner);
	return !isReplaceable && places.some((place) => keys.some((key) => ownOf(place, key) !== undefined));
}

/** What the object `value` itself has under exactly `key`, as the tool will read it; undefined when it has nothing there. */
export const ownOf = (value: unknown, key: string): unknown =>
	typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Unknown) && Object.hasOwn(value, key)
		? (value as Record<string, unknown>)[key]
		: undefined;

/** Whether any part of `value` is only known when the program runs. */
export const hasOpen = (value: unknown): boolean => isOpen(value) || (typeof value === "object" && value !== null && Object.values(value).some(hasOpen));

/** Whether an object in `value` has parts that aren't written out (`...rest`, `[key]: …`), so a card may leave something out. */
export const isMixed = (value: unknown): boolean =>
	typeof value === "object" && value !== null && !(value instanceof Unknown) && (OPEN in value || Object.values(value).some(isMixed));

/** `tools.notion.mcp["notion-create-comment"]` as its steps, without `tools`. */
export const stepsOf = (path: string): string[] => path.replace(/\[\s*["']([^"']+)["']\s*\]/g, ".$1").replace(/^tools\./, "").match(/[^.]+/g) ?? [];

/** The tool that Executor's `tools.call` runs with `input`; undefined when its name isn't plainly written there. */
export function calledTool(input: unknown): { readonly name: string; readonly app: string; readonly operation: string } | undefined {
	const name = ownOf(input, "tool");
	if (typeof name !== "string" || isOpen(input)) return undefined;
	const [app = "", ...steps] = stepsOf(name);
	return { name, app, operation: steps.join(".") };
}

/** Who or what `value` names; a part that isn't written out as `‹its source›`. */
export function names(value: unknown): string[] {
	if (value instanceof Unknown) return value.source === "" ? [] : [`‹${value.source.slice(0, 80)}›`];
	if (typeof value === "string") return value.trim() === "" ? [] : [value.trim()];
	if (typeof value === "number") return [String(value)];
	if (Array.isArray(value)) return value.flatMap(names);
	if (typeof value !== "object" || value === null) return [];
	const { email, address, displayName, name, person, group, id } = value as Record<string, unknown>;
	return names(email ?? address ?? displayName ?? name ?? person ?? group ?? id);
}

/** A whole mail in base64 (Gmail's `raw`), as text. */
function mailOf(raw: unknown): string | undefined {
	if (typeof raw !== "string" || !/^[\w+/=-]{20,}$/.test(raw)) return undefined;
	const mail = Buffer.from(raw, "base64url").toString();
	return /^[\w-]+:/m.test(mail) ? mail : undefined;
}

/** How many amounts a card's cost line names; the call below it shows all. */
const COSTS_SHOWN = 5;

export type Facts = { readonly to: string[]; readonly text: string; readonly cost?: string };

export function factsOf(value: unknown, { minorUnits = false } = {}): Facts {
	const to: string[] = [];
	const titles: string[] = [];
	const texts: string[] = [];
	const costs: string[] = [];
	const currency = valueOf(value, "currency");
	walk(value, (key, item) => {
		const named = plain(key);
		const mail = named === "raw" ? mailOf(item) : undefined;
		if (mail !== undefined) {
			texts.push(mail);
			for (const [, who] of mail.matchAll(/^(?:To|Cc|Bcc):\s*(.+)$/gim)) to.push(who!.trim());
		} else if (TO.has(named)) to.push(...names(item));
		else if (TITLE.has(named) && typeof item === "string") titles.push(item);
		else if (TEXT.has(named) && (typeof item === "string" || item instanceof Unknown))
			texts.push(typeof item === "string" ? item : `‹${item.source}›`);
		else if (COST.has(named) && (typeof item === "number" || (typeof item === "string" && /^[\d.]+$/.test(item)))) {
			const amount = minorUnits ? Number(item) / 100 : Number(item);
			costs.push(typeof currency === "string" ? `${amount} ${currency.toUpperCase()}` : minorUnits ? String(amount) : `$${amount}`);
		}
	});
	const amounts = [...new Set(costs)];
	const more = amounts.length - COSTS_SHOWN;
	const cost = amounts.slice(0, COSTS_SHOWN).join(", ").slice(0, 160) + (more > 0 ? ` and ${more} more` : "");
	const text = [...new Set([...titles, ...texts].map((part) => part.trim()).filter((part) => part !== ""))].join("\n\n");
	return { to: [...new Set(to)], text, ...(cost === "" ? {} : { cost }) };
}

/** `value` as text a person can read, with its keys in the order given. */
export function shown(value: unknown): string {
	return typeof value === "string"
		? value
		: (JSON.stringify(value, (_key, item) => (item instanceof Unknown ? `‹${item.source}›` : item), 2) ?? "");
}
