// Pure, browser-safe helpers for validating staged screenshots and deciding when to attach them.

export const ALLOWED_MIMES = ["image/jpeg", "image/png", "image/webp"] as const;
export type AllowedMime = (typeof ALLOWED_MIMES)[number];

/** Hard cap on the raw HTTP request body / decoded image bytes (10 MB). */
export const SCREENSHOT_MAX_BYTES = 10 * 1024 * 1024;

/** Maximum age (ms) for a staged screenshot to be auto-attached when a tab becomes visible. */
export const SCREENSHOT_MAX_AGE_MS = 60_000;

export type StagedPacketLike = {
	readonly seq: number;
	readonly name: string;
	readonly mime: AllowedMime;
	readonly base64: string;
	readonly stagedAt: number;
};

const MIME_SET = new Set<string>(ALLOWED_MIMES);
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

const EXT_BY_MIME: Readonly<Record<AllowedMime, string>> = {
	"image/jpeg": "jpg",
	"image/png": "png",
	"image/webp": "webp",
};

export function isAllowedMime(value: unknown): value is AllowedMime {
	return typeof value === "string" && MIME_SET.has(value);
}

export function sanitizeFilename(name: unknown, mime: AllowedMime): string {
	const ext = EXT_BY_MIME[mime];
	if (typeof name !== "string") return `zight-screenshot.${ext}`;
	const base = name
		.replace(/^.*[/\\]/, "")
		.replace(/[^A-Za-z0-9._-]+/g, "-")
		.replace(/^[.-]+|[.-]+$/g, "")
		.slice(0, 120);
	if (base === "") return `zight-screenshot.${ext}`;
	const lower = base.toLowerCase();
	if (lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".png") || lower.endsWith(".webp")) {
		return base;
	}
	return `${base}.${ext}`;
}

export type ParsedStagePayload =
	| {
			readonly ok: true;
			readonly value: {
				readonly name: string;
				readonly mime: AllowedMime;
				readonly base64: string;
			};
	  }
	| {
			readonly ok: false;
			readonly status: 400 | 413;
			readonly error: string;
	  };

/** Validate `{ name, mime, base64 }` from the staging endpoint. */
export function parseStagePayload(raw: unknown, maxBytes: number = SCREENSHOT_MAX_BYTES): ParsedStagePayload {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
		return { ok: false, status: 400, error: "Expected a JSON object." };
	}
	const record = raw as Record<string, unknown>;
	const mime = record.mime;
	if (!isAllowedMime(mime)) {
		return { ok: false, status: 400, error: "Unsupported image mime type." };
	}
	const rawBase64 = record.base64;
	if (typeof rawBase64 !== "string") {
		return { ok: false, status: 400, error: "Missing base64 image data." };
	}
	const base64 = rawBase64.replace(/\s+/g, "");
	if (base64.length === 0) {
		return { ok: false, status: 400, error: "Empty base64 image data." };
	}
	if (base64.length % 4 !== 0 || !BASE64_RE.test(base64)) {
		return { ok: false, status: 400, error: "Invalid base64 image data." };
	}
	const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
	const decodedBytes = Math.floor((base64.length * 3) / 4) - padding;
	if (decodedBytes <= 0) {
		return { ok: false, status: 400, error: "Empty image payload." };
	}
	if (decodedBytes > maxBytes) {
		return { ok: false, status: 413, error: "Image payload exceeds maximum allowed size." };
	}
	return {
		ok: true,
		value: {
			name: sanitizeFilename(record.name, mime),
			mime,
			base64,
		},
	};
}

/** Decide whether a newly observed staged screenshot should be attached into the active composer. */
export function shouldStageScreenshot(args: {
	readonly enabled: boolean;
	readonly visible: boolean;
	readonly packet: StagedPacketLike | null;
	readonly lastClaimedSeq: number;
	readonly claimedInMemory: ReadonlySet<number>;
	readonly now: number;
	readonly maxAgeMs?: number;
}): boolean {
	if (!args.enabled || !args.visible || args.packet === null) return false;
	if (args.packet.seq <= args.lastClaimedSeq) return false;
	if (args.claimedInMemory.has(args.packet.seq)) return false;
	const maxAge = args.maxAgeMs ?? SCREENSHOT_MAX_AGE_MS;
	if (args.now - args.packet.stagedAt > maxAge) return false;
	return true;
}

/** Convert base64 string into a browser `File` object suitable for `composer.attach([file])`. */
export function base64ToFile(name: string, mime: AllowedMime, base64: string): File {
	const raw = atob(base64);
	const bytes = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
	return new File([bytes], name, { type: mime });
}
