// What a prop is right now: a literal, a binding read from the data model, or one of A2UI's basic functions.

import { boundPath, calledOf, isObject, type Json, type JsonObject } from "./model.ts";
import { valueAt } from "./pointer.ts";

/** The surface's functions; any other call is refused as the surface is read. */
export const FUNCTIONS: ReadonlySet<string> = new Set([
	"formatString",
	"formatNumber",
	"formatCurrency",
	"formatDate",
	"pluralize",
	"required",
	"regex",
	"length",
	"numeric",
	"email",
	"and",
	"or",
	"not",
	"openUrl",
	"@index",
]);

/** The data a surface shows, and where in it relative paths start (inside a template's item). */
export type Where = { readonly data: JsonObject; readonly scope: string };

/** `value` with every binding and call in it answered. */
export function resolved(value: Json | undefined, where: Where): Json | undefined {
	if (typeof value !== "object" || value === null) return value;
	if (Array.isArray(value)) return value.map((item) => resolved(item, where) ?? null);
	const path = boundPath(value);
	if (path !== undefined) return valueAt(where.data, path, where.scope);
	const call = calledOf(value);
	if (call !== undefined) return called(call.name, call.args, where);
	return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, resolved(each, where) ?? null]));
}

export function textOf(value: Json | undefined): string {
	if (value === undefined || value === null) return "";
	return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** Whether `value`, a check's answer, says yes. */
export const holds = (value: Json | undefined): boolean =>
	isObject(value) && "valid" in value ? value.valid === true : Boolean(value);

function called(name: string, written: JsonObject, where: Where): Json | undefined {
	if (name === "formatString") return interpolated(textOf(resolved(written.value, where)), where);
	const args = Object.fromEntries(Object.entries(written).map(([key, value]) => [key, resolved(value, where)]));
	const value = args.value;
	const number = Number(value);
	switch (name) {
		case "@index":
			return Number(/(\d+)$/.exec(where.scope)?.[1] ?? 0) + (Number(args.offset) || 0);
		case "formatNumber":
		case "formatCurrency": {
			if (value === undefined || value === null || Number.isNaN(number)) return textOf(value);
			const digits = [args.decimals, args.fractionDigits].find((each) => typeof each === "number");
			const places =
				digits === undefined ? {} : { minimumFractionDigits: clamp(digits), maximumFractionDigits: clamp(digits) };
			try {
				return new Intl.NumberFormat(undefined, {
					...places,
					...(name === "formatCurrency" ? { style: "currency", currency: textOf(args.currency) || "USD" } : {}),
					...(args.grouping === false ? { useGrouping: false } : {}),
				}).format(number);
			} catch {
				return textOf(value);
			}
		}
		case "formatDate": {
			const date = new Date(typeof value === "number" ? value : textOf(value));
			return Number.isNaN(date.getTime()) ? textOf(value) : dateText(date, textOf(args.format));
		}
		case "pluralize":
			return textOf(args[new Intl.PluralRules().select(number)] ?? args.other);
		case "required":
			return Array.isArray(value) ? value.length > 0 : textOf(value).trim() !== "" && value !== false;
		case "email":
			return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(textOf(value));
		case "length": {
			const length = Array.isArray(value) ? value.length : textOf(value).length;
			return within(length, args);
		}
		case "numeric":
			return textOf(value).trim() !== "" && !Number.isNaN(number) && within(number, args);
		case "regex":
			return matches(textOf(value), textOf(args.pattern));
		case "and":
		case "or": {
			const values = Array.isArray(args.values) ? args.values : [];
			return name === "and" ? values.every(holds) : values.some(holds);
		}
		case "not":
			return !holds(value);
		default:
			return undefined;
	}
}

const clamp = (digits: Json | undefined) => Math.min(20, Math.max(0, Math.trunc(Number(digits))));

const within = (value: number, { min, max }: Readonly<Record<string, Json | undefined>>): boolean =>
	(typeof min !== "number" || value >= min) && (typeof max !== "number" || value <= max);

function matches(value: string, pattern: string): boolean {
	// An agent's pattern over a reader's text: both kept short, so none of them can hold the page for long.
	if (pattern.length > 256 || value.length > 1000) return false;
	try {
		return new RegExp(pattern, "u").test(value);
	} catch {
		return false;
	}
}

function dateText(date: Date, format: string): string {
	if (format === "") return date.toLocaleDateString(undefined, { dateStyle: "medium" });
	const part = (options: Intl.DateTimeFormatOptions) => date.toLocaleDateString(undefined, options);
	const two = (value: number) => String(value).padStart(2, "0");
	const parts: Readonly<Record<string, () => string>> = {
		yyyy: () => String(date.getFullYear()),
		yy: () => two(date.getFullYear() % 100),
		MMMM: () => part({ month: "long" }),
		MMM: () => part({ month: "short" }),
		MM: () => two(date.getMonth() + 1),
		M: () => String(date.getMonth() + 1),
		dd: () => two(date.getDate()),
		d: () => String(date.getDate()),
		EEEE: () => part({ weekday: "long" }),
		E: () => part({ weekday: "short" }),
		HH: () => two(date.getHours()),
		H: () => String(date.getHours()),
		hh: () => two(date.getHours() % 12 || 12),
		h: () => String(date.getHours() % 12 || 12),
		mm: () => two(date.getMinutes()),
		ss: () => two(date.getSeconds()),
		a: () => (date.getHours() < 12 ? "AM" : "PM"),
	};
	return format.replace(
		/yyyy|yy|MMMM|MMM|MM|M|dd|d|EEEE|E|HH|H|hh|h|mm|ss|a|'([^']*)'/g,
		(token, quoted?: string) => quoted ?? parts[token]!(),
	);
}

/** `${/path}` and `${path}` in `text` as their values; `\${` stays as written. */
function interpolated(text: string, where: Where): string {
	return text.replace(/\\\$\{|\$\{([^}]*)\}/g, (whole, path?: string) =>
		path === undefined
			? "${"
			: /^[\w/.~ -]*$/.test(path)
				? textOf(valueAt(where.data, path.trim(), where.scope))
				: whole,
	);
}
