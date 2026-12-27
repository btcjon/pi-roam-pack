// Image path and URL validation shared by the browser renderer and the server's `/x/ruddir.genui/img` route.
// No Node imports here so it bundles cleanly into the web surface.

export const IMAGE_ROUTE = "/x/ruddir.genui/img";
export const IMAGE_MAX_BYTES = 25 * 1024 * 1024;

export const ALLOWED_IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif": "image/gif",
};

/** Allowed root directories on primary-host for local inline images. Every entry ends with `/`. */
export const ALLOWED_IMAGE_ROOTS: readonly string[] = ["/home/dev/work/", "/tmp/", "/home/dev/.local/share/pi/"];

const BLOCKED_SEGMENTS = new Set([".ssh", ".config", ".gnupg", ".aws", ".netrc", ".env"]);
const BLOCKED_FILENAMES =
	/(?:^|\/)(?:\.env(?:\..*)?|credentials(?:\..*)?|secrets(?:\..*)?|id_rsa.*|id_ed25519.*|\.npmrc|\.pypirc)$/i;

/** Returns the MIME type if `filePath` ends with an allowed raster image extension (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`). */
export function imageMimeOf(filePath: string): string | undefined {
	const lower = filePath.toLowerCase();
	const dot = lower.lastIndexOf(".");
	if (dot < 0) return undefined;
	return ALLOWED_IMAGE_EXTENSIONS[lower.slice(dot)];
}

/** Lexically normalize a POSIX path without Node's `path` module. */
function normalizePosix(input: string): string {
	const isAbs = input.startsWith("/");
	const parts: string[] = [];
	for (const part of input.split("/")) {
		if (part === "" || part === ".") continue;
		if (part === "..") parts.pop();
		else parts.push(part);
	}
	return `${isAbs ? "/" : ""}${parts.join("/")}`;
}

export type LocalImageCheck =
	| { readonly ok: true; readonly path: string; readonly mime: string }
	| { readonly ok: false; readonly reason: string };

/**
 * Validate a local filesystem path for inline image serving.
 * Checks: absolute, no null bytes, no `..` traversal, no blocked secret segments/names,
 * allowed root prefix, and allowed raster extension (no `.svg`).
 */
export function checkLocalImagePath(rawPath: string): LocalImageCheck {
	const trimmed = rawPath.trim();
	if (trimmed === "") return { ok: false, reason: "empty path" };
	if (trimmed.includes("\0")) return { ok: false, reason: "null byte in path" };
	if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return { ok: false, reason: "path must be absolute" };
	if (trimmed.includes("\\")) return { ok: false, reason: "backslashes not allowed" };

	// Reject any raw `..` segment before normalization (prevents traversal attempts even if they land back inside root).
	const rawSegments = trimmed.split("/");
	if (rawSegments.includes("..")) return { ok: false, reason: "path traversal not allowed" };

	const normalized = normalizePosix(trimmed);
	const mime = imageMimeOf(normalized);
	if (mime === undefined)
		return { ok: false, reason: "unsupported image extension (allowed: .png, .jpg, .jpeg, .webp, .gif)" };

	const segments = normalized.split("/");
	for (const seg of segments) {
		if (seg === "") continue;
		const lower = seg.toLowerCase();
		if (BLOCKED_SEGMENTS.has(lower) || lower.startsWith(".env.")) {
			return { ok: false, reason: "blocked path segment" };
		}
	}
	if (BLOCKED_FILENAMES.test(normalized)) return { ok: false, reason: "blocked filename" };

	const inAllowedRoot = ALLOWED_IMAGE_ROOTS.some((root) => normalized.startsWith(root));
	if (!inAllowedRoot) return { ok: false, reason: "path outside allowed image directories" };

	return { ok: true, path: normalized, mime };
}

/**
 * Checks whether an already-realpath-resolved path is still strictly inside an allowed root
 * and has no blocked segments/filenames.
 */
export function isAllowedRealPath(realPath: string, allowedRealRoots: readonly string[]): boolean {
	if (!realPath.startsWith("/") || realPath.includes("\0")) return false;
	if (imageMimeOf(realPath) === undefined) return false;
	const segments = realPath.split("/");
	for (const seg of segments) {
		if (seg === "") continue;
		const lower = seg.toLowerCase();
		if (BLOCKED_SEGMENTS.has(lower) || lower.startsWith(".env.")) return false;
	}
	if (BLOCKED_FILENAMES.test(realPath)) return false;
	return allowedRealRoots.some((root) => {
		const prefix = root.endsWith("/") ? root : `${root}/`;
		return realPath.startsWith(prefix);
	});
}

const URL_TOKEN_PARAM = "pi-roam-token";

/**
 * Returns `true` when `rawUrl` targets this plugin's authenticated local image route
 * and does not already carry a URL sign-in token query parameter.
 */
export function needsSignedImageUrl(rawUrl: string): boolean {
	const url = rawUrl.trim();
	if (url === "") return false;
	if (ALLOWED_IMAGE_ROOTS.some((root) => url.startsWith(root))) return checkLocalImagePath(url).ok;
	if (url.startsWith(`${IMAGE_ROUTE}?`)) return !url.includes(`${URL_TOKEN_PARAM}=`);
	return false;
}

/**
 * Append the query parameters of an unsigned `IMAGE_ROUTE?...` URL onto a signed media URL
 * returned by `signIns.urlToken` (e.g. `/x/ruddir.genui/img?pi-roam-token=<token>`).
 */
function withSignedMediaUrl(routeUrl: string, signedMediaUrl: string): string {
	const q = routeUrl.indexOf("?");
	if (q < 0) return signedMediaUrl;
	const query = routeUrl.slice(q + 1);
	if (query === "") return signedMediaUrl;
	const sep = signedMediaUrl.includes("?") ? "&" : "?";
	return `${signedMediaUrl}${sep}${query}`;
}

/**
 * Turn an `Image` component's `url` prop into a safe browser `<img src>` value, or `undefined`
 * if it must NOT be rendered as an `<img>`.
 *
 * Accepts:
 * - Local absolute paths on primary-host under allowed roots (rewritten to `/x/ruddir.genui/img?path=...`,
 *   signed with `signedMediaUrl` when provided so `<img>` authenticates without an Authorization header).
 * - Same-origin HTTP routes (`/x/...`).
 * - `data:image/(png|jpeg|gif|webp|avif)[;,]...` (no SVG data URLs).
 * - `https://...` URLs.
 */
export function resolveImageSrc(rawUrl: string, signedMediaUrl?: string): string | undefined {
	const url = rawUrl.trim();
	if (url === "") return undefined;

	// Local filesystem path on primary-host -> same-origin plugin image route.
	const isLocalRoot = ALLOWED_IMAGE_ROOTS.some((root) => url.startsWith(root));
	if (isLocalRoot) {
		const checked = checkLocalImagePath(url);
		if (!checked.ok) return undefined;
		const unsigned = `${IMAGE_ROUTE}?path=${encodeURIComponent(checked.path)}`;
		return signedMediaUrl === undefined ? unsigned : withSignedMediaUrl(unsigned, signedMediaUrl);
	}

	// Already a same-origin HTTP route (e.g. `/x/ruddir.genui/img?...`).
	if (/^\/(?!\/)/.test(url)) {
		// Reject other absolute local filesystem paths like `/etc/passwd` or `/home/dev/.ssh/id_rsa.png`.
		if (/^\/(?:home|root|etc|var|usr|opt|proc|sys|dev|boot|mnt|media)\//.test(url)) return undefined;
		if (signedMediaUrl !== undefined && url.startsWith(`${IMAGE_ROUTE}?`) && !url.includes(`${URL_TOKEN_PARAM}=`)) {
			return withSignedMediaUrl(url, signedMediaUrl);
		}
		return url;
	}

	// Raster data URLs only (no svg+xml).
	if (/^data:image\/(png|jpeg|gif|webp|avif)[;,]/i.test(url)) return url;

	// Safe HTTPS URLs.
	if (/^https:\/\/[^\s]+$/i.test(url)) return url;

	return undefined;
}
