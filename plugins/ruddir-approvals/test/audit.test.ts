import assert from "node:assert/strict";
import { it } from "node:test";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { auditEntry, decisionOf, withEntry, withoutSecrets } from "../audit.ts";
import { discussNote } from "../checks.ts";

const settled = { request: "r1" as never, at: ids.epochMs(1_000) };
const answered = (result: { approved: boolean; note?: string }) =>
	decisionOf({ ...settled, kind: "resolved", result, answers: [] });

it("reads the decision from the request's outcome", () => {
	assert.deepEqual(answered({ approved: true }), { decision: "approved" });
	assert.deepEqual(answered({ approved: false, note: "no" }), { decision: "declined", note: "no" });
	assert.deepEqual(decisionOf({ ...settled, kind: "declined", by: ids.person("p"), why: "later" }), {
		decision: "declined",
		note: "later",
	});
	assert.deepEqual(decisionOf({ ...settled, kind: "expired", answers: [] }), { decision: "expired" });
});

it("records nothing that Owner has not decided", () => {
	assert.equal(answered({ approved: false, note: discussNote("why $49?") }), undefined);
	assert.equal(decisionOf({ ...settled, kind: "closed", why: "withdrawn" }), undefined);
	assert.equal(decisionOf({ kind: "open" }), undefined);
	assert.equal(decisionOf({ kind: "gone" }), undefined);
});

it("leaves secrets out and ordinary words in", () => {
	const key = "a1B2".repeat(9);
	for (const secret of [
		`sk-proj-${key}`,
		`ghp_${key}`,
		`Bearer ${key}`,
		`password=hunter2`,
		`API_KEY: "short"`,
		`--token abc`,
		`postgres://u:pw@db/x`,
		key,
	]) {
		const kept = withoutSecrets(`Send ${secret} to Al`);
		assert.match(kept, /^Send .*\[hidden\].* to Al$|^Send .*\[hidden\]/, secret);
		for (const part of ["hunter2", "short", "abc", "u:pw", key]) assert.ok(!kept.includes(part), kept);
	}
	const plain = "Pay $49.00/mo to alice@example.com for https://example.com/plans/team-2026, token budget 5";
	assert.equal(withoutSecrets(plain), plain);
});

it("says nothing about a request from a private place", () => {
	const about = { request: "r1", at: 1_000, session: "s1", category: "spend", summary: "Pay Dr. Smith", secluded: true } as const;
	const entry = auditEntry(about, { decision: "approved", note: "for the knee" });
	assert.doesNotMatch(JSON.stringify(entry), /Smith|knee/);
	assert.equal(entry.id, "R2-r1");
});

it("keeps one entry per request, also when its call runs again", () => {
	const about = { request: "r1", at: 1_000, session: "s1", category: "spend", summary: "Pay", secluded: false } as const;
	const entry = auditEntry(about, { decision: "approved" });
	const once = withEntry([], entry);
	assert.deepEqual(withEntry(once, entry), once);
	assert.equal(withEntry(once, auditEntry({ ...about, request: "r2" }, { decision: "declined" })).length, 2);
});
