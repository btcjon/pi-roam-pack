// What every format becomes: one A2UI v1.0 surface, its components as a flat list named by id (one is `root`) and the
// data model they bind to with `{ "@path": "/json/pointer" }`.

/** The A2UI version read and written. */
export const A2UI_VERSION = "1.0";
/** This plugin's component catalog, as `createSurface.catalogId` names it. */
export const CATALOG_ID = "urn:ruddir:genui:catalog:1";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

/** A component as A2UI writes it: its props beside its `id` and its catalog name. */
export type Component = { id: string; component: string } & JsonObject;

export type Surface = {
	readonly components: readonly Component[];
	readonly data: JsonObject;
	/** A2UI's `sendDataModel`: a press sends the whole data model along. */
	readonly sendData?: true;
	readonly title?: string;
};

export type Format = "a2ui" | "openui" | "dsh-ui";

export const isObject = (value: unknown): value is JsonObject =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** The pointer `value` binds to; `undefined`: it is no binding. A2UI takes `@path` and the older `path`. */
export function boundPath(value: unknown): string | undefined {
	if (!isObject(value)) return undefined;
	const keys = Object.keys(value);
	if (keys.length !== 1) return undefined;
	const path = value["@path"] ?? value.path;
	return typeof path === "string" ? path : undefined;
}

/** The function `value` calls, with its arguments; `undefined`: it calls none. */
export function calledOf(value: unknown): { readonly name: string; readonly args: JsonObject } | undefined {
	if (!isObject(value)) return undefined;
	const name = value["@call"] ?? (isObject(value.args) ? value.call : undefined);
	return typeof name === "string" ? { name, args: isObject(value.args) ? value.args : {} } : undefined;
}
