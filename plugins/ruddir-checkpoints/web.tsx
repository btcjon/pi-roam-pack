// Web facet for `ruddir.checkpoints`: session side pane listing per-turn git-object checkpoints with copyable / agent rewind.

import { Button } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, HistoryIcon, useAction, useHeld, plugin as webPlugin } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, type SidePartProps, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useState } from "react";
import { type CheckpointEntry, SessionCheckpoints } from "./contract.ts";
import { messages } from "./messages.ts";

const checkpointsWeb = webPlugin("ruddir.checkpoints");
const CheckpointsPaneToken = checkpointsWeb.sidePart<undefined>("pane");
const READ_REV = ["revision"] as const;

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: CheckpointsPaneToken,
			title: messages.message("paneTitle"),
			icon: HistoryIcon,
			component: CheckpointsPane,
		}),
	]);
	self.contribute(Translations, messages.translations);
});

function CheckpointsPane({ session }: SidePartProps<undefined>) {
	const hold = useHeld(SessionCheckpoints, { session }, READ_REV);
	const revision = hold.kind === "ready" ? hold.held.data.revision : 0;
	const plain = hold.kind === "ready" ? hold.held.plain : undefined;
	const loadAction = useAction();
	const clearAction = useAction();

	const [rows, setRows] = useState<readonly CheckpointEntry[]>([]);
	const [copiedId, setCopiedId] = useState<string>();
	const [copiedToolId, setCopiedToolId] = useState<string>();

	const reload = useEffectEvent(async () => {
		if (!plain) return;
		const res = await loadAction.run((ctx) => plain.list({ limit: 50 }, ctx));
		if (res.kind === "done") setRows(res.value);
	});

	useEffect(() => {
		if (!plain) return;
		void revision;
		void reload();
	}, [plain, revision]);

	const copyRewind = (entry: CheckpointEntry) => {
		const cmd = `git read-tree --reset -u ${entry.treeHash}`;
		void navigator.clipboard?.writeText(cmd).then(() => {
			setCopiedId(entry.id);
			setTimeout(() => setCopiedId((cur) => (cur === entry.id ? undefined : cur)), 2000);
		});
	};

	const copyToolCall = (entry: CheckpointEntry) => {
		void navigator.clipboard
			?.writeText(`checkpoints__rewind({ checkpointId: "${entry.id}" })`)
			.then(() => {
				setCopiedToolId(entry.id);
				setTimeout(() => setCopiedToolId((cur) => (cur === entry.id ? undefined : cur)), 2000);
			});
	};

	const clearAll = async () => {
		if (!plain) return;
		const res = await clearAction.run((ctx) => plain.clear({}, ctx));
		if (res.kind === "done") setRows([]);
	};

	return (
		<div
			style={{
				padding: "12px",
				display: "grid",
				gap: "10px",
				color: "var(--semantic-color-text-primary)",
			}}
			data-checkpoints-pane=""
		>
			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
				<strong style={{ fontSize: "0.95rem" }}>Git Checkpoints</strong>
				{rows.length > 0 ? (
					<Button
						density="compact"
						disabled={clearAction.pending}
						hierarchy="secondary"
						onClick={() => void clearAll()}
						type="button"
					>
						Clear list
					</Button>
				) : null}
			</div>
			<p style={{ margin: 0, fontSize: "0.82rem", color: "var(--semantic-color-text-secondary)" }}>
				Side-effect-free git tree snapshots captured automatically before file mutations (zero stash pollution). Ask
				the agent to run <code style={{ fontFamily: "var(--semantic-font-family-code)" }}>checkpoints__rewind</code>{" "}
				with an ID, or copy the git restore command.
			</p>
			{rows.length === 0 ? (
				<div style={{ fontSize: "0.86rem", color: "var(--semantic-color-text-secondary)", padding: "8px 0" }}>
					No checkpoints recorded yet in this session.
				</div>
			) : (
				<div style={{ display: "grid", gap: "8px" }}>
					{rows.map((entry) => (
						<div
							key={entry.id}
							style={{
								border: "1px solid var(--semantic-color-border-secondary)",
								borderRadius: "var(--semantic-dimension-radius-medium)",
								background: "var(--semantic-color-background-surface)",
								padding: "10px",
								display: "grid",
								gap: "4px",
								fontSize: "0.84rem",
							}}
						>
							<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
								<strong>{entry.label || `Before ${entry.triggerTool}`}</strong>
								<span style={{ color: "var(--semantic-color-text-secondary)", fontSize: "0.78rem" }}>
									{new Date(entry.at).toLocaleTimeString([], {
										hour: "2-digit",
										minute: "2-digit",
										second: "2-digit",
									})}
								</span>
							</div>
							<div
								style={{
									color: "var(--semantic-color-text-secondary)",
									fontSize: "0.78rem",
									wordBreak: "break-all",
								}}
							>
								Tree <code style={{ fontFamily: "var(--semantic-font-family-code)" }}>{entry.treeHash.slice(0, 10)}</code>
								{entry.headRef ? ` · ${entry.headRef}` : ""} ·{" "}
								<code style={{ fontFamily: "var(--semantic-font-family-code)" }}>{entry.folder}</code>
							</div>
							<div style={{ display: "flex", gap: "6px", paddingTop: "4px", flexWrap: "wrap" }}>
								<Button density="compact" hierarchy="secondary" onClick={() => copyRewind(entry)} type="button">
									{copiedId === entry.id ? "Copied git restore" : "Copy git restore"}
								</Button>
								<Button density="compact" hierarchy="secondary" onClick={() => copyToolCall(entry)} type="button">
									{copiedToolId === entry.id ? "Copied ID" : "Copy ID"}
								</Button>
							</div>
						</div>
					))}
				</div>
			)}
			<ErrorLine text={loadAction.error || clearAction.error} />
		</div>
	);
}
