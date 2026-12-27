import {
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { workPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const WorkBoardView = workPlugin.view("board");

export const WorkStage = oneOf("wish", "building", "review", "real_try", "live", "blocked", "dropped");
export type WorkStageValue = Static<typeof WorkStage>;

export const WorkPriority = oneOf("high", "normal", "low");
export const VerdictDecision = oneOf("pass", "must_fix", "blocked");
export const ProofStatus = oneOf("not_tried", "works", "fails");
export const IdeaState = oneOf("open", "promoted", "parked");

export const ProjectMode = oneOf("focus", "moving", "parked");
export type ProjectModeValue = Static<typeof ProjectMode>;

export const ThoughtKind = oneOf("thought", "decision", "taste", "intention");
export type ThoughtKindValue = Static<typeof ThoughtKind>;

export const ProjectThought = obj({
	id: str({ min: 1, max: 80 }),
	text: str({ min: 1, max: 600 }),
	kind: ThoughtKind,
	at: str(),
});

export type ProjectThoughtValue = Static<typeof ProjectThought>;

/** What a node of the Brain is. A row that says none is a project. */
export const NodeType = oneOf("realm", "area", "project", "person", "meeting", "decision", "idea", "faith");
export type NodeTypeValue = Static<typeof NodeType>;

/** Who may see a node. The work lens shows `public` and `work` alone. */
export const Zone = oneOf("public", "work", "client:private", "personal", "faith", "vault");
export type ZoneValue = Static<typeof Zone>;

export const EdgeKind = oneOf("contains", "depends_on", "related_to", "inspired_by", "participates_in");
export type EdgeKindValue = Static<typeof EdgeKind>;

export const NodeEdge = obj({
	to: str({ min: 1, max: 80 }),
	kind: EdgeKind,
	note: opt(str({ max: 200 })),
});
export type NodeEdgeValue = Static<typeof NodeEdge>;

export const Lens = oneOf("all", "work");
export type LensValue = Static<typeof Lens>;

/** A connection a node could have, and why. */
export const JumpKind = oneOf("related_to", "inspired_by", "depends_on", "participates_in");
export const JumpSuggestion = obj({
	to: str({ min: 1, max: 80 }),
	name: str({ min: 1, max: 120 }),
	suggestedKind: JumpKind,
	reason: str({ max: 200 }),
});
export type JumpSuggestionValue = Static<typeof JumpSuggestion>;

/** A suggestion nobody wanted, and how much the two had in common then. */
export const DismissedJump = obj({
	from: str({ min: 1, max: 80 }),
	to: str({ min: 1, max: 80 }),
	dismissedAt: str(),
	evidenceCount: int({ min: 0 }),
});
export type DismissedJumpValue = Static<typeof DismissedJump>;

/** Where something of a node is: a web address, or a path on one of Owner's machines. Never a key or a token. */
export const AssetKind = oneOf("notion", "repo", "live", "card", "file", "note");
export const Asset = obj({
	label: str({ min: 1, max: 120 }),
	kind: AssetKind,
	target: str({ min: 1, max: 1000 }),
});
export type AssetValue = Static<typeof Asset>;

export const WorkProject = obj({
	slug: str({ min: 1, max: 80 }),
	name: str({ min: 1, max: 120 }),
	mode: ProjectMode,
	lastResult: str({ max: 600 }),
	nextStep: str({ max: 600 }),
	needsJon: str({ max: 300 }),
	private: bool(),
	links: opt(arr(str({ min: 1, max: 80 }))),
	thoughts: opt(arr(ProjectThought)),
	nodeType: opt(NodeType),
	parent: opt(str({ min: 1, max: 80 })),
	zone: opt(Zone),
	edges: opt(arr(NodeEdge)),
	pinned: opt(bool()),
	assets: opt(arr(Asset)),
	updatedAt: str(),
});

export type WorkProjectValue = Static<typeof WorkProject>;

export const ProjectModeUndo = obj({
	slug: str({ min: 1, max: 80 }),
	mode: ProjectMode,
	demotedFocusSlug: opt(str({ min: 1, max: 80 })),
	updatedAt: opt(str()),
	demotedUpdatedAt: opt(str()),
});

export type ProjectModeUndoValue = Static<typeof ProjectModeUndo>;

export const SetProjectModeResult = obj({
	project: WorkProject,
	demotedFocus: opt(WorkProject),
	undo: ProjectModeUndo,
});

export type SetProjectModeResultValue = Static<typeof SetProjectModeResult>;

export const RestoreProjectModeResult = obj({
	project: WorkProject,
	restoredFocus: opt(WorkProject),
});

export type RestoreProjectModeResultValue = Static<typeof RestoreProjectModeResult>;

export const WorkVerdict = obj({
	decision: VerdictDecision,
	by: str({ min: 1, max: 80 }),
	summary: str({ min: 1, max: 400 }),
	findings: arr(str({ max: 300 })),
	at: str(),
});

export const WorkProof = obj({
	status: ProofStatus,
	by: opt(str({ max: 80 })),
	note: opt(str({ max: 500 })),
	at: opt(str()),
});

export const WorkItem = obj({
	id: str({ min: 1, max: 80 }),
	title: str({ min: 1, max: 180 }),
	wish: str({ max: 500 }),
	worksWhen: str({ max: 500 }),
	stretch: opt(str({ max: 600 })),
	stage: WorkStage,
	priority: WorkPriority,
	owner: str({ max: 80 }),
	reviewer: opt(str({ max: 80 })),
	tester: opt(str({ max: 80 })),
	verdict: opt(WorkVerdict),
	proof: WorkProof,
	project: opt(str({ max: 80 })),
	sessionId: opt(str({ max: 120 })),
	createdAt: str(),
	updatedAt: str(),
});

export type WorkItemValue = Static<typeof WorkItem>;

export const ActivityEntry = obj({
	id: str({ min: 1, max: 80 }),
	itemId: str({ min: 1, max: 80 }),
	action: str({ min: 1, max: 60 }),
	by: str({ min: 1, max: 80 }),
	detail: str({ max: 400 }),
	at: str(),
});

export type ActivityEntryValue = Static<typeof ActivityEntry>;

export const BolderIdea = obj({
	id: str({ min: 1, max: 80 }),
	bot: str({ min: 1, max: 80 }),
	jobId: opt(str({ max: 80 })),
	idea: str({ min: 1, max: 600 }),
	state: IdeaState,
	createdAt: str(),
});

export type BolderIdeaValue = Static<typeof BolderIdea>;

export const PulseActivityEntry = obj({
	id: str({ min: 1, max: 80 }),
	project: opt(str({ max: 80 })),
	itemId: opt(str({ max: 80 })),
	action: str({ min: 1, max: 60 }),
	by: str({ min: 1, max: 80 }),
	summary: str({ max: 400 }),
	at: str(),
});

export type PulseActivityEntryValue = Static<typeof PulseActivityEntry>;

export const PulseSessionState = oneOf("working", "idle");
export type PulseSessionStateValue = Static<typeof PulseSessionState>;

/** What an agent at work does, as Pi tells it. */
export const PulseDoing = oneOf("thinking", "tools", "compacting", "working");
export type PulseDoingValue = Static<typeof PulseDoing>;

export const PulseSession = obj({
	sessionId: str({ min: 1, max: 120 }),
	name: str({ min: 1, max: 120 }),
	project: opt(str({ max: 80 })),
	state: PulseSessionState,
	/** When something last happened in it. */
	at: opt(str()),
	/** What its main agent does now, and since when it does; nothing while only its background agents work. */
	doing: opt(PulseDoing),
	elapsedMs: opt(int({ min: 0 })),
	model: opt(str({ max: 120 })),
});

export type PulseSessionValue = Static<typeof PulseSession>;

/** A background agent of a chat: a subagent, an Offload task among them. */
export const PulseAgent = obj({
	id: str({ min: 1, max: 260 }),
	/** Its chat and its place in it; left out where the lens hides the chat. */
	sessionId: opt(str({ min: 1, max: 120 })),
	conversation: opt(str({ min: 1, max: 120 })),
	session: opt(str({ max: 200 })),
	name: str({ min: 1, max: 200 }),
	project: opt(str({ max: 80 })),
	state: oneOf("working", "finished", "failed", "stopped"),
	at: opt(str()),
	doing: opt(PulseDoing),
	elapsedMs: opt(int({ min: 0 })),
	model: opt(str({ max: 120 })),
});
export type PulseAgentValue = Static<typeof PulseAgent>;

export const WorkPulse = obj({
	at: str(),
	activity: arr(PulseActivityEntry),
	running: arr(PulseSession),
	agents: arr(PulseAgent),
	/** How many of a locked project work, in All Mine alone. */
	locked: opt(int({ min: 1 })),
	/** Some chats' agents couldn't be read: the list isn't whole. */
	partial: opt(bool()),
});

export type WorkPulseValue = Static<typeof WorkPulse>;

/** The board as the work lens shows it, filtered on the server. */
export const WorkView = obj({
	items: arr(WorkItem),
	ideas: arr(BolderIdea),
	projects: arr(WorkProject),
});
export type WorkViewValue = Static<typeof WorkView>;

export const WorkBoardKind = workPlugin.thing("board", {
	version: 1,
	make: { atLeast: editor },
	state: {
		items: arr(WorkItem),
		ideas: arr(BolderIdea),
		projects: arr(WorkProject),
		workView: WorkView,
	},
	methods: {
		createItem: method(
			obj({
				title: str({ min: 1, max: 180 }),
				wish: opt(str({ max: 500 })),
				worksWhen: opt(str({ max: 500 })),
				owner: opt(str({ max: 80 })),
				priority: opt(WorkPriority),
				project: opt(str({ max: 80 })),
				sessionId: opt(str({ max: 120 })),
			}),
			WorkItem,
		),
		updateStage: method(
			obj({
				id: str({ min: 1, max: 80 }),
				stage: WorkStage,
				owner: opt(str({ max: 80 })),
			}),
			WorkItem,
		),
		submitVerdict: method(
			obj({
				id: str({ min: 1, max: 80 }),
				decision: VerdictDecision,
				by: str({ min: 1, max: 80 }),
				summary: str({ min: 1, max: 400 }),
				findings: opt(arr(str({ max: 300 }))),
			}),
			WorkItem,
		),
		recordProof: method(
			obj({
				id: str({ min: 1, max: 80 }),
				status: ProofStatus,
				by: str({ min: 1, max: 80 }),
				note: str({ min: 1, max: 500 }),
			}),
			WorkItem,
		),
		addIdea: method(
			obj({
				bot: str({ min: 1, max: 80 }),
				jobId: opt(str({ max: 80 })),
				idea: str({ min: 1, max: 600 }),
			}),
			BolderIdea,
		),
		setIdeaState: method(
			obj({
				id: str({ min: 1, max: 80 }),
				state: IdeaState,
			}),
			BolderIdea,
		),
		dispatchItem: method(
			obj({
				id: str({ min: 1, max: 80 }),
				sessionId: str({ min: 1, max: 120 }),
				role: opt(str({ max: 80 })),
			}),
			WorkItem,
		),
		setStretch: method(
			obj({
				id: str({ min: 1, max: 80 }),
				stretch: str({ min: 1, max: 600 }),
			}),
			WorkItem,
		),
		addComment: method(
			obj({
				itemId: str({ min: 1, max: 80 }),
				by: str({ min: 1, max: 80 }),
				text: str({ min: 1, max: 400 }),
			}),
			ActivityEntry,
		),
		getActivity: method(
			obj({ itemId: opt(str({ max: 80 })), lens: opt(Lens) }),
			arr(ActivityEntry),
		),
		getPulse: method(
			obj({ limit: opt(int({ min: 1, max: 200 })), lens: opt(Lens) }),
			WorkPulse,
		),
		listProjects: method(
			obj({ mode: opt(ProjectMode), lens: opt(Lens) }),
			arr(WorkProject),
		),
		upsertProject: method(
			obj({
				slug: str({ min: 1, max: 80 }),
				name: str({ min: 1, max: 120 }),
				mode: opt(ProjectMode),
				lastResult: opt(str({ max: 600 })),
				nextStep: opt(str({ max: 600 })),
				needsJon: opt(str({ max: 300 })),
				private: opt(bool()),
				links: opt(arr(str({ min: 1, max: 80 }))),
				nodeType: opt(NodeType),
				/** "" takes it out from under its parent. */
				parent: opt(str({ max: 80 })),
				zone: opt(Zone),
				edges: opt(arr(NodeEdge)),
				pinned: opt(bool()),
				/** Replaces the whole list; [] empties it. */
				assets: opt(arr(Asset)),
				updatedAt: opt(str()),
			}),
			WorkProject,
		),
		addThought: method(
			obj({
				slug: str({ min: 1, max: 80 }),
				text: str({ min: 1, max: 600 }),
				kind: opt(ThoughtKind),
				links: opt(arr(str({ min: 1, max: 80 }))),
			}),
			WorkProject,
		),
		setPinned: method(
			obj({
				slug: str({ min: 1, max: 80 }),
				pinned: bool(),
			}),
			WorkProject,
		),
		/** Puts a node under a realm or an area ("": under nothing). The new place's zone goes with it. */
		setParent: method(obj({ slug: str({ min: 1, max: 80 }), parent: str({ max: 80 }) }), WorkProject),
		suggestJumps: method(obj({ slug: str({ min: 1, max: 80 }), lens: Lens }), arr(JumpSuggestion)),
		/** Both answer with what is suggested for the node after it. */
		keepJump: method(
			obj({ slug: str({ min: 1, max: 80 }), to: str({ min: 1, max: 80 }), kind: JumpKind, lens: Lens }),
			arr(JumpSuggestion),
		),
		dismissJump: method(
			obj({ slug: str({ min: 1, max: 80 }), to: str({ min: 1, max: 80 }), lens: Lens }),
			arr(JumpSuggestion),
		),
		setProjectMode: method(
			obj({
				slug: str({ min: 1, max: 80 }),
				mode: ProjectMode,
			}),
			SetProjectModeResult,
		),
		undoProjectMode: method(ProjectModeUndo, RestoreProjectModeResult),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["items", "ideas", "projects", "workView", "getActivity", "getPulse", "listProjects", "suggestJumps"],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			gives: [
				"read",
				"createItem",
				"updateStage",
				"submitVerdict",
				"recordProof",
				"addIdea",
				"setIdeaState",
				"dispatchItem",
				"setStretch",
				"addComment",
				"upsertProject",
				"addThought",
				"setPinned",
				"setParent",
				"keepJump",
				"dismissJump",
				"setProjectMode",
				"undoProjectMode",
			],
			atLeast: participant,
		},
	},
	seed: { name: "Work", input: {} },
});

export type WorkBoardId = IdOf<typeof WorkBoardKind>;
export const WorkBoardId = str<WorkBoardId>();
