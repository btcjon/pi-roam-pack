import { timingSafeEqual } from "node:crypto";

export function verifyWebhookSecret(expected: string, provided: string | null | undefined): boolean {
	if (!expected || !provided) return false;
	const a = Buffer.from(expected.trim(), "utf8");
	const b = Buffer.from(provided.trim(), "utf8");
	if (a.length === 0 || a.length !== b.length) return false;
	return timingSafeEqual(a, b);
}

export function extractWebhookToken(
	headers: Headers | Record<string, string | readonly string[] | undefined>,
): string | null {
	const read = (key: string): string | undefined => {
		if (typeof (headers as Headers).get === "function") {
			return (headers as Headers).get(key) ?? undefined;
		}
		const val = (headers as Record<string, string | readonly string[] | undefined>)[key];
		return typeof val === "string" ? val : undefined;
	};
	const direct = read("x-ruddir-webhook-secret");
	if (direct?.trim()) return direct.trim();
	const auth = read("authorization");
	if (auth) {
		const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
		if (m?.[1]) return m[1].trim();
	}
	return null;
}
