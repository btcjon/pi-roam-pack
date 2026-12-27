import {
	arr,
	BACKGROUND_CONTEXT,
	type Ctx,
	defineFacet,
	forbidden,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	withCancel,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerKey, ServerRuntime, SessionAccess, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ActivityEntry,
	type ActivityEntryValue,
	BolderIdea,
	type BolderIdeaValue,
	DismissedJump,
	type DismissedJumpValue,
	type JumpSuggestionValue,
	type RestoreProjectModeResultValue,
	type SetProjectModeResultValue,
	WorkBoardKind,
	WorkItem,
	type WorkItemValue,
	WorkProject,
	type WorkProjectValue,
	type WorkViewValue,
} from "./contract.ts";
import { applyDismissJump, applyKeepJump, suggestJumps } from "./jumps.ts";
import { lensOf, resolveNodes, workView } from "./nodes.ts";
import { workPlugin } from "./plugin.ts";
import { pulseOf, type SeenSession } from "./pulse.ts";
import {
	applyAddThought,
	applySetParent,
	applySetPinned,
	applySetProjectMode,
	applyUndoProjectMode,
	applyUpsertProject,
	buildPulseActivity,
	sessionState,
	migrateWorkItems,
	migrateWorkProjects,
	stripUndefinedDeep,
} from "./projects.ts";

const Items = workPlugin.thingValue(WorkBoardKind, "items", {
	version: 3,
	schema: arr(WorkItem),
	empty: [],
	migrate: (old) => migrateWorkItems(old),
});

const Ideas = workPlugin.thingValue(WorkBoardKind, "ideas", {
	version: 1,
	schema: arr(BolderIdea),
	empty: [],
});

const Activity = workPlugin.thingValue(WorkBoardKind, "activity", {
	version: 1,
	schema: arr(ActivityEntry),
	empty: [],
});

const Projects = workPlugin.thingValue(WorkBoardKind, "projects", {
	version: 4,
	schema: arr(WorkProject),
	empty: [],
	migrate: (old) => migrateWorkProjects(old),
});

const Dismissed = workPlugin.thingValue(WorkBoardKind, "dismissed-jumps", {
	version: 1,
	schema: arr(DismissedJump),
	empty: [],
});

function makeId(existing: readonly WorkItemValue[]): string {
	const d = new Date();
	const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
	const prefix = `WI-${ymd}-`;
	let n = existing.length + 1;
	while (existing.some((it) => it.id === `${prefix}${String(n).padStart(3, "0")}`)) n += 1;
	return `${prefix}${String(n).padStart(3, "0")}`;
}

function makeIdeaId(existing: readonly BolderIdeaValue[]): string {
	let n = existing.length + 1;
	while (existing.some((it) => it.id === `BI-${String(n).padStart(3, "0")}`)) n += 1;
	return `BI-${String(n).padStart(3, "0")}`;
}

function readCurrentArray<T>(handle: { readonly value: unknown }): readonly T[] {
	const v = handle.value;
	if (Array.isArray(v)) return v as readonly T[];
	if (v && typeof v === "object" && "value" in v) {
		const inner = (v as { readonly value: unknown }).value;
		if (Array.isArray(inner)) return inner as readonly T[];
	}
	return [];
}

/**
 * Throws unless the caller may send to `session`'s agent. The brief goes out as this plugin, so without this whoever may
 * write on the board could write into any session of the Pi.
 */
async function mustMaySend(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const { principal } = ctx;
	if (principal === undefined) throw forbidden("work: no caller");
	if (principal.kind === "server" || (principal.kind === "worker" && principal.session === session)) return;
	const access = await ctx.get(SessionAccess, { session, callerKey: callerKey(principal) });
	try {
		const answer = await until(access.answer, (now) => now !== undefined, ctx);
		if (answer?.ticks.includes("send") !== true) throw forbidden("work: you may not send to this session's agent");
	} finally {
		access.release();
	}
}

/** A chat quiet for longer than this has no agent worth a look. */
const LOOK_BACK_MS = 3 * 86_400_000;
/** The most chats whose agents one pulse reads, the working and the newest first. */
const LOOKS = 32;
const LOOK_MS = 3_000;
/** Places in places, at most. */
const DEPTH = 5;

/** Every chat of this Pi that isn't archived, and the agents of those that work or did lately. */
async function readChats(root: Ctx<PiRoamPrincipal>, now: number): Promise<{ readonly seen: readonly SeenSession[]; readonly partial: boolean }> {
	const things = await root.get(Things, {});
	const pi = await things.pi({}, root);
	const found = new Map<string, SeenSession>();
	const readPlace = async (place: WorkspaceId, above: readonly string[]): Promise<void> => {
		const ref = await root.get(Workspace, { workspace: place });
		const inside: { readonly workspace: WorkspaceId; readonly name: string }[] = [];
		try {
			const watch = await ref.children.watch(root);
			await watch.stop();
			for (const { workspace, name, kind, leaf, presence } of watch.value.rows) {
				if (kind === SessionWorkspace.name) {
					const at = presence.kind === "present" ? Math.max(presence.touchedAt, Number(presence.summary?.answeredAt ?? 0)) : 0;
					found.set(workspace, { sessionId: workspace, name, above, state: sessionState(presence), at });
				} else if (!leaf && above.length < DEPTH) inside.push({ workspace, name });
			}
		} finally {
			ref.release();
		}
		await Promise.all(
			inside.map(({ workspace, name }) =>
				readPlace(workspace, [name, ...above]).catch(() => {
					// Ignore inaccessible child workspaces.
				}),
			),
		);
	};
	await readPlace(pi, []);

	const archived = new Set<string>();
	if (found.size > 0) {
		try {
			for (const each of await things.archivedOf({ workspaces: [...found.keys()] as WorkspaceId[] }, root)) if (each.archived) archived.add(each.workspace);
		} catch {
			// Best-effort archive filtering.
		}
	}
	const live = [...found.values()].filter(({ sessionId }) => !archived.has(sessionId));
	const worth = live
		.filter(({ state, at }) => state === "working" || at > now - LOOK_BACK_MS)
		.sort((a, b) => Number(b.state === "working") - Number(a.state === "working") || b.at - a.at);
	let partial = worth.length > LOOKS;
	const read = new Map<string, SeenSession>();
	await Promise.all(
		worth.slice(0, LOOKS).map(async (chat) => {
			try {
				read.set(chat.sessionId, { ...chat, ...(await readAgents(chat.sessionId as WorkspaceId, root)) });
			} catch {
				partial = true;
			}
		}),
	);
	return { seen: live.map((chat) => read.get(chat.sessionId) ?? chat), partial };
}

/** A chat's main agent and its subagents, from the server's own record: it starts no worker. */
async function readAgents(session: WorkspaceId, root: Ctx<PiRoamPrincipal>): Promise<Pick<SeenSession, "main" | "agents">> {
	// A chat archived meanwhile answers nothing at all.
	const { context, cancel } = withCancel(root);
	const timer = setTimeout(() => cancel(new Error("work: this chat's agents don't answer")), LOOK_MS);
	try {
		const list = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "here" });
		try {
			const listed = await list.list.watch(context);
			await listed.stop();
			const [row] = listed.value.rows;
			const thing = row === undefined ? undefined : idOf(AgentKind, row);
			if (thing === undefined) return {};
			const agent = await root.get(AgentKind.contract, { workspace: session, thing });
			try {
				const [conversations, subagents, main] = await Promise.all([
					agent.conversations.watch(context),
					agent.subagents.watch(context),
					until(agent.main, () => true, context),
				]);
				await Promise.all([conversations.stop(), subagents.stop()]);
				return { main: conversations.value.rows.find(({ conversation }) => conversation === main), agents: subagents.value.rows };
			} finally {
				agent.release();
			}
		} finally {
			list.release();
		}
	} finally {
		clearTimeout(timer);
	}
}

export default defineFacet((host) => {
	thingServer(host, WorkBoardKind, {
		values: [Items, Ideas, Activity, Projects, Dismissed],
		implement: ({ thing, self }) => {
			const items = Items.at(self, thing);
			const ideas = Ideas.at(self, thing);
			const activity = Activity.at(self, thing);
			const projects = Projects.at(self, thing);
			const dismissed = Dismissed.at(self, thing);
			/** The nodes as readers get them, and the board as the work lens shows it: live, like what they are made of. */
			const nodes = self.derive([projects.value], ([rows]) => stripUndefinedDeep(resolveNodes(rows)));
			const onlyWork = self.derive([nodes, items.value, ideas.value], ([all, itemList, ideaList]) =>
				stripUndefinedDeep(workView(all, itemList, ideaList)),
			);
			/** Saved rows as a reader gets them. */
			const seen = (next: readonly WorkProjectValue[], slug: string) =>
				stripUndefinedDeep(resolveNodes(next).find((each) => each.slug === slug)!);
			const runtime = self.registry(ServerRuntime) as {
				readonly value: {
					readonly host: {
						readonly root: <T>(
							fn: (root: { get: Function }) => Promise<T>,
							ctx: typeof BACKGROUND_CONTEXT,
						) => Promise<T>;
					};
				};
			};
			const appendActivity = async (
				itemId: string,
				action: string,
				by: string,
				detail: string,
				ctx: typeof BACKGROUND_CONTEXT = BACKGROUND_CONTEXT,
			) => {
				const now = new Date().toISOString();
				try {
					await activity.update(
						(prev) => [{ id: `ACT-${Date.now()}`, itemId, action, by, detail, at: now }, ...prev].slice(0, 200),
						ctx,
					);
				} catch {
					// Activity logging is best-effort and must never fail the primary work mutation.
				}
			};

			return {
				items: () => items.value,
				ideas: () => ideas.value,
				projects: () => nodes,
				workView: () => onlyWork,

				createItem: async (input, ctx) => {
					const now = new Date().toISOString();
					const project = input.project?.trim();
					let created: WorkItemValue | undefined;
					await items.update((prev) => {
						const item: WorkItemValue = stripUndefinedDeep({
							id: makeId(prev),
							title: input.title.trim(),
							wish: (input.wish ?? "").trim(),
							worksWhen: (input.worksWhen ?? "").trim(),
							stage: "wish",
							priority: input.priority ?? "normal",
							owner: (input.owner ?? "Unassigned").trim() || "Unassigned",
							proof: { status: "not_tried" },
							...(project ? { project } : {}),
							...(input.sessionId ? { sessionId: input.sessionId } : {}),
							createdAt: now,
							updatedAt: now,
						});
						created = stripUndefinedDeep(item);
						return [item, ...stripUndefinedDeep(prev)];
					}, ctx);
					if (!created) {
						throw new Error("items.update completed without running updater callback");
					}
					await appendActivity(created.id, "created", created.owner, `Created: ${created.title}`);
					return created;
				},
				updateStage: async ({ id, stage, owner }, ctx) => {
					const now = new Date().toISOString();
					let updated: WorkItemValue | undefined;
					await items.update(
						(prev) =>
							prev.map((it) => {
								if (it.id !== id) return stripUndefinedDeep(it);
								if (stage === "live") {
									if (it.verdict?.decision !== "pass") {
										throw new Error("Cannot mark live without a passing Reviewer Verdict.");
									}
									if (it.proof.status !== "works") {
										throw new Error("Cannot mark live until a real try records proof: works.");
									}
								}
								const next = stripUndefinedDeep({
									...it,
									stage,
									...(owner ? { owner: owner.trim() } : {}),
									updatedAt: now,
								});
								updated = stripUndefinedDeep(next);
								return next;
							}),
						ctx,
					);
					if (!updated) throw new Error(`Work item not found: ${id}`);
					await appendActivity(id, `stage→${stage}`, owner?.trim() || updated.owner, `Stage changed to ${stage}`);
					return updated;
				},
				submitVerdict: async ({ id, decision, by, summary, findings }, ctx) => {
					const now = new Date().toISOString();
					let updated: WorkItemValue | undefined;
					await items.update(
						(prev) =>
							prev.map((it) => {
								if (it.id !== id) return stripUndefinedDeep(it);
								const reviewer = by.trim();
								if (reviewer.toLowerCase() === it.owner.trim().toLowerCase()) {
									throw new Error("Independent review required: reviewer cannot be the same as the builder/owner.");
								}
								const nextStage =
									decision === "pass" ? "real_try" : decision === "must_fix" ? "building" : "blocked";
								const next = stripUndefinedDeep({
									...it,
									reviewer,
									stage: nextStage,
									verdict: {
										decision,
										by: reviewer,
										summary: summary.trim(),
										findings: (findings ?? []).map((f) => f.trim()).filter(Boolean),
										at: now,
									},
									updatedAt: now,
								});
								updated = stripUndefinedDeep(next);
								return next;
							}),
						ctx,
					);
					if (!updated) throw new Error(`Work item not found: ${id}`);
					await appendActivity(id, `verdict:${decision}`, by.trim(), summary.trim());
					return updated;
				},
				recordProof: async ({ id, status, by, note }, ctx) => {
					const now = new Date().toISOString();
					let updated: WorkItemValue | undefined;
					await items.update(
						(prev) =>
							prev.map((it) => {
								if (it.id !== id) return stripUndefinedDeep(it);
								const tester = by.trim();
								if (tester.toLowerCase() === it.owner.trim().toLowerCase()) {
									throw new Error("Independent real try required: tester cannot be the builder/owner.");
								}
								if (it.reviewer && tester.toLowerCase() === it.reviewer.trim().toLowerCase()) {
									throw new Error("Independent real try required: tester cannot be the reviewer.");
								}
								const nextStage =
									status === "works" && it.verdict?.decision === "pass"
										? "live"
										: status === "fails"
											? "building"
											: it.stage;
								const next = stripUndefinedDeep({
									...it,
									tester,
									stage: nextStage,
									proof: {
										status,
										by: tester,
										note: note.trim(),
										at: now,
									},
									updatedAt: now,
								});
								updated = stripUndefinedDeep(next);
								return next;
							}),
						ctx,
					);
					if (!updated) throw new Error(`Work item not found: ${id}`);
					await appendActivity(id, `proof:${status}`, by.trim(), note.trim());
					return updated;
				},
				addIdea: async ({ bot, jobId, idea }, ctx) => {
					const now = new Date().toISOString();
					let created!: BolderIdeaValue;
					await ideas.update((prev) => {
						const item = stripUndefinedDeep({
							id: makeIdeaId(prev),
							bot: bot.trim(),
							...(jobId?.trim() ? { jobId: jobId.trim() } : {}),
							idea: idea.trim(),
							state: "open" as const,
							createdAt: now,
						});
						created = stripUndefinedDeep(item);
						return [item, ...stripUndefinedDeep(prev)];
					}, ctx);
					return created;
				},
				setIdeaState: async ({ id, state }, ctx) => {
					let updated: BolderIdeaValue | undefined;
					await ideas.update(
						(prev) =>
							prev.map((it) => {
								if (it.id !== id) return stripUndefinedDeep(it);
								const next = stripUndefinedDeep({ ...it, state });
								updated = stripUndefinedDeep(next);
								return next;
							}),
						ctx,
					);
					if (!updated) throw new Error(`Idea not found: ${id}`);
					return updated;
				},
				setStretch: async ({ id, stretch }, ctx) => {
					const now = new Date().toISOString();
					let updated: WorkItemValue | undefined;
					await items.update(
						(prev) =>
							prev.map((it) => {
								if (it.id !== id) return stripUndefinedDeep(it);
								const next = stripUndefinedDeep({ ...it, stretch: stretch.trim(), updatedAt: now });
								updated = stripUndefinedDeep(next);
								return next;
							}),
						ctx,
					);
					if (!updated) throw new Error(`Work item not found: ${id}`);
					await appendActivity(id, "stretch", "system", stretch.trim().slice(0, 200));
					return updated;
				},
				addComment: async ({ itemId, by, text }) => {
					const list = readCurrentArray<WorkItemValue>(items);
					if (!list.some((it) => it.id === itemId)) throw new Error(`Work item not found: ${itemId}`);
					const now = new Date().toISOString();
					const entry: ActivityEntryValue = {
						id: `ACT-${Date.now()}`,
						itemId,
						action: "comment",
						by: by.trim(),
						detail: text.trim(),
						at: now,
					};
					await activity.update(
						(prev) => [entry, ...prev].slice(0, 200),
						BACKGROUND_CONTEXT,
					);
					return entry;
				},
				getActivity: async ({ itemId, lens }) => {
					const stored = readCurrentArray<ActivityEntryValue>(activity);
					const itemList = readCurrentArray<WorkItemValue>(items);
					const shown = new Set(lensOf(lens ?? "all", nodes.value).activity(buildPulseActivity(stored, itemList, 200), itemList).map(({ id, at }) => `${id} ${at}`));
					const all = lens === "work" ? stored.filter(({ id, at }) => shown.has(`${id} ${at}`)) : stored;
					if (itemId) return all.filter((e) => e.itemId === itemId);
					return [...all];
				},
				listProjects: async ({ mode, lens }) => {
					const shown = lens === "work" ? onlyWork.value.projects : nodes.value;
					return mode === undefined ? [...shown] : shown.filter((each) => each.mode === mode);
				},
				getPulse: async ({ limit, lens: through }) => {
					const nowIso = new Date().toISOString();
					const entries = readCurrentArray<ActivityEntryValue>(activity);
					const itemList = readCurrentArray<WorkItemValue>(items);
					const projectList = nodes.value;
					const lens = lensOf(through ?? "all", projectList);
					// Filtered before it is cut, so that what the lens hides doesn't show as missing lines.
					const pulseActivity = lens.activity(buildPulseActivity(entries, itemList, 200), itemList).slice(0, limit ?? 50);

					const now = Date.now();
					// A read that fails is an error, never an empty list: the page would say that nothing works.
					const { seen: chats, partial } = await runtime.value.host.root((root) => readChats(root as Ctx<PiRoamPrincipal>, now), BACKGROUND_CONTEXT);
					return stripUndefinedDeep({
						at: nowIso,
						activity: [...pulseActivity],
						...pulseOf(chats, projectList, through ?? "all", now),
						...(partial ? { partial } : {}),
					});
				},
				upsertProject: async (input, ctx) => {
					const now = new Date().toISOString();
					let saved: WorkProjectValue | undefined;
					let changed = false;
					await projects.update((prev) => {
						const res = applyUpsertProject(prev, input, now);
						saved = seen(res.next, res.project.slug);
						changed = res.changed;
						return stripUndefinedDeep(res.next);
					}, ctx);
					if (!saved) throw new Error("projects.update completed without running updater callback");
					if (changed) {
						await appendActivity(
							`project:${saved.slug}`,
							"project:upsert",
							"system",
							saved.private ? `Updated private project ${saved.name}` : `Updated ${saved.name} (${saved.mode})`,
						);
					}
					return saved;
				},
				addThought: async (input, ctx) => {
					const now = new Date().toISOString();
					const thoughtId = `TH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
					let saved: WorkProjectValue | undefined;
					let thoughtKind = input.kind ?? "thought";
					let thoughtText = "";
					await projects.update((prev) => {
						const target = resolveNodes(prev).find((each) => each.slug === input.slug.trim().toLowerCase());
						if (target?.private === true) throw new Error(`Cannot add thoughts to private project: ${target.slug}`);
						const res = applyAddThought(prev, input, now, thoughtId);
						saved = seen(res.next, res.project.slug);
						thoughtKind = res.thought.kind;
						thoughtText = res.thought.text;
						return stripUndefinedDeep(res.next);
					}, ctx);
					if (!saved) throw new Error("projects.update completed without running updater callback");
					await appendActivity(
						`project:${saved.slug}`,
						`thought:${thoughtKind}`,
						"mia",
						thoughtText.slice(0, 200),
					);
					return saved;
				},
				setPinned: async ({ slug, pinned }, ctx) => {
					let saved: WorkProjectValue | undefined;
					await projects.update((prev) => {
						const next = applySetPinned(prev, slug, pinned);
						saved = seen(next, slug.trim().toLowerCase());
						return stripUndefinedDeep(next);
					}, ctx);
					if (!saved) throw new Error("projects.update completed without running updater callback");
					return saved;
				},
				setParent: async ({ slug, parent }, ctx) => {
					let saved: WorkProjectValue | undefined;
					await projects.update((prev) => {
						const next = applySetParent(prev, slug, parent);
						saved = seen(next, slug.trim().toLowerCase());
						return stripUndefinedDeep(next);
					}, ctx);
					if (!saved) throw new Error("projects.update completed without running updater callback");
					return saved;
				},
				suggestJumps: async ({ slug, lens }) =>
					suggestJumps(slug, lens, nodes.value, readCurrentArray<DismissedJumpValue>(dismissed)),
				keepJump: async (input, ctx) => {
					let left: JumpSuggestionValue[] | undefined;
					await projects.update((prev) => {
						const next = applyKeepJump(prev, resolveNodes(prev), input);
						left = suggestJumps(input.slug, input.lens, resolveNodes(next), readCurrentArray<DismissedJumpValue>(dismissed));
						return stripUndefinedDeep(next);
					}, ctx);
					if (!left) throw new Error("projects.update completed without running updater callback");
					return left;
				},
				dismissJump: async (input, ctx) => {
					let left: JumpSuggestionValue[] | undefined;
					await dismissed.update((prev) => {
						const next = applyDismissJump(prev, nodes.value, input, new Date().toISOString());
						left = suggestJumps(input.slug, input.lens, nodes.value, next);
						return next;
					}, ctx);
					if (!left) throw new Error("dismissed.update completed without running updater callback");
					return left;
				},
				setProjectMode: async ({ slug, mode }, ctx) => {
					const now = new Date().toISOString();
					let result: SetProjectModeResultValue | undefined;
					await projects.update((prev) => {
						const res = applySetProjectMode(prev, slug, mode, now);
						const { project, demotedFocus, undo } = res.result;
						result = {
							project: seen(res.next, project.slug),
							...(demotedFocus === undefined ? {} : { demotedFocus: seen(res.next, demotedFocus.slug) }),
							undo: stripUndefinedDeep(undo),
						};
						return stripUndefinedDeep(res.next);
					}, ctx);
					if (!result) throw new Error("projects.update completed without running updater callback");
					await appendActivity(
						`project:${result.project.slug}`,
						`mode→${mode}`,
						"owner",
						`${result.project.name} → ${mode}`,
					);
					return result;
				},
				undoProjectMode: async (undo, ctx) => {
					const now = new Date().toISOString();
					let result: RestoreProjectModeResultValue | undefined;
					await projects.update((prev) => {
						const res = applyUndoProjectMode(prev, undo, now);
						const { project, restoredFocus } = res.result;
						result = {
							project: seen(res.next, project.slug),
							...(restoredFocus === undefined ? {} : { restoredFocus: seen(res.next, restoredFocus.slug) }),
						};
						return stripUndefinedDeep(res.next);
					}, ctx);
					if (!result) throw new Error("projects.update completed without running updater callback");
					await appendActivity(
						`project:${result.project.slug}`,
						`mode→${result.project.mode}`,
						"owner",
						`Undid mode change: ${result.project.name} → ${result.project.mode}`,
					);
					return result;
				},
				dispatchItem: async ({ id, sessionId, role }, ctx) => {
					const session = sessionId.trim() as SessionId;
					await mustMaySend(session, ctx);
					const list = readCurrentArray<WorkItemValue>(items);
					const item = list.find((it) => it.id === id);
					if (!item) throw new Error(`Work item not found: ${id}`);

					const roleLabel = role?.trim() || item.owner || "Specialist";
					const brief = [
						`[Ruddir Work Dispatch · ${item.id}]`,
						`Assigned to: ${roleLabel}`,
						`Title: ${item.title}`,
						`Stage: ${item.stage} · Priority: ${item.priority}`,
						item.wish ? `Wish: ${item.wish}` : "",
						item.worksWhen ? `Works when: ${item.worksWhen}` : "",
						"",
						"Follow Ruddir Operating Rules (Rules 2 & 3 beat everything). Update this job via ruddir__work__board__* tools as you progress, and raise a Rule 2 card in Inbox before any irreversible or external action.",
					]
						.filter(Boolean)
						.join("\n");

					await runtime.value.host.root(async (root) => {
						const control = await root.get(SessionControl, { session });
						try {
							await control.send(
								{
									text: brief,
									author: { kind: "plugin", plugin: workPlugin.name, name: `Work ${item.id}` },
									requestId: `ruddir-work:${item.id}:${Date.now()}`,
									whenBusy: "followUp",
								},
								root,
							);
						} finally {
							control.release();
						}
					}, BACKGROUND_CONTEXT);

					const now = new Date().toISOString();
					let updated: WorkItemValue | undefined;
					await items.update(
						(prev) =>
							prev.map((it) => {
								if (it.id !== id) return stripUndefinedDeep(it);
								const next = stripUndefinedDeep({
									...it,
									sessionId: sessionId.trim(),
									owner: role?.trim() ? role.trim() : it.owner,
									stage: it.stage === "wish" ? "building" : it.stage,
									updatedAt: now,
								});
								updated = stripUndefinedDeep(next);
								return next;
							}),
						BACKGROUND_CONTEXT,
					);
					if (!updated) throw new Error(`Work item not found: ${id}`);
					return updated;
				},
			};
		},
	});
});
