// Draws one surface: every component by its id, with what it binds to read from the data now. A reader's changes go
// through `change`, a press through `press`; where both end up is the caller's (`web/surface.tsx`).

import { type ComponentType, createContext, type ReactNode, use, useEffect } from "react";
import { type Component, isObject, type Json, type JsonObject, type Surface } from "../core/model.ts";
import { partsOf, pointerOf, valueAt } from "../core/pointer.ts";
import { holds, resolved, textOf } from "../core/values.ts";
import styles from "./ui.module.css";

export type Press = { readonly name: string; readonly payload: JsonObject; readonly said?: string };

export type Ui = {
	/** Each component by its catalog name. */
	readonly drawn: Readonly<Record<string, ComponentType<DrawnProps>>>;
	readonly byId: ReadonlyMap<string, Component>;
	readonly data: JsonObject;
	readonly sendData: boolean;
	readonly change: (changes: Readonly<Record<string, Json>>) => void;
	/** Sends a press; whether it went. `undefined`: the reader may not send. */
	readonly press: ((press: Press) => Promise<boolean>) | undefined;
	/** The fields on screen by their path, so a hidden one is neither sent nor asked for. */
	readonly fields: Map<string, Field>;
	/** Whether some button sends the whole form, so a choice needn't have one of its own. */
	readonly hasSubmit: boolean;
};
export type Field = { readonly label: string; readonly problem: string | undefined };

export type SignedMedia = {
	/** Signed URL prefix returned by `ImageAccess.media`, e.g. `/x/ruddir.genui/img?pi-roam-token=<token>`. */
	readonly url: string | undefined;
	/** Ask the server for a fresh URL token (rate-limited by the provider). */
	readonly refresh: () => void;
};

export const SignedMediaContext = createContext<SignedMedia>({
	url: undefined,
	refresh: () => {},
});

export function useSignedMedia(): SignedMedia {
	return use(SignedMediaContext);
}

export const UiContext = createContext<Ui | undefined>(undefined);

export function useUi(): Ui {
	const ui = use(UiContext);
	if (ui === undefined) throw new Error("genui: a component outside a surface");
	return ui;
}

export type DrawnProps = {
	readonly node: Component;
	readonly scope: string;
	/** Prop `name` as it is now. */
	readonly get: (name: string) => Json | undefined;
	readonly text: (name: string) => string;
};

/** Component `id`; `scope` is the item it is drawn for, inside a template. */
export function Part({ id, scope }: { readonly id: string; readonly scope: string }): ReactNode {
	const ui = useUi();
	const node = ui.byId.get(id);
	if (node === undefined || !shows(node.when, ui.data)) return null;
	const Drawn = ui.drawn[node.component] ?? ui.drawn.Fallback!;
	const get = (name: string) => resolved(node[name], { data: ui.data, scope });
	const part = <Drawn get={get} node={node} scope={scope} text={(name) => textOf(get(name))} />;
	const grow = typeof node.weight === "number" ? node.weight : undefined;
	const off = node.enableWhen !== undefined && !shows(node.enableWhen, ui.data);
	if (grow === undefined && !off) return part;
	return (
		<div className={styles.slot} inert={off} style={grow === undefined ? undefined : { flex: `${grow} 1 0` }}>
			{part}
			{off && typeof node.disabledReason === "string" && <p className={styles.hint}>{node.disabledReason}</p>}
		</div>
	);
}

/** `children`: ids, or A2UI's template drawn once per item of the list at its path. */
export function Parts({ of, scope }: { readonly of: Json | undefined; readonly scope: string }): ReactNode {
	const { data } = useUi();
	if (Array.isArray(of))
		return of.map((id, index) =>
			typeof id === "string" ? <Part id={id} key={`${id}/${index}`} scope={scope} /> : null,
		);
	if (!isObject(of) || typeof of.componentId !== "string" || typeof of.path !== "string") return null;
	const list = partsOf(of.path, scope);
	const items = valueAt(data, pointerOf(list));
	const keys = Array.isArray(items) ? items.keys() : isObject(items) ? Object.keys(items) : [];
	const id = of.componentId;
	return [...keys].map((key) => <Part id={id} key={key} scope={pointerOf([...list, String(key)])} />);
}

/** What `{ child }`, `{ children }` or a plain text in a list holds. */
export function Inside({ of, scope }: { readonly of: Json | undefined; readonly scope: string }): ReactNode {
	if (!isObject(of)) return null;
	if (typeof of.child === "string") return <Part id={of.child} scope={scope} />;
	return <Parts of={of.children} scope={scope} />;
}

/** Registers a field while it is on screen, and answers its path, value and setter. */
export function useField(node: Component, scope: string, label: string, problem?: string) {
	const { data, change, fields } = useUi();
	const bound = isObject(node.value) ? (node.value["@path"] ?? node.value.path) : undefined;
	// Unbound: a place of its own in the data, so what is filled in is kept and sent like any other.
	const path = typeof bound === "string" ? pointerOf(partsOf(bound, scope)) : pointerOf(["fields", node.id]);
	useEffect(() => {
		fields.set(path, { label, problem });
		return () => {
			fields.delete(path);
		};
	}, [fields, path, label, problem]);
	const literal = typeof bound === "string" ? undefined : resolved(node.value, { data, scope });
	return { path, value: valueAt(data, path) ?? literal, set: (value: Json) => change({ [path]: value }) };
}

/** What the fields on screen hold, by name: `/fields/env` and `/env` are both `env`. */
export function filledIn({ fields, data }: Ui): JsonObject {
	return Object.fromEntries([...fields.keys()].map((path) => [nameOf(path), valueAt(data, path) ?? null]));
}

export function nameOf(path: string): string {
	const parts = partsOf(path);
	return (parts.length > 1 && (parts[0] === "fields" || parts[0] === "answers") ? parts.slice(1) : parts).join(".");
}

/** dsh-ui's `when`: a field's value compared. A field nobody has: shown, so nothing is lost. */
export function shows(when: Json | undefined, data: JsonObject): boolean {
	if (!isObject(when) || typeof when.field !== "string") return true;
	const field = when.field;
	const found = ["fields", "answers"]
		.map((group) => valueAt(data, pointerOf([group, field])))
		.find((each) => each !== undefined);
	const actual = (Array.isArray(found) ? found : found === undefined || found === null ? [] : [found]).map((each) =>
		textOf(each).trim(),
	);
	const blank = actual.every((each) => each === "");
	const wanted = (Array.isArray(when.value) ? when.value : [when.value]).map((each) => textOf(each).trim());
	const hit = actual.some((each) => wanted.includes(each));
	const compare = (test: (left: number, right: number) => boolean) =>
		!blank && wanted[0] !== "" && test(Number(actual[0]), Number(wanted[0]));
	switch (when.op ?? "eq") {
		case "empty":
			return blank;
		case "not-empty":
			return !blank;
		case "checked":
			return blank || actual[0] === "false" ? when.value === false : when.value !== false;
		case "neq":
		case "not-in":
			return !hit;
		case "gt":
			return compare((left, right) => left > right);
		case "gte":
			return compare((left, right) => left >= right);
		case "lt":
			return compare((left, right) => left < right);
		case "lte":
			return compare((left, right) => left <= right);
		default:
			return hit;
	}
}

/** What the first check that fails says; `undefined`: all hold. */
export function failing(node: Component, data: JsonObject, scope: string): string | undefined {
	for (const check of Array.isArray(node["@checks"]) ? node["@checks"] : []) {
		if (!isObject(check)) continue;
		const answer = resolved(check.condition, { data, scope });
		if (holds(answer)) continue;
		const own = isObject(answer) && typeof answer.message === "string" ? answer.message : undefined;
		return textOf(resolved(check.message, { data, scope })) || own || "";
	}
	return undefined;
}

/** What pressing `node` sends: its action with its context, over `more`. */
export function pressOf(
	action: Json | undefined,
	scope: string,
	ui: Ui,
	more: JsonObject,
): Press | { readonly url: string } | undefined {
	const where = { data: ui.data, scope };
	if (typeof action === "string") return { name: action, payload: more };
	if (!isObject(action)) return undefined;
	if (isObject(action.functionCall)) {
		const args = resolved(action.functionCall.args, where);
		return isObject(args) && typeof args.url === "string" ? { url: args.url } : undefined;
	}
	if (!isObject(action.event) || typeof action.event.name !== "string") return undefined;
	const context = resolved(action.event.context, where);
	const said = resolved(action.event.userMessage, where);
	return {
		name: action.event.name,
		payload: { ...more, ...(isObject(context) ? context : {}), ...(ui.sendData ? { data: ui.data } : {}) },
		...(typeof said === "string" ? { said } : {}),
	};
}

export const mapOf = (surface: Surface): ReadonlyMap<string, Component> =>
	new Map(surface.components.map((component) => [component.id, component]));

/** An address a press may open; anything that could run code in the page is none. */
export function safeUrl(url: string): string | undefined {
	return /^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(url.trim()) ? url.trim() : undefined;
}
