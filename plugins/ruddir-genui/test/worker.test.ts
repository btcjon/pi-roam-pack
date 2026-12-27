// The three tools through a real worker and server: rendered, patched, read back by the page's object.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [ROOT] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

/** Runs `code` as the agent's script; what it returned. */
async function script(code: string): Promise<string> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Go.", context)).status, "done");
	return h.results().at(-1)!.text;
}

it("renders both languages, patches in place, refuses what is wrong, and guides", async () => {
	const answer = await script(`
		const t = tools;
		const lang = await t.ruddir__genui__tools__render_ui({ ui: '$rows = [["API","slow"]]\\nroot = Table(["A","B"], $rows)' });
		const json = await t.ruddir__genui__tools__render_ui({ ui: { version: "1.0", createSurface: { surfaceId: "m", components: [{ id: "root", component: "Text", text: "x" }] } } });
		const bad = await t.ruddir__genui__tools__render_ui({ ui: 'root = Nope("x")' });
		const first = await t.ruddir__genui__tools__update_ui({ surface: lang.surface, patches: [{ op: "set", path: "/rows/0/1", value: "ok" }, { op: "append", path: "/rows", value: ["DB", "ok"] }] });
		let refused = "";
		try { await t.ruddir__genui__tools__update_ui({ surface: lang.surface, patches: [{ op: "remove", path: "/rows/0" }, { op: "remove", path: "/gone" }] }); }
		catch (error) { refused = String(error.message ?? error); }
		const again = await t.ruddir__genui__tools__update_ui({ surface: lang.surface, patches: [{ op: "remove", path: "/rows/1" }] });
		let other = "";
		try { await t.ruddir__genui__tools__update_ui({ surface: "ui_nobodys", patches: [{ op: "set", path: "/a", value: 1 }] }); }
		catch (error) { other = String(error.message ?? error); }
		const { text } = await t.ruddir__genui__tools__guide({});
		return JSON.stringify({
			formats: [lang.format, json.format], block: lang.block.includes(lang.surface), differ: lang.surface !== json.surface,
			bad: [bad.ok, bad.errors[0]], revisions: [first.revision, again.revision], refused, other: other.includes("no UI"), guide: text.length,
		});
	`);
	const said = JSON.parse(/\{.*\}/s.exec(answer)![0]) as Record<string, unknown>;
	assert.deepEqual(said.formats, ["openui", "a2ui"], answer);
	assert.deepEqual([said.block, said.differ, said.other], [true, true, true]);
	assert.deepEqual(said.bad, [false, "line 1: there is no component Nope"]);
	// The refused call changed nothing: the next is revision 3, and row 1 was still there to remove.
	assert.deepEqual(said.revisions, [2, 3]);
	assert.match(said.refused as string, /nothing changed.*patch 2/);
	assert.ok((said.guide as number) < 4200);
	assert.ok(JSON.stringify([...h.sections()]).includes("ruddir__genui__tools__render_ui"));
});
