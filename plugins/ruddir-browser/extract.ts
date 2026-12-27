// Server-side page-map extractor source (runs inside the page) and strict gunzip/validator for its output.

import { gunzipSync } from "node:zlib";
import type { MapNode } from "./contract.ts";

export const MAX_MAP_NODES = 1_200;
const MAX_GUNZIP_BYTES = 1024 * 1024;
const MAX_TAG = 40;
const MAX_ROLE = 40;
const MAX_LABEL = 120;
const MAX_TEXT = 200;
const MAX_SELECTOR_PART = 400;
const MAX_SELECTOR_PARTS = 6;
const MAX_ATTRS = 6;
const MAX_ATTR_KEY = 40;
const MAX_ATTR_VALUE = 100;

/** Removes control characters and bidirectional override marks controlled by a hostile page. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control chars is the point.
const UNSAFE_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu;

export function sanitizeText(value: unknown, max: number): string {
	if (typeof value !== "string") return "";
	return value.replace(UNSAFE_CHARS, "").replace(/\s+/gu, " ").trim().slice(0, max);
}

/** Keeps origin and path only; strips query strings and hashes. */
export function stripUrl(raw: unknown): string {
	if (typeof raw !== "string" || raw.trim() === "") return "";
	try {
		const url = new URL(raw);
		if (url.protocol !== "http:" && url.protocol !== "https:") return `${url.protocol}//`;
		return `${url.origin}${url.pathname}`;
	} catch {
		const cleaned = raw.split(/[?#]/u)[0] ?? "";
		return sanitizeText(cleaned, 500);
	}
}

/**
 * The extractor function that runs in the browser page via `pg.evaluate`.
 * Never reads values or text from `input`, `textarea`, `select`, `[contenteditable]`, or `designMode="on"`.
 */
export const EXTRACT_SOURCE = `async (max) => {
  const W = innerWidth, H = innerHeight, rows = [];
  const clean = (s, n) => (s ?? "").replace(/\\s+/g, " ").trim().slice(0, n);
  const stripHref = (v) => {
    try {
      const u = new URL(v, location.href);
      if (u.protocol !== "http:" && u.protocol !== "https:") return "";
      return clean(u.origin + u.pathname, 100);
    } catch { return ""; }
  };
  const unique = (root, sel) => { try { return root.querySelectorAll(sel).length === 1; } catch { return false; } };
  const steady = (v) => v && v.length < 60 && !/\\d{4,}|^:r|[a-f0-9]{8,}/i.test(v);
  const selectorOf = (el) => {
    const root = el.getRootNode(), parts = [];
    for (let at = el; at && at.nodeType === 1; at = at.parentElement) {
      const tag = at.localName;
      if (steady(at.id) && unique(root, "#" + CSS.escape(at.id))) { parts.unshift("#" + CSS.escape(at.id)); break; }
      const attr = ["data-testid", "data-test", "data-cy", "name", "aria-label"].find((a) => steady(at.getAttribute(a)));
      if (attr) {
        const s = tag + "[" + attr + '=\\"' + at.getAttribute(attr).replace(/["\\\\]/g, "\\\\$&") + '\\"]';
        if (unique(root, [s, ...parts].join(" > "))) { parts.unshift(s); break; }
      }
      const same = at.parentElement ? [...at.parentElement.children].filter((e) => e.localName === tag) : [at];
      parts.unshift(same.length > 1 ? tag + ":nth-of-type(" + (same.indexOf(at) + 1) + ")" : tag);
      if (parts.length > 1 && unique(root, parts.join(" > "))) break;
    }
    return parts.join(" > ");
  };
  const typed = "input,textarea,select,[contenteditable]:not([contenteditable=false])";
  const textOf = (el) => {
    if (el.closest(typed) || el.ownerDocument.designMode === "on") return "";
    if (!el.querySelector(typed)) return clean(el.innerText, 80);
    let out = "";
    const texts = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (out.length < 200 && texts.nextNode()) {
      const by = texts.currentNode.parentElement;
      if (by && !by.closest(typed + ",script,style,noscript") && by.checkVisibility?.()) out += " " + texts.currentNode.data;
    }
    return clean(out, 80);
  };
  const attrsOf = (el) => {
    const out = {};
    let count = 0;
    const keys = ["type", "name", "class", "data-testid", "data-source", "href"];
    for (const k of keys) {
      if (count >= 6) break;
      const raw = el.getAttribute(k);
      if (!raw) continue;
      const val = k === "href" ? stripHref(raw) : clean(raw, 100);
      if (!val) continue;
      out[k] = val;
      count++;
    }
    return out;
  };
  let scanned = 0;
  let capped = false;
  const walk = (root, dx, dy, via) => {
    for (const el of root.querySelectorAll("*")) {
      if (++scanned > 100000) { capped = true; return; }
      const r = el.getBoundingClientRect(), x = r.left + dx, y = r.top + dy;
      if (el.shadowRoot) walk(el.shadowRoot, dx, dy, [...via, selectorOf(el)]);
      if (r.width < 4 || r.height < 4 || x + r.width <= 0 || y + r.height <= 0 || x >= W || y >= H) continue;
      if (el.localName === "iframe") {
        let doc = null; try { doc = el.contentDocument; } catch {}
        if (doc) walk(doc, x + el.clientLeft, y + el.clientTop, [...via, selectorOf(el)]);
      }
      if (el.ownerSVGElement) continue;
      const only = el.childElementCount === 1 ? el.firstElementChild.getBoundingClientRect() : null;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
      if (only && !own && Math.abs(only.width - r.width) < 2 && Math.abs(only.height - r.height) < 2) continue;
      if (!el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;
      const cx = Math.min(Math.max(r.left + r.width / 2, 0), W - 1), cy = Math.min(Math.max(r.top + r.height / 2, 0), H - 1);
      const top = root.elementFromPoint?.(cx, cy);
      if (top && top !== el && !el.contains(top) && !top.contains(el)) continue;
      rows.push({ el, via, own, r: [x, y, r.width, r.height].map(Math.round) });
    }
  };
  walk(document, 0, 0, []);
  const useful = "a,button,input,select,textarea,img,video,svg,h1,h2,h3,h4,label,[role]";
  const weight = (o) => (o.own || o.el.matches(useful) ? 0 : 1);
  rows.sort((a, b) => weight(a) - weight(b));
  const nodes = rows.slice(0, max).map(({ el, r, via }) => {
    const label = ["aria-label", "alt", "placeholder", "title"].map((a) => el.getAttribute(a)).find(Boolean);
    const sel = [...via, selectorOf(el)];
    return [r[0], r[1], r[2], r[3], el.localName, el.getAttribute("role") ?? "", clean(label, 60), textOf(el), sel, attrsOf(el)];
  });
  return { nodes, partial: capped || rows.length > max };
}`;

/** Validates a single raw compact row `[x, y, w, h, tag, role, label, text, selectorParts, attrs]`. */
function parseNode(raw: unknown): MapNode | undefined {
	if (!Array.isArray(raw) || raw.length < 9) return undefined;
	const [x, y, w, h, tag, role, label, text, selRaw, attrsRaw] = raw;
	if (
		typeof x !== "number" || !Number.isFinite(x) ||
		typeof y !== "number" || !Number.isFinite(y) ||
		typeof w !== "number" || !Number.isFinite(w) || w <= 0 ||
		typeof h !== "number" || !Number.isFinite(h) || h <= 0
	) {
		return undefined;
	}
	const cleanTag = sanitizeText(tag, MAX_TAG);
	if (cleanTag === "") return undefined;
	const selectorParts: string[] = [];
	if (Array.isArray(selRaw)) {
		for (const part of selRaw) {
			if (selectorParts.length >= MAX_SELECTOR_PARTS) break;
			const cleaned = sanitizeText(part, MAX_SELECTOR_PART);
			if (cleaned !== "") selectorParts.push(cleaned);
		}
	} else if (typeof selRaw === "string") {
		const cleaned = sanitizeText(selRaw, MAX_SELECTOR_PART);
		if (cleaned !== "") selectorParts.push(cleaned);
	}
	if (selectorParts.length === 0) return undefined;

	const attrs: Record<string, string> = {};
	if (attrsRaw !== null && typeof attrsRaw === "object" && !Array.isArray(attrsRaw)) {
		let count = 0;
		for (const [k, v] of Object.entries(attrsRaw as Record<string, unknown>)) {
			if (count >= MAX_ATTRS) break;
			const key = sanitizeText(k, MAX_ATTR_KEY);
			if (key === "" || typeof v !== "string") continue;
			const value = key === "href" ? stripUrl(v).slice(0, MAX_ATTR_VALUE) : sanitizeText(v, MAX_ATTR_VALUE);
			if (value === "") continue;
			attrs[key] = value;
			count++;
		}
	}
	return {
		rect: [Math.round(x), Math.round(y), Math.round(w), Math.round(h)],
		tag: cleanTag,
		role: sanitizeText(role, MAX_ROLE),
		label: sanitizeText(label, MAX_LABEL),
		text: sanitizeText(text, MAX_TEXT),
		selector: selectorParts,
		attrs,
	};
}

/** Gunzips (1 MB cap) and strictly validates a base64-encoded page map from Aside. */
export function parsePageMap(gzipBase64: string): { readonly nodes: readonly MapNode[]; readonly partial: boolean } {
	if (typeof gzipBase64 !== "string" || gzipBase64 === "") {
		return { nodes: [], partial: true };
	}
	const compressed = Buffer.from(gzipBase64, "base64");
	const rawBytes = gunzipSync(compressed, { maxOutputLength: MAX_GUNZIP_BYTES });
	const parsed = JSON.parse(rawBytes.toString("utf8")) as unknown;
	let list: unknown[] | undefined;
	let partial = false;
	if (Array.isArray(parsed)) {
		list = parsed;
	} else if (parsed !== null && typeof parsed === "object") {
		const obj = parsed as { nodes?: unknown; partial?: unknown };
		if (Array.isArray(obj.nodes)) list = obj.nodes;
		partial = obj.partial === true;
	}
	if (list === undefined) return { nodes: [], partial: true };
	const nodes: MapNode[] = [];
	for (const row of list) {
		if (nodes.length >= MAX_MAP_NODES) {
			partial = true;
			break;
		}
		const node = parseNode(row);
		if (node !== undefined) nodes.push(node);
	}
	return { nodes, partial };
}
