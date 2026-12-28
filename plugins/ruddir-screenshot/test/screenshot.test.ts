import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ensureTokenFile, verifyZightToken } from "../auth.ts";
import { parseStagePayload, sanitizeFilename, shouldStageScreenshot } from "../helpers.ts";

test("ensureTokenFile generates 32-byte hex with 0600 perms and persists across calls", () => {
	const dir = mkdtempSync(join(tmpdir(), "ruddir-screenshot-test-"));
	const tokenPath = join(dir, "zight-to-pi.token");
	try {
		const first = ensureTokenFile(tokenPath);
		assert.match(first, /^[0-9a-f]{64}$/);
		const mode = statSync(tokenPath).mode & 0o777;
		assert.equal(mode, 0o600);
		assert.equal(readFileSync(tokenPath, "utf8").trim(), first);

		const second = ensureTokenFile(tokenPath);
		assert.equal(second, first);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("verifyZightToken accepts only exact matching token", () => {
	const secret = "a".repeat(64);
	assert.equal(verifyZightToken(secret, secret), true);
	assert.equal(verifyZightToken(secret, ` ${secret}\n`), true);
	assert.equal(verifyZightToken(secret, undefined), false);
	assert.equal(verifyZightToken(secret, null), false);
	assert.equal(verifyZightToken(secret, ""), false);
	assert.equal(verifyZightToken(secret, "b".repeat(64)), false);
	assert.equal(verifyZightToken(secret, "a".repeat(63)), false);
	assert.equal(verifyZightToken("", "a".repeat(64)), false);
});

test("sanitizeFilename strips directories and ensures safe image extension", () => {
	assert.equal(sanitizeFilename("../../evil/Shot 1.png", "image/png"), "Shot-1.png");
	assert.equal(sanitizeFilename("capture", "image/jpeg"), "capture.jpg");
	assert.equal(sanitizeFilename("", "image/webp"), "zight-screenshot.webp");
	assert.equal(sanitizeFilename(undefined, "image/jpeg"), "zight-screenshot.jpg");
});

test("parseStagePayload validates mime, base64, and byte size cap", () => {
	const tinyPng = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
	const ok = parseStagePayload({ name: "shot.png", mime: "image/png", base64: tinyPng });
	assert.equal(ok.ok, true);
	if (ok.ok) {
		assert.equal(ok.value.name, "shot.png");
		assert.equal(ok.value.mime, "image/png");
		assert.equal(ok.value.base64, tinyPng);
	}

	const badMime = parseStagePayload({ name: "x.svg", mime: "image/svg+xml", base64: tinyPng });
	assert.equal(badMime.ok, false);
	if (!badMime.ok) assert.equal(badMime.status, 400);

	const badBase64 = parseStagePayload({ name: "x.jpg", mime: "image/jpeg", base64: "not-base64!!!" });
	assert.equal(badBase64.ok, false);
	if (!badBase64.ok) assert.equal(badBase64.status, 400);

	const tooBig = parseStagePayload(
		{ name: "big.png", mime: "image/png", base64: Buffer.alloc(1024).toString("base64") },
		512,
	);
	assert.equal(tooBig.ok, false);
	if (!tooBig.ok) assert.equal(tooBig.status, 413);
});

test("shouldStageScreenshot gates on enabled, visible, dedupe, and freshness", () => {
	const packet = { seq: 5, name: "s.jpg", mime: "image/jpeg" as const, base64: "AAAA", stagedAt: 100_000 };

	assert.equal(
		shouldStageScreenshot({
			enabled: true,
			visible: true,
			packet,
			lastClaimedSeq: 4,
			claimedInMemory: new Set(),
			now: 110_000,
		}),
		true,
	);

	// Off
	assert.equal(
		shouldStageScreenshot({
			enabled: false,
			visible: true,
			packet,
			lastClaimedSeq: 4,
			claimedInMemory: new Set(),
			now: 110_000,
		}),
		false,
	);

	// Hidden tab
	assert.equal(
		shouldStageScreenshot({
			enabled: true,
			visible: false,
			packet,
			lastClaimedSeq: 4,
			claimedInMemory: new Set(),
			now: 110_000,
		}),
		false,
	);

	// Already claimed via localStorage
	assert.equal(
		shouldStageScreenshot({
			enabled: true,
			visible: true,
			packet,
			lastClaimedSeq: 5,
			claimedInMemory: new Set(),
			now: 110_000,
		}),
		false,
	);

	// Already claimed in memory
	assert.equal(
		shouldStageScreenshot({
			enabled: true,
			visible: true,
			packet,
			lastClaimedSeq: 0,
			claimedInMemory: new Set([5]),
			now: 110_000,
		}),
		false,
	);

	// Stale
	assert.equal(
		shouldStageScreenshot({
			enabled: true,
			visible: true,
			packet,
			lastClaimedSeq: 0,
			claimedInMemory: new Set(),
			now: 200_000,
			maxAgeMs: 60_000,
		}),
		false,
	);
});
