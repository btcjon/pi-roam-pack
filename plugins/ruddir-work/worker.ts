import { arr, bool, defineFacet, int, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	ActivityEntry,
	Asset,
	BolderIdea,
	Lens,
	NodeEdge,
	NodeType,
	ProjectMode,
	ProofStatus,
	SetProjectModeResult,
	ThoughtKind,
	VerdictDecision,
	WorkBoardId,
	WorkBoardKind,
	WorkItem,
	WorkPriority,
	WorkProject,
	WorkPulse,
	WorkStage,
	Zone,
} from "./contract.ts";

export default defineFacet((_host, self) => {
	thingTools(self, WorkBoardKind, {
		description:
			"Ruddir Work Tracker: file work items, advance stages, submit independent Reviewer Verdicts, record Tester real-try proof, set Stretch lines, view activity timeline, collect Bolder Ideas, and manage Now projects.",
		tools: () => [
			listTool(),
			createTool(),
			updateStageTool(),
			submitVerdictTool(),
			recordProofTool(),
			setStretchTool(),
			activityTool(),
			pulseTool(),
			addCommentTool(),
			addIdeaTool(),
			listIdeasTool(),
			dispatchTool(),
			listProjectsTool(),
			upsertProjectTool(),
			addThoughtTool(),
			setProjectModeTool(),
		],
	});
});

function listTool() {
	return defineTool({
		name: "list",
		description: "Lists work items on the Work board. Defaults to active items only (`includeHistory: false`).",
		parameters: obj({ board: WorkBoardId, includeHistory: opt(bool()) }),
		structuredOutputSchema: obj({ items: arr(WorkItem) }),
		replay: "safe",
		execute: async ({ board, includeHistory }, _api, context) =>
			answered({
				items: await chord(async (ctx) => {
					const reading = await getThingWith(WorkBoardKind, board, "read", ctx);
					const all = reading.items.value;
					return includeHistory ? all : all.filter((i) => i.stage !== "live" && i.stage !== "dropped");
				}, context),
			}),
	});
}

function stripUndefined<T extends Record<string, unknown>>(value: T): T {
	const out: Record<string, unknown> = {};
	for (const [key, val] of Object.entries(value)) {
		if (val !== undefined) out[key] = val;
	}
	return out as T;
}

function createTool() {
	return defineTool({
		name: "create",
		description: "Creates a new work item on the Work board in `wish` stage.",
		parameters: obj({
			board: WorkBoardId,
			title: str({ min: 1, max: 180 }),
			wish: opt(str({ max: 500 })),
			worksWhen: opt(str({ max: 500 })),
			owner: opt(str({ max: 80 })),
			priority: opt(WorkPriority),
			project: opt(str({ max: 80 })),
			sessionId: opt(str({ max: 120 })),
		}),
		structuredOutputSchema: obj({ item: WorkItem }),
		execute: async ({ board, ...input }, _api, context) =>
			answered({
				item: await chord(
					async (ctx) =>
						(await getThingWith(WorkBoardKind, board, "write", ctx)).createItem(stripUndefined(input), ctx),
					context,
				),
			}),
	});
}

function updateStageTool() {
	return defineTool({
		name: "update-stage",
		description: "Moves a work item to a new stage. Moving to `live` requires both a passing verdict and `proof.status === 'works'`.",
		parameters: obj({
			board: WorkBoardId,
			id: str({ min: 1, max: 80 }),
			stage: WorkStage,
			owner: opt(str({ max: 80 })),
		}),
		structuredOutputSchema: obj({ item: WorkItem }),
		execute: async ({ board, ...input }, _api, context) =>
			answered({
				item: await chord(
					async (ctx) =>
						(await getThingWith(WorkBoardKind, board, "write", ctx)).updateStage(stripUndefined(input), ctx),
					context,
				),
			}),
	});
}

function submitVerdictTool() {
	return defineTool({
		name: "submit-verdict",
		description: "Submits a structured Reviewer Verdict (`pass` | `must_fix` | `blocked`). Reviewer must differ from owner.",
		parameters: obj({
			board: WorkBoardId,
			id: str({ min: 1, max: 80 }),
			decision: VerdictDecision,
			by: str({ min: 1, max: 80 }),
			summary: str({ min: 1, max: 400 }),
			findings: opt(arr(str({ max: 300 }))),
		}),
		structuredOutputSchema: obj({ item: WorkItem }),
		execute: async ({ board, ...input }, _api, context) =>
			answered({
				item: await chord(
					async (ctx) =>
						(await getThingWith(WorkBoardKind, board, "write", ctx)).submitVerdict(stripUndefined(input), ctx),
					context,
				),
			}),
	});
}

function recordProofTool() {
	return defineTool({
		name: "record-proof",
		description: "Records an independent Tester's real-try proof (`works` | `fails`). Tester must differ from owner and reviewer.",
		parameters: obj({
			board: WorkBoardId,
			id: str({ min: 1, max: 80 }),
			status: ProofStatus,
			by: str({ min: 1, max: 80 }),
			note: str({ min: 1, max: 500 }),
		}),
		structuredOutputSchema: obj({ item: WorkItem }),
		execute: async ({ board, ...input }, _api, context) =>
			answered({
				item: await chord(
					async (ctx) => (await getThingWith(WorkBoardKind, board, "write", ctx)).recordProof(input, ctx),
					context,
				),
			}),
	});
}

function setStretchTool() {
	return defineTool({
		name: "set-stretch",
		description: "Sets the Stretch line on a work item — the obvious answer plus the 10× deeper root-cause fix.",
		parameters: obj({
			board: WorkBoardId,
			id: str({ min: 1, max: 80 }),
			stretch: str({ min: 1, max: 600 }),
		}),
		structuredOutputSchema: obj({ item: WorkItem }),
		execute: async ({ board, ...input }, _api, context) =>
			answered({
				item: await chord(
					async (ctx) => (await getThingWith(WorkBoardKind, board, "write", ctx)).setStretch(input, ctx),
					context,
				),
			}),
	});
}

function activityTool() {
	return defineTool({
		name: "activity",
		description: "Returns the activity timeline for a work item (or all items if no itemId given).",
		parameters: obj({
			board: WorkBoardId,
			itemId: opt(str({ max: 80 })),
		}),
		structuredOutputSchema: obj({ entries: arr(ActivityEntry) }),
		replay: "safe",
		execute: async ({ board, itemId }, _api, context) =>
			answered({
				entries: await chord(
					async (ctx) =>
						(await getThingWith(WorkBoardKind, board, "read", ctx)).getActivity(
							itemId !== undefined ? { itemId } : {},
							ctx,
						),
					context,
				),
			}),
	});
}

function pulseTool() {
	return defineTool({
		name: "get-pulse",
		description:
			"What happened on the Work board lately and which chats run. `lens: \"work\"` leaves out everything personal, faith, vault or a client's, on the server; use it for anything another person may see.",
		parameters: obj({ board: WorkBoardId, limit: opt(int({ min: 1, max: 200 })), lens: opt(Lens) }),
		structuredOutputSchema: WorkPulse,
		replay: "safe",
		execute: async ({ board, ...input }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(WorkBoardKind, board, "read", ctx)).getPulse(stripUndefined(input), ctx),
					context,
				),
			),
	});
}

function addCommentTool() {
	return defineTool({
		name: "add-comment",
		description: "Adds a comment or question on a work item, visible in its activity timeline.",
		parameters: obj({
			board: WorkBoardId,
			itemId: str({ min: 1, max: 80 }),
			by: str({ min: 1, max: 80 }),
			text: str({ min: 1, max: 400 }),
		}),
		structuredOutputSchema: obj({ entry: ActivityEntry }),
		execute: async ({ board, ...input }, _api, context) =>
			answered({
				entry: await chord(
					async (ctx) => (await getThingWith(WorkBoardKind, board, "write", ctx)).addComment(input, ctx),
					context,
				),
			}),
	});
}

function addIdeaTool() {
	return defineTool({
		name: "add-idea",
		description: "Logs a 'Bolder idea:' proposal for Owner without starting it.",
		parameters: obj({
			board: WorkBoardId,
			bot: str({ min: 1, max: 80 }),
			jobId: opt(str({ max: 80 })),
			idea: str({ min: 1, max: 600 }),
		}),
		structuredOutputSchema: obj({ idea: BolderIdea }),
		execute: async ({ board, ...input }, _api, context) =>
			answered({
				idea: await chord(
					async (ctx) =>
						(await getThingWith(WorkBoardKind, board, "write", ctx)).addIdea(stripUndefined(input), ctx),
					context,
				),
			}),
	});
}

function listIdeasTool() {
	return defineTool({
		name: "list-ideas",
		description: "Lists collected Bolder Ideas.",
		parameters: obj({ board: WorkBoardId }),
		structuredOutputSchema: obj({ ideas: arr(BolderIdea) }),
		replay: "safe",
		execute: async ({ board }, _api, context) =>
			answered({
				ideas: await chord(async (ctx) => (await getThingWith(WorkBoardKind, board, "read", ctx)).ideas.value, context),
			}),
	});
}

function dispatchTool() {
	return defineTool({
		name: "dispatch",
		description:
			"Dispatches a Work item directly to a live Pi Roam specialist session (e.g. Planner, Design, Machine Maintenance, Mia) via SessionControl.send.",
		parameters: obj({
			board: WorkBoardId,
			id: str({ min: 1, max: 80 }),
			sessionId: str({ min: 1, max: 120 }),
			role: opt(str({ max: 80 })),
		}),
		structuredOutputSchema: obj({ item: WorkItem }),
		execute: async ({ board, ...input }, _api, context) =>
			answered({
				item: await chord(
					async (ctx) =>
						(await getThingWith(WorkBoardKind, board, "write", ctx)).dispatchItem(stripUndefined(input), ctx),
					context,
				),
			}),
	});
}

function listProjectsTool() {
	return defineTool({
		name: "list-projects",
		description: "Lists projects on the Work board, as Live and the Brain show them, each with its `assets`: where its Notion page, repo, live address, card and files are. Optionally filter by mode (`focus` | `moving` | `parked`). `lens: \"work\"` leaves out personal, faith, vault and client nodes and every edge to them, on the server; use it for anything another person may see.",
		parameters: obj({ board: WorkBoardId, mode: opt(ProjectMode), lens: opt(Lens) }),
		structuredOutputSchema: obj({ projects: arr(WorkProject) }),
		replay: "safe",
		execute: async ({ board, ...input }, _api, context) =>
			answered({
				projects: await chord(
					async (ctx) => (await getThingWith(WorkBoardKind, board, "read", ctx)).listProjects(stripUndefined(input), ctx),
					context,
				),
			}),
	});
}

function upsertProjectTool() {
	return defineTool({
		name: "upsert-project",
		description:
			"Creates or updates a project on the Work board by slug. Private projects keep only the name (details are cleared server-side). Setting mode to `focus` moves any previous focus project to `moving`. For the Brain: `nodeType` (default project), `parent` (the slug above it, which must exist; \"\" for none), `zone` (left out: its parent's, else work; `client:private` locks and empties the card), `edges` (replaces the typed connections; `contains` puts another node under this one too), `pinned` (at most 7), `assets` (replaces the list of where its things are, at most 20, [] empties it: `target` is a web address or a path, never one with a key or token in it; a locked card keeps none).",
		parameters: obj({
			board: WorkBoardId,
			slug: str({ min: 1, max: 80 }),
			name: str({ min: 1, max: 120 }),
			mode: opt(ProjectMode),
			lastResult: opt(str({ max: 600 })),
			nextStep: opt(str({ max: 600 })),
			needsJon: opt(str({ max: 300 })),
			private: opt(bool()),
			links: opt(arr(str({ min: 1, max: 80 }))),
			nodeType: opt(NodeType),
			parent: opt(str({ max: 80 })),
			zone: opt(Zone),
			edges: opt(arr(NodeEdge)),
			pinned: opt(bool()),
			assets: opt(arr(Asset)),
		}),
		structuredOutputSchema: obj({ project: WorkProject }),
		execute: async ({ board, ...input }, _api, context) =>
			answered({
				project: await chord(
					async (ctx) =>
						(await getThingWith(WorkBoardKind, board, "write", ctx)).upsertProject(stripUndefined(input), ctx),
					context,
				),
			}),
	});
}

function addThoughtTool() {
	return defineTool({
		name: "add-thought",
		description:
			"Adds a thought, decision, taste, or intention dot to a project on the Work board, optionally merging related project slugs into `links`. Refused on private projects.",
		parameters: obj({
			board: WorkBoardId,
			slug: str({ min: 1, max: 80 }),
			text: str({ min: 1, max: 600 }),
			kind: opt(ThoughtKind),
			links: opt(arr(str({ min: 1, max: 80 }))),
		}),
		structuredOutputSchema: obj({ project: WorkProject }),
		execute: async ({ board, ...input }, _api, context) =>
			answered({
				project: await chord(
					async (ctx) =>
						(await getThingWith(WorkBoardKind, board, "write", ctx)).addThought(stripUndefined(input), ctx),
					context,
				),
			}),
	});
}

function setProjectModeTool() {
	return defineTool({
		name: "set-project-mode",
		description:
			"Sets a project's mode (`focus` | `moving` | `parked`). Starts no agent and sends no message. Moving a project to `focus` moves the previous focus project to `moving`. Returns an undo payload.",
		parameters: obj({
			board: WorkBoardId,
			slug: str({ min: 1, max: 80 }),
			mode: ProjectMode,
		}),
		structuredOutputSchema: SetProjectModeResult,
		execute: async ({ board, slug, mode }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(WorkBoardKind, board, "write", ctx)).setProjectMode({ slug, mode }, ctx),
					context,
				),
			),
	});
}
