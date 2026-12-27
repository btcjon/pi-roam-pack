// The rail's first icon on page stand-ins: it follows Mia's session, also when another chat takes its place.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type PluginName } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { captionsOf, dialsOf, QUOTAS } from "../quota.ts";
import railWeb from "../web.tsx";

const SESSION = ids.kind("pi.sessions.session");
const pi = ids.workspace("pi");

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

const href = () => document.querySelector('[data-ruddir-rail-item="mia"]')?.getAttribute("href") ?? "";

async function goesTo(workspace: string) {
	for (let n = 0; n < 300 && !href().includes(workspace); n += 1) await new Promise((next) => setTimeout(next, 10));
	assert.ok(href().includes(workspace), `${workspace} in ${href()}`);
}

it("opens the session named Mia, and the one that replaces it", async () => {
	page = await pageStandIns(
		{
			as: { person: ids.person("owner"), name: "Owner", owner: true },
			builtIns: ["things"],
			facets: [{ name: "ruddir-rail" as PluginName, facet: railWeb }],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [
					{ workspace: ids.workspace("planner-1"), kind: SESSION, name: "Planner" },
					{ workspace: ids.workspace("mia-1"), kind: SESSION, name: "Mia" },
				],
			},
			allowWarnings: "the rail reads plugins this page has no stand-ins for",
		},
		context,
	);
	page.render(null);
	await goesTo("mia-1");
	page.behavior.removeChild(ids.workspace("mia-1"));
	page.behavior.addChild(pi, { workspace: ids.workspace("mia-2"), kind: SESSION, name: "Mia" });
	await goesTo("mia-2");
});

it("maps google-ai-ultra Gemini 5h and 7d windows onto the Google rail ring", () => {
	const google = QUOTAS.find((q) => q.name === "google");
	assert.ok(google);
	assert.deepEqual(google.providers, ["google-ai-ultra"]);
	assert.equal(google.mark, "pi.providers.google-ai-ultra");

	const windows = [
		{
			limitName: "Gemini",
			meteredFeature: null,
			kind: "secondary" as const,
			usedPercent: 4,
			durationSeconds: 604_800,
			resetsAt: "2026-12-26T21:51:22Z",
		},
		{
			limitName: "Gemini",
			meteredFeature: null,
			kind: "primary" as const,
			usedPercent: 2.4,
			durationSeconds: 18_000,
			resetsAt: "2026-12-26T14:28:45Z",
		},
		{
			limitName: "Claude / GPT",
			meteredFeature: "Claude / GPT",
			kind: "primary" as const,
			usedPercent: 50,
			durationSeconds: 18_000,
			resetsAt: null,
		},
	];
	const now = Date.parse("2026-12-26T11:27:00Z");
	const dials = dialsOf(windows, now);
	assert.equal(dials.length, 2);
	assert.equal(dials[0]?.percent, 96);
	assert.equal(dials[1]?.percent, 98);
	assert.deepEqual(captionsOf(windows), [
		{ window: "5h", percent: 98 },
		{ window: "7d", percent: 96 },
	]);
});
