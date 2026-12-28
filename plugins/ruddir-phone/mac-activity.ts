// Fast, read-only macOS HID idle check via SSH with 15s in-memory cache.
// `< 180s` idle means the user is active at their Mac (suppress phone push); SSH errors/timeouts fail open.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export const MAC_ACTIVE_THRESHOLD_SECONDS = 180;
export const MAC_ACTIVITY_CACHE_MS = 15_000;
const SSH_COMMAND = "ioreg -c IOHIDSystem | awk '/HIDIdleTime/ {print int($NF/1000000000); exit}'";

export interface MacSuppression {
	readonly suppressed: boolean;
	readonly reason?: "active_at_mac";
	readonly idleSeconds?: number;
}

export type MacIdleProbe = () => Promise<number | undefined>;
export type MacActivityCheck = () => Promise<MacSuppression>;

/** Queries macOS HID idle seconds via fast read-only SSH. Fails open (`undefined`) on error or timeout. */
export async function probeMacIdleSeconds(): Promise<number | undefined> {
	try {
		const { stdout } = await run(
			"ssh",
			["-o", "ConnectTimeout=2", "-o", "BatchMode=yes", "mac", SSH_COMMAND],
			{ timeout: 4_000 },
		);
		const trimmed = stdout.trim();
		if (!/^\d+$/.test(trimmed)) return undefined;
		const idleSeconds = Number.parseInt(trimmed, 10);
		return Number.isFinite(idleSeconds) && idleSeconds >= 0 ? idleSeconds : undefined;
	} catch {
		return undefined;
	}
}

/** Creates a cached at-Mac check: `< thresholdSeconds` suppresses; probe failure fails open. */
export function createMacActivityCheck(
	probe: MacIdleProbe = probeMacIdleSeconds,
	{
		thresholdSeconds = MAC_ACTIVE_THRESHOLD_SECONDS,
		cacheMs = MAC_ACTIVITY_CACHE_MS,
		now = Date.now,
	}: { thresholdSeconds?: number; cacheMs?: number; now?: () => number } = {},
): MacActivityCheck {
	let cachedAt = Number.NEGATIVE_INFINITY;
	let cachedValue: MacSuppression = { suppressed: false };
	let inflight: Promise<MacSuppression> | undefined;

	return async () => {
		const ts = now();
		if (ts - cachedAt < cacheMs) return cachedValue;
		if (inflight !== undefined) return inflight;

		inflight = (async () => {
			try {
				const idleSeconds = await probe();
				const result: MacSuppression =
					idleSeconds !== undefined && idleSeconds < thresholdSeconds
						? { suppressed: true, reason: "active_at_mac", idleSeconds }
						: { suppressed: false, ...(idleSeconds !== undefined ? { idleSeconds } : {}) };
				cachedValue = result;
				cachedAt = now();
				return result;
			} finally {
				inflight = undefined;
			}
		})();

		return inflight;
	};
}

export const checkMacActivity: MacActivityCheck = createMacActivityCheck();
