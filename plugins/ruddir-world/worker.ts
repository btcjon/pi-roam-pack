import { arr, defineFacet, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { WorldBucket, WorldCategory, WorldEntry, WorldId, WorldKind } from "./contract.ts";

export default defineFacet((_host, self) => {
	thingTools(self, WorldKind, {
		description:
			"Ruddir Memory & World Context: search durable Projects, Decisions, Preferences, Systems, and People, triage into buckets (durable/review/ephemeral), pin new durable facts (never secrets), and sync with Hindsight.",
		tools: () => [searchTool(), rememberTool(), triageTool(), syncHindsightTool()],
	});
});

function searchTool() {
	return defineTool({
		name: "search",
		description: "Searches Ruddir World Context entries by keyword, category, and/or bucket.",
		parameters: obj({
			brain: WorldId,
			query: opt(str({ max: 200 })),
			category: opt(WorldCategory),
			bucket: opt(WorldBucket),
		}),
		structuredOutputSchema: obj({ entries: arr(WorldEntry) }),
		replay: "safe",
		execute: async ({ brain, query, category, bucket }, _api, context) =>
			answered({
				entries: await chord(async (ctx) => {
					const all = (await getThingWith(WorldKind, brain, "read", ctx)).entries.value;
					const q = (query ?? "").trim().toLowerCase();
					return all.filter((e) => {
						if (category && e.category !== category) return false;
						if (bucket && e.bucket !== bucket) return false;
						if (!q) return true;
						return (
							e.title.toLowerCase().includes(q) ||
							e.summary.toLowerCase().includes(q) ||
							e.tags.some((t) => t.includes(q))
						);
					});
				}, context),
			}),
	});
}

function rememberTool() {
	return defineTool({
		name: "remember",
		description: "Pins a durable decision, preference, project, or system fact into Memory & World. Never store secrets or keys. Optionally assign a bucket (durable/review/ephemeral).",
		parameters: obj({
			brain: WorldId,
			category: WorldCategory,
			bucket: opt(WorldBucket),
			triageReason: opt(str({ max: 200 })),
			title: str({ min: 1, max: 160 }),
			summary: str({ min: 1, max: 1200 }),
			tags: opt(arr(str({ max: 40 }))),
			source: opt(str({ max: 80 })),
		}),
		structuredOutputSchema: obj({ entry: WorldEntry }),
		execute: async ({ brain, ...input }, _api, context) =>
			answered({
				entry: await chord(
					async (ctx) => (await getThingWith(WorldKind, brain, "write", ctx)).addEntry(input, ctx),
					context,
				),
			}),
	});
}

function triageTool() {
	return defineTool({
		name: "triage",
		description: "Moves a World Context entry to a bucket (durable: keep forever, review: needs verification, ephemeral: auto-expire).",
		parameters: obj({
			brain: WorldId,
			id: str({ min: 1, max: 80 }),
			bucket: WorldBucket,
			reason: opt(str({ max: 200 })),
		}),
		structuredOutputSchema: obj({ entry: WorldEntry }),
		execute: async ({ brain, ...input }, _api, context) =>
			answered({
				entry: await chord(
					async (ctx) => (await getThingWith(WorldKind, brain, "write", ctx)).triageEntry(input, ctx),
					context,
				),
			}),
	});
}

function syncHindsightTool() {
	return defineTool({
		name: "sync-hindsight",
		description:
			"Bidirectional sync between Memory & World and Hindsight (mia-memory MCP). Pull: searches Hindsight for recent facts matching a query and imports them. Push: exports durable-bucket world entries to Hindsight. Returns counts of synced entries.",
		parameters: obj({
			brain: WorldId,
			direction: str({ min: 1, max: 10 }),
			query: opt(str({ max: 200 })),
		}),
		structuredOutputSchema: obj({
			pulled: arr(WorldEntry),
			pushed: arr(obj({ id: str(), title: str() })),
			note: str(),
		}),
		execute: async ({ brain, direction, query }, api, context) => {
			const dir = direction.trim().toLowerCase();
			const pulled: any[] = [];
			const pushed: any[] = [];
			let note = "";

			if (dir === "pull" || dir === "both") {
				// Pull from Hindsight via mia-memory MCP (search recent facts)
				try {
					const searchQuery = query ?? "recent decisions preferences";
					const results = await api.callTool(
						"mcp__mia_memory__memory_recall",
						{ query: searchQuery },
						context,
					);
					if (typeof results === "string" && results.trim()) {
						// Parse recalled facts and import as review-bucket entries
						const lines = results.split("\n").filter((l: string) => l.trim().length > 10);
						for (const line of lines.slice(0, 10)) {
							try {
								const entry = await chord(
									async (ctx) =>
										(await getThingWith(WorldKind, brain, "write", ctx)).addEntry(
											{
												category: "decision",
												bucket: "review",
												triageReason: "Imported from Hindsight — needs triage",
												title: line.slice(0, 160).trim(),
												summary: line.slice(0, 1200).trim(),
												tags: ["hindsight-sync"],
												source: "hindsight",
											},
											ctx,
										),
									context,
								);
								pulled.push(entry);
							} catch {
								// Skip entries that fail to import
							}
						}
						note += `Pulled ${pulled.length} facts from Hindsight. `;
					} else {
						note += "Hindsight returned no results. ";
					}
				} catch (err) {
					note += `Hindsight pull failed: ${err instanceof Error ? err.message : String(err)}. `;
				}
			}

			if (dir === "push" || dir === "both") {
				// Push durable world entries to Hindsight
				try {
					const entries = await chord(
						async (ctx) => (await getThingWith(WorldKind, brain, "read", ctx)).entries.value,
						context,
					);
					const durables = entries.filter(
						(e) => (e.bucket === "durable" || !e.bucket) && e.source !== "hindsight",
					);
					for (const entry of durables.slice(0, 20)) {
						try {
							await api.callTool(
								"mcp__mia_memory__memory_reflect",
								{
									reflection: `[World Context · ${entry.category}] ${entry.title}: ${entry.summary}`,
								},
								context,
							);
							pushed.push({ id: entry.id, title: entry.title });
						} catch {
							// Skip entries that fail to push
						}
					}
					note += `Pushed ${pushed.length} durable entries to Hindsight.`;
				} catch (err) {
					note += `Hindsight push failed: ${err instanceof Error ? err.message : String(err)}.`;
				}
			}

			if (dir !== "pull" && dir !== "push" && dir !== "both") {
				note = "Direction must be 'pull', 'push', or 'both'.";
			}

			return answered({ pulled, pushed, note: note.trim() });
		},
	});
}
