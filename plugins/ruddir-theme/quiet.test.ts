import assert from "node:assert/strict";
import { it } from "node:test";
import { endOf, isNote } from "./quiet.ts";

const REPORT = '[offload] Task t212 "Remove restrictions (all)" done after 37s (7 turns, 9 tool calls, $0.12).\n\nDone.';

it("knows a machine's note by its first words", () => {
	for (const text of [REPORT, "[scratchpad] A report from running background tasks (…):", "\n[Routine: Morning Pulse (schedule)]\n\nCheck…"])
		assert.ok(isNote(text), text);
});

it("leaves every other message alone", () => {
	for (const text of [
		"",
		"Done. The [offload] cards are gone.",
		"[offloading] is a word",
		"[External Bot · Grok]\nHello",
		"[Ruddir Work Dispatch · W-12]",
		'Answer to your question "Blue?":\nYes',
		"Approved by Owner.",
	])
		assert.ok(!isNote(text), text);
});

it("says how a task ended, and nothing it can't read", () => {
	assert.deepEqual(endOf(REPORT), { took: "37s", trouble: false });
	assert.deepEqual(endOf('[offload] Task t3 "A" failed after 12m05s (3 turns).'), { took: "12m05s", trouble: true });
	assert.deepEqual(endOf('[offload] Task t3 "A" interrupted after 1h02m (3 turns).'), { took: "1h02m", trouble: true });
	assert.deepEqual(endOf("[scratchpad] New entries"), { took: "", trouble: false });
});
