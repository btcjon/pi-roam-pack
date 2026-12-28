// The phone's keys as the server sees them: only public ones. Plain functions, so plain node tests them.

import {
	createCipheriv,
	createHash,
	createPublicKey,
	diffieHellman,
	generateKeyPairSync,
	hkdfSync,
	type KeyObject,
	randomBytes,
	verify,
} from "node:crypto";

/** What every signature of the phone starts with, so that nothing it signs elsewhere counts here. */
export const SIGNED_PREFIX = "ruddir-phone/1\n";
const SEAL_INFO = "ruddir-phone/seal/1";

export const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");

/** A P-256 public key from its 65 raw bytes (0x04, x, y). Throws for anything else. */
function p256(raw: string): KeyObject {
	const bytes = Buffer.from(raw, "base64url");
	if (bytes.length !== 65 || bytes[0] !== 4) throw new Error("phone: not a P-256 key");
	return createPublicKey({
		format: "jwk",
		key: { kty: "EC", crv: "P-256", x: b64(bytes.subarray(1, 33)), y: b64(bytes.subarray(33)) },
	});
}

/** An X25519 public key from its 32 raw bytes. Throws for anything else. */
function x25519(raw: string): KeyObject {
	const bytes = Buffer.from(raw, "base64url");
	if (bytes.length !== 32) throw new Error("phone: not an X25519 key");
	return createPublicKey({ format: "jwk", key: { kty: "OKP", crv: "X25519", x: b64(bytes) } });
}

export function isSigned(payload: string, signature: string, key: string): boolean {
	try {
		return verify("sha256", Buffer.from(SIGNED_PREFIX + payload), p256(key), Buffer.from(signature, "base64url"));
	} catch {
		return false;
	}
}

export function isSealKey(key: string): boolean {
	try {
		x25519(key);
		return true;
	} catch {
		return false;
	}
}

/**
 * `text` for the holder of `key` alone: ephemeral X25519, HKDF-SHA256, ChaCha20-Poly1305. As base64url: the ephemeral
 * public key (32 bytes), the nonce (12), the ciphertext and its tag (16).
 */
export function seal(text: string, key: string): string {
	const to = x25519(key);
	const mine = generateKeyPairSync("x25519");
	const publicKey = Buffer.from((mine.publicKey.export({ format: "jwk" }) as { x: string }).x, "base64url");
	const shared = diffieHellman({ privateKey: mine.privateKey, publicKey: to });
	const salt = Buffer.concat([publicKey, Buffer.from(key, "base64url")]);
	const secret = Buffer.from(hkdfSync("sha256", shared, salt, SEAL_INFO, 32));
	const nonce = randomBytes(12);
	const cipher = createCipheriv("chacha20-poly1305", secret, nonce, { authTagLength: 16 });
	const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
	return b64(Buffer.concat([publicKey, nonce, sealed, cipher.getAuthTag()]));
}

export const digest = (text: string) => createHash("sha256").update(text).digest("base64url");
export const newId = () => randomBytes(16).toString("base64url");
