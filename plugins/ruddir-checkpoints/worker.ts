// Worker facet for `ruddir.checkpoints`:
// - Hooks `ToolTask.beforeTool` to capture a side-effect-free git tree snapshot (`GIT_INDEX_FILE=<tmp> git write-tree`)
//   before the first file-mutating tool (`write`, `edit`, `bash`, `powershell`, `apply_patch`) of each turn, with zero
//   git stash or branch pollution. Works identically on local and remote machines via `api.env.exec(...)`.
// - Exposes `checkpoints__list` and `checkpoints__rewind` tools so the agent or user can inspect or restore any
//   captured snapshot cleanly.

import { arr, bool, contribute, defineFacet, epochNow, int, obj, opt, str, uuidv7 } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	defineExtension,
	type ExecutionEnv,
	GenerationTask,
	hook,
	ToolTask,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { CheckpointEntry, SessionCheckpoints } from "./contract.ts";
import { captureGitTreeSnapshot } from "./helpers.ts";
import { checkpointsPlugin } from "./plugin.ts";

export { captureGitTreeSnapshot } from "./helpers.ts";

const MUTATING_TOOLS = new Set(["write", "edit", "bash", "powershell", "apply_patch"]);

async function execCapture(
	env: ExecutionEnv,
	cmd: string,
	cwd: string,
	timeoutMs: number,
	context: Parameters<typeof chord>[1],
): Promise<{ readonly exitCode: number; readonly output: string }> {
	let output = "";
	const res = await env.exec(
		cmd,
		{
			cwd,
			timeout: timeoutMs,
			onOutput: (chunk) => {
				if (output.length < 256_000) output += chunk;
			},
		},
		context,
	);
	if (!res.ok) return { exitCode: 1, output: res.error.message };
	return { exitCode: res.value.exitCode, output };
}

const checkpointsNamespace = {
	name: "checkpoints",
	description:
		"Per-turn side-effect-free git-object workspace checkpoints (captured before file mutations, zero stash pollution). Use `checkpoints__list` to inspect snapshots and `checkpoints__rewind` to restore files to a checkpoint.",
};

export default defineFacet((host) => {
	contribute(host, checkpointsPlugin.id("hooks"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		const harnessReg = self.registry(SessionHarness);
		const session = runtime.value.session;

		// Track whether we already captured a checkpoint for the active turn of each conversation.
		const capturedForConversation = new Set<string>();
		// Remember last treeHash per (conversation, folder) to avoid duplicate identical snapshots.
		const lastTreeByFolder = new Map<string, string>();

		const tools = [
			defineTool({
				name: "checkpoints__list",
				scope: "main",
				description: "List recent per-turn git-object checkpoints recorded for this session.",
				parameters: obj({ limit: opt(int({ min: 1, max: 100 })) }),
				structuredOutputSchema: obj({ checkpoints: arr(CheckpointEntry) }),
				replay: "safe",
				execute: async ({ limit }, _api, context) => {
					const checkpoints = await chord(async (ctx) => {
						const store = await ctx.get(SessionCheckpoints, { session });
						try {
							return await store.list({ limit: limit ?? 25 }, ctx);
						} finally {
							store.release();
						}
					}, context);
					return answered({ checkpoints });
				},
			}),
			defineTool({
				name: "checkpoints__rewind",
				scope: "main",
				description:
					"Restore the working tree to a previously captured checkpoint's git tree snapshot (`git read-tree --reset -u <treeHash>`). Takes a `checkpointId` from `checkpoints__list`.",
				parameters: obj({
					checkpointId: str({ min: 1, max: 120 }),
				}),
				structuredOutputSchema: obj({
					ok: bool(),
					treeHash: str(),
					folder: str(),
					detail: str(),
				}),
				execute: async ({ checkpointId }, api, context) => {
					const env = api.env;
					if (!env) {
						return answered({
							ok: false,
							treeHash: "",
							folder: "",
							detail: "No execution environment is attached to this conversation.",
						});
					}
					const entries = await chord(async (ctx) => {
						const store = await ctx.get(SessionCheckpoints, { session });
						try {
							return await store.list({ limit: 200 }, ctx);
						} finally {
							store.release();
						}
					}, context);
					const target = entries.find((e) => e.id === checkpointId.trim());
					if (!target) {
						return answered({
							ok: false,
							treeHash: "",
							folder: "",
							detail: `Checkpoint "${checkpointId}" not found for this session.`,
						});
					}
					if (!/^[0-9a-f]{7,64}$/i.test(target.treeHash)) {
						return answered({
							ok: false,
							treeHash: "",
							folder: target.folder,
							detail: "Invalid checkpoint tree hash.",
						});
					}
					// Snapshot current state BEFORE rewinding so a rewind itself can always be undone.
					const preSnap = await captureGitTreeSnapshot(async (cmd, opts) => {
						const r = await execCapture(env, cmd, opts.cwd ?? env.cwd, opts.timeoutMs ?? 15_000, context);
						return { exitCode: r.exitCode, stdout: r.output };
					}, target.folder || env.cwd);
					if (preSnap) {
						await chord(async (ctx) => {
							const store = await ctx.get(SessionCheckpoints, { session });
							try {
								await store.record(
									{
										id: uuidv7(),
										session,
										conversation: String(api.conversationId),
										at: epochNow(),
										folder: target.folder || env.cwd,
										treeHash: preSnap.treeHash,
										headRef: preSnap.headRef,
										triggerTool: "checkpoints__rewind",
										label: `Safety snapshot before rewind to ${target.treeHash.slice(0, 8)}`,
									},
									ctx,
								);
							} finally {
								store.release();
							}
						}, context).catch(() => {});
					}

					const restore = await execCapture(
						env,
						`git read-tree --reset -u ${target.treeHash}`,
						target.folder || env.cwd,
						20_000,
						context,
					);
					if (restore.exitCode !== 0) {
						return answered({
							ok: false,
							treeHash: target.treeHash,
							folder: target.folder,
							detail: `Rewind failed: ${restore.output.trim() || `exit ${restore.exitCode}`}`,
						});
					}
					return answered({
						ok: true,
						treeHash: target.treeHash,
						folder: target.folder,
						detail: `Restored workspace to tree ${target.treeHash.slice(0, 10)} (${target.label}).`,
					});
				},
			}),
		];

		const extension = defineExtension({
			name: "ruddir-checkpoints",
			namespace: checkpointsNamespace,
			tools,
			hooks: [
				hook(GenerationTask, {
					onRunEnd: (_end, api) => {
						capturedForConversation.delete(String(api.conversationId));
					},
				}),
				hook(ToolTask, {
					beforeTool: async (call, api, context) => {
						if (!MUTATING_TOOLS.has(call.name)) return undefined;
						const convKey = String(api.conversationId);
						if (capturedForConversation.has(convKey)) return undefined;
						const open = harnessReg.value;
						if (!open) return undefined;
						const loc = await open.location(conversationKey(api.conversationId), context);
						if (!loc) return undefined;
						const env = await open.env(loc, context);
						if (!env || !env.cwd) return undefined;

						capturedForConversation.add(convKey);
						try {
							const snap = await captureGitTreeSnapshot(async (cmd, opts) => {
								const r = await execCapture(env, cmd, opts.cwd ?? env.cwd, opts.timeoutMs ?? 15_000, context);
								return { exitCode: r.exitCode, stdout: r.output };
							}, env.cwd);
							if (!snap) return undefined;
							const dedupKey = `${convKey}:${env.cwd}`;
							if (lastTreeByFolder.get(dedupKey) === snap.treeHash) return undefined;
							lastTreeByFolder.set(dedupKey, snap.treeHash);

							const argPath =
								typeof call.arguments === "object" &&
								call.arguments !== null &&
								typeof (call.arguments as Record<string, unknown>).path === "string"
									? String((call.arguments as Record<string, unknown>).path)
									: "";
							const label = argPath ? `Before ${call.name} (${argPath.slice(0, 80)})` : `Before ${call.name}`;

							await chord(async (ctx) => {
								const store = await ctx.get(SessionCheckpoints, { session });
								try {
									await store.record(
										{
											id: uuidv7(),
											session,
											conversation: convKey,
											at: epochNow(),
											folder: env.cwd,
											treeHash: snap.treeHash,
											headRef: snap.headRef,
											triggerTool: call.name,
											label,
										},
										ctx,
									);
								} finally {
									store.release();
								}
							}, context);
						} catch {
							// Never block tool execution if checkpoint capture fails (e.g. non-git folder or read-only dir).
						}
						return undefined;
					},
				}),
			],
		});

		self.contribute(HarnessPlugins, [extension]);
	});
});
