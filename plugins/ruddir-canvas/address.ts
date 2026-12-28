// What is typed into + Import, and how a live page's address is kept in an artboard. Pure, so it runs under node --test.

const LIVE_URL_MARKER_RE = /^\s*<!--\s*blood-canvas-live-url:\s*(\S+?)\s*-->/;

/**
 * Wraps a validated http/https URL in a clean HTML comment marker so live reference
 * frames stay compatible with blood_canvasd's existing canvas.json schema.
 */
export function formatLiveUrlMarker(url: string): string {
	const safe = url.trim().replace(/-->/g, "--%3E");
	return `<!-- blood-canvas-live-url: ${safe} -->`;
}

/**
 * Extracts and validates the live URL from an artboard's HTML comment marker.
 * Returns null if the artboard is not a live reference frame or the URL is unsafe.
 */
export function parseLiveUrl(html: string): string | null {
	const match = LIVE_URL_MARKER_RE.exec(html);
	if (!match) return null;
	const candidate = match[1].replace(/--%3E/g, "-->");
	try {
		const parsed = new URL(candidate);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
		return parsed.href;
	} catch {
		return null;
	}
}

/**
 * Auto-detects whether user input in the + Import popover is a URL or a local file path.
 */
export function classifyImportInput(raw: string): "url" | "file" {
	const trimmed = raw.trim();
	if (!trimmed) return "url";
	if (trimmed.startsWith("/") || trimmed.startsWith("~") || trimmed.startsWith("./") || trimmed.startsWith("../")) {
		return "file";
	}
	if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) || /^javascript:/i.test(trimmed) || /^data:/i.test(trimmed)) {
		return "url";
	}
	// Looks like a bare hostname (e.g. example.com or localhost:3000)
	if (/^(localhost|\d{1,3}(?:\.\d{1,3}){3}|[a-zA-Z0-9-]+\.[a-zA-Z]{2,})(:\d+)?(\/|$)/i.test(trimmed)) {
		return "url";
	}
	return "file";
}

/** What was typed as a URL, with a scheme: https, but http for this machine's own dev servers and bare addresses. */
export function withScheme(raw: string): string {
	const trimmed = raw.trim();
	// `localhost:3000` reads as a scheme named "localhost", so only `://` or a known other scheme counts.
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || /^(javascript|data|file|mailto):/i.test(trimmed)) return trimmed;
	const local = /^(localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:]+\])(?=[:/?#]|$)/i.test(trimmed);
	return `${local ? "http" : "https"}://${trimmed}`;
}
