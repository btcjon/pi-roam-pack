// Shared-secret helpers for authenticating the Mac Zight LaunchAgent (never logs or prints secrets).

import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Ensure `tokenPath` exists with a 32-byte random hex secret and mode 0600. Returns the trimmed secret. */
export function ensureTokenFile(tokenPath: string): string {
	if (existsSync(tokenPath)) {
		const existing = readFileSync(tokenPath, "utf8").trim();
		if (existing.length > 0) {
			try {
				chmodSync(tokenPath, 0o600);
			} catch {
				// Best effort if already restricted by owner/FS.
			}
			return existing;
		}
	}
	mkdirSync(dirname(tokenPath), { recursive: true });
	const secret = randomBytes(32).toString("hex");
	writeFileSync(tokenPath, `${secret}\n`, { mode: 0o600 });
	chmodSync(tokenPath, 0o600);
	return secret;
}

/** Constant-time comparison of an expected secret and an incoming `X-Zight-Token` header value. */
export function verifyZightToken(expected: string, provided: string | null | undefined): boolean {
	if (expected.length === 0 || typeof provided !== "string") return false;
	const clean = provided.trim();
	if (clean.length === 0) return false;
	const a = Buffer.from(expected, "utf8");
	const b = Buffer.from(clean, "utf8");
	if (a.length !== b.length) return false;
	return timingSafeEqual(a, b);
}
