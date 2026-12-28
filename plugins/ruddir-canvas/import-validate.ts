// Security validation and server-side fetch/read helpers for Blood Canvas Slice 2 imports.

import { readFile, realpath, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, extname, join, sep } from "node:path";

export const IMPORT_URL_TIMEOUT_MS = 10_000;
const FRAME_CHECK_TIMEOUT_MS = 5_000;
export const IMPORT_URL_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
export const IMPORT_FILE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_FILE_EXTENSIONS = [".html", ".htm", ".svg"] as const;
export const ALLOWED_FILE_ROOTS = [join(homedir(), "work"), tmpdir()] as const;

const FORBIDDEN_SEGMENTS = new Set([".ssh", ".config", ".env"]);
const METADATA_HOSTNAMES = new Set(["metadata.google.internal", "metadata.internal", "metadata"]);
const MAX_REDIRECTS = 5;

function normalizeHost(hostname: string): string {
	return hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
}

function isMetadataHost(hostname: string): boolean {
	const host = normalizeHost(hostname);
	if (!host) return true;
	if (METADATA_HOSTNAMES.has(host)) return true;
	// Cloud link-local metadata IP range: 169.254.0.0/16 (includes 169.254.169.254).
	if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
	// IPv6 link-local (fe80::/10) and IPv4-mapped metadata addresses.
	if (host.startsWith("fe80:") || host.startsWith("fe80%")) return true;
	if (host.startsWith("::ffff:169.254.")) return true;
	if (host.startsWith("::ffff:a9fe:")) return true;
	return false;
}

/**
 * Strictly validates an import URL:
 * - Only http: and https: protocols are allowed (rejects file:, javascript:, data:, etc.).
 * - Rejects cloud metadata IPs/hostnames (169.254.169.254, 169.254.x.x, metadata.google.internal, fe80::).
 */
export function validateImportUrl(raw: string): URL {
	const trimmed = raw.trim();
	if (!trimmed) {
		throw new Error("URL is required.");
	}
	if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
		throw new Error("URL contains invalid control characters.");
	}

	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new Error(`Invalid URL: ${trimmed}`);
	}

	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error(`Blocked URL protocol "${parsed.protocol}". Only http: and https: are allowed.`);
	}

	if (isMetadataHost(parsed.hostname)) {
		throw new Error(`Blocked host "${parsed.hostname}". Metadata and link-local addresses are not allowed.`);
	}

	return parsed;
}

function escapeHtmlAttr(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/"/g, "&quot;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

/**
 * Injects <base> into fetched HTML so relative CSS and assets resolve. It is the page's whole address, so links of a
 * page in a folder keep pointing into it. Leaves HTML untouched if a <base> element is already present.
 */
export function injectBaseHref(html: string, pageUrl: string): string {
	const parsed = validateImportUrl(pageUrl);
	const baseHref = parsed.href;
	if (/<base\s/i.test(html)) {
		return html;
	}
	const baseTag = `<base href="${escapeHtmlAttr(baseHref)}">`;
	const headMatch = /<head\b[^>]*>/i.exec(html);
	if (headMatch && headMatch.index !== undefined) {
		const insertAt = headMatch.index + headMatch[0].length;
		return `${html.slice(0, insertAt)}\n${baseTag}${html.slice(insertAt)}`;
	}
	const htmlMatch = /<html\b[^>]*>/i.exec(html);
	if (htmlMatch && htmlMatch.index !== undefined) {
		const insertAt = htmlMatch.index + htmlMatch[0].length;
		return `${html.slice(0, insertAt)}\n<head>${baseTag}</head>${html.slice(insertAt)}`;
	}
	return `${baseTag}\n${html}`;
}

async function readResponseWithLimit(response: Response, maxBytes: number): Promise<string> {
	const clHeader = response.headers.get("content-length");
	if (clHeader !== null) {
		const cl = Number.parseInt(clHeader, 10);
		if (Number.isFinite(cl) && cl > maxBytes) {
			throw new Error(`Snapshot exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`);
		}
	}

	if (!response.body) {
		const text = await response.text();
		if (Buffer.byteLength(text, "utf8") > maxBytes) {
			throw new Error(`Snapshot exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`);
		}
		return text;
	}

	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value) continue;
			total += value.byteLength;
			if (total > maxBytes) {
				await reader.cancel().catch(() => {});
				throw new Error(`Snapshot exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`);
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}

	return Buffer.concat(chunks, total).toString("utf8");
}

/**
 * Fetches a validated http/https URL server-side with a 10s timeout, 2 MB cap,
 * safe redirect re-validation, and <base href="${origin}/"> injection.
 */
export function unreachable(host: string, error: unknown): string {
	return error instanceof Error && error.name === "TimeoutError"
		? `${host} took too long to answer. Try again, or import it live.`
		: `Couldn't reach ${host}. Check the address.`;
}

export async function fetchSnapshotHtml(rawUrl: string): Promise<{ url: string; origin: string; html: string }> {
	let current = validateImportUrl(rawUrl);
	const deadline = Date.now() + IMPORT_URL_TIMEOUT_MS;

	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		const remainingMs = Math.max(100, deadline - Date.now());
		const response = await fetch(current.href, {
			method: "GET",
			redirect: "manual",
			signal: AbortSignal.timeout(remainingMs),
			headers: {
				Accept: "text/html,application/xhtml+xml,image/svg+xml;q=0.9,*/*;q=0.5",
			},
		}).catch((error: unknown) => {
			// fetch says only "fetch failed", which tells the person nothing.
			throw new Error(unreachable(current.host, error), { cause: error });
		});

		if (response.status >= 300 && response.status < 400) {
			const location = response.headers.get("location");
			if (!location) {
				throw new Error(`Redirect response (${response.status}) missing Location header.`);
			}
			if (hop === MAX_REDIRECTS) {
				throw new Error("Too many redirects while fetching URL.");
			}
			current = validateImportUrl(new URL(location, current.href).href);
			continue;
		}

		if (!response.ok) {
			throw new Error(`Failed to fetch URL: HTTP ${response.status} ${response.statusText}`.trim());
		}

		const rawHtml = await readResponseWithLimit(response, IMPORT_URL_MAX_BYTES);
		const html = injectBaseHref(rawHtml, current.href);
		return {
			url: current.href,
			origin: current.origin,
			html,
		};
	}

	throw new Error("Too many redirects while fetching URL.");
}

/**
 * Why a page with `headers` can't be shown in a frame of another site, or undefined when it can (or only the browser can
 * tell, as with a list of allowed hosts).
 */
export function frameRefusal(headers: Headers): string | undefined {
	const ancestors = /(?:^|[;,])\s*frame-ancestors([^;,]*)/i.exec(headers.get("content-security-policy") ?? "")?.[1];
	if (ancestors !== undefined) {
		// With frame-ancestors, browsers ignore X-Frame-Options.
		const sources = ancestors.trim().toLowerCase().split(/\s+/).filter(Boolean);
		return sources.every((source) => source === "'none'" || source === "'self'") ? "frame-ancestors" : undefined;
	}
	const option = headers.get("x-frame-options")?.trim().toLowerCase();
	return option === "deny" || option === "sameorigin" ? "X-Frame-Options" : undefined;
}

/**
 * Throws when the page at `rawUrl` says it refuses to be framed, so an import tells it instead of adding a blank
 * artboard. A page this server can't reach (one only the person's own machine serves) is left to their browser.
 */
export async function assertFrameable(rawUrl: string): Promise<void> {
	let current = validateImportUrl(rawUrl);
	const signal = AbortSignal.timeout(FRAME_CHECK_TIMEOUT_MS);
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		let response: Response;
		try {
			response = await fetch(current.href, { redirect: "manual", signal, headers: { Accept: "text/html,*/*;q=0.5" } });
		} catch {
			return;
		}
		await response.body?.cancel().catch(() => {});
		const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
		if (location !== null) {
			current = validateImportUrl(new URL(location, current.href).href);
			continue;
		}
		if (frameRefusal(response.headers) !== undefined) {
			throw new Error(`${current.host} doesn't let other pages show it live. Choose "Editable HTML Snapshot" instead.`);
		}
		return;
	}
}

function hasForbiddenSegment(pathValue: string): string | null {
	const segments = pathValue.split(/[\\/]+/).filter(Boolean);
	for (const seg of segments) {
		const lower = seg.toLowerCase();
		if (seg === "..") return "..";
		if (FORBIDDEN_SEGMENTS.has(lower) || lower.startsWith(".env.")) {
			return seg;
		}
	}
	return null;
}

function hasAllowedExtension(pathValue: string): boolean {
	const ext = extname(pathValue).toLowerCase();
	return (ALLOWED_FILE_EXTENSIONS as readonly string[]).includes(ext);
}

/**
 * Strictly validates a local HTML/SVG file path:
 * - Rejects ~, .., .env, .env.*, .ssh, .config.
 * - Allows ONLY .html, .htm, .svg extensions.
 * - Resolves via realpath() and requires the result to stay inside ALLOWED_FILE_ROOTS (~/work or OS temp dir).
 * - Re-checks forbidden segments and extension after realpath() to block symlink escapes.
 * - Requires a regular file <= 5 MB.
 */
export async function validateImportFilePath(raw: string): Promise<string> {
	const trimmed = raw.trim();
	if (!trimmed) {
		throw new Error("File path is required.");
	}
	if (trimmed.includes("\0")) {
		throw new Error("File path contains invalid null byte.");
	}
	if (trimmed.startsWith("~")) {
		throw new Error("Home-relative paths (~/) are not allowed. Use an absolute path inside ~/work or OS temp dir.");
	}

	const rawForbidden = hasForbiddenSegment(trimmed);
	if (rawForbidden !== null) {
		throw new Error(`Blocked path segment "${rawForbidden}".`);
	}

	if (!hasAllowedExtension(trimmed)) {
		throw new Error("Unsupported file extension. Only .html, .htm, and .svg files are allowed.");
	}

	let resolved: string;
	try {
		resolved = await realpath(trimmed);
	} catch {
		throw new Error(`File not found or inaccessible: ${trimmed}`);
	}

	const allowedRoots = await Promise.all(
		ALLOWED_FILE_ROOTS.map(async (root) => {
			try {
				return await realpath(root);
			} catch {
				return root;
			}
		}),
	);

	const insideAllowedRoot = allowedRoots.some((root) => {
		const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
		return resolved.startsWith(prefix);
	});
	if (!insideAllowedRoot) {
		throw new Error("Path is outside allowed directories (~/work or OS temp dir).");
	}

	const resolvedForbidden = hasForbiddenSegment(resolved);
	if (resolvedForbidden !== null) {
		throw new Error(`Blocked resolved path segment "${resolvedForbidden}".`);
	}

	if (!hasAllowedExtension(resolved)) {
		throw new Error("Resolved file extension is not allowed. Only .html, .htm, and .svg are permitted.");
	}

	const info = await stat(resolved);
	if (!info.isFile()) {
		throw new Error("Path must point to a regular file.");
	}
	if (info.size > IMPORT_FILE_MAX_BYTES) {
		throw new Error(`File exceeds maximum allowed size (${Math.round(IMPORT_FILE_MAX_BYTES / (1024 * 1024))} MB).`);
	}

	return resolved;
}

export async function readValidatedImportFile(
	raw: string,
): Promise<{ path: string; title: string; content: string; isSvg: boolean }> {
	const resolved = await validateImportFilePath(raw);
	const buf = await readFile(resolved);
	if (buf.byteLength > IMPORT_FILE_MAX_BYTES) {
		throw new Error(`File exceeds maximum allowed size (${Math.round(IMPORT_FILE_MAX_BYTES / (1024 * 1024))} MB).`);
	}
	return {
		path: resolved,
		title: basename(resolved),
		content: buf.toString("utf8"),
		isSvg: extname(resolved).toLowerCase() === ".svg",
	};
}
