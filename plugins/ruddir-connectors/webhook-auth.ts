// Who may post to the webhook. Apart from `helpers.ts` because it needs Node's crypto, which the page's bundle can't have.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isDeliveryId } from "./helpers.ts";

const CLOCK_SKEW_MS = 5 * 60_000;

/** Whether two secrets are the same, in constant time whatever their lengths. */
export function sameSecret(expected: string, provided: string): boolean {
	if (expected === "" || provided === "") return false;
	const digest = (text: string) => createHash("sha256").update(text).digest();
	return timingSafeEqual(digest(expected), digest(provided));
}

/** The bridge's signature: `sha256=` and the HMAC of `<timestamp>.<deliveryId>.<body>`. */
export function signBody(secret: string, timestamp: string, deliveryId: string, body: Uint8Array): string {
	return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${deliveryId}.`).update(body).digest("hex")}`;
}

/**
 * Checks a request against `secret`: the bridge's HMAC headers when it carries a signature (which then must hold), else
 * the secret itself in `x-ruddir-webhook-secret` or `Authorization: Bearer`. `deliveryId`: the header's, if any; for a
 * signed request it is the signed one.
 */
export function verifyWebhook(
	secret: string,
	headers: Pick<Headers, "get">,
	body: Uint8Array,
	now: number,
): { readonly ok: false } | { readonly ok: true; readonly deliveryId: string | undefined } {
	if (secret === "") return { ok: false };
	const header = headers.get("x-openbot-delivery-id") ?? headers.get("x-ruddir-delivery-id") ?? undefined;
	const signature = headers.get("x-openbot-signature");
	if (signature !== null) {
		const timestamp = headers.get("x-openbot-timestamp") ?? "";
		const deliveryId = headers.get("x-openbot-delivery-id");
		if (!/^\d{1,12}$/.test(timestamp) || !isDeliveryId(deliveryId)) return { ok: false };
		if (Math.abs(Number(timestamp) * 1000 - now) > CLOCK_SKEW_MS) return { ok: false };
		return sameSecret(signBody(secret, timestamp, deliveryId, body), signature.trim().toLowerCase())
			? { ok: true, deliveryId }
			: { ok: false };
	}
	const bearer = /^Bearer\s+(\S+)$/i.exec(headers.get("authorization")?.trim() ?? "")?.[1];
	const provided = headers.get("x-ruddir-webhook-secret")?.trim() || bearer || "";
	return sameSecret(secret, provided) ? { ok: true, deliveryId: header } : { ok: false };
}
