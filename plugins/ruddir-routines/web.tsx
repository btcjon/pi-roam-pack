import { defineFacet, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	AutoAwesomeIcon,
	BoltIcon,
	CalendarMonthIcon,
	ChatBubbleIcon,
	DeleteIcon,
	CloseIcon,
	ErrorLine,
	ExpandMoreIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	useLinks,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type ButtonHTMLAttributes, type FormEvent, type InputHTMLAttributes, type ReactNode, useState } from "react";
import { RoutinesKind, RoutinesView } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./routines.module.css";
import { formatScheduleLabel } from "./schedule.ts";

const ROUTINES_READ = ["routines", "runs"] as const;
const WS_CHILDREN = ["children"] as const;

const PRESETS = [
	{ label: "15m", mins: "15", daily: "" },
	{ label: "Hourly", mins: "60", daily: "" },
	{ label: "Daily 08:00", mins: "1440", daily: "08:00" },
	{ label: "Daily 18:00", mins: "1440", daily: "18:00" },
] as const;

const TEMPLATES = [
	{
		label: "Morning Brief",
		name: "Morning Brief",
		mins: "1440",
		daily: "08:00",
		prompt:
			"Review active items on the Work board, recall top priorities from Hindsight memory, and give Owner a concise 5-bullet morning brief with any blocked items first.",
	},
	{
		label: "Hourly Work Sweep",
		name: "Hourly Work Sweep",
		mins: "60",
		daily: "",
		prompt:
			"Check the Work board for any blocked items, stale reviews, or unverified real-try items. Report only what needs attention — stay quiet if everything is moving cleanly.",
	},
	{
		label: "Evening Digest",
		name: "Evening Digest",
		mins: "1440",
		daily: "18:00",
		prompt:
			"Summarize what shipped to live today, highlight any open Bolder Ideas worth promoting, and note anything waiting on Owner in the Inbox.",
	},
] as const;

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
	readonly tone?: "accent" | "soft" | "ghost" | "danger";
	readonly icon?: ReactNode;
	readonly pending?: boolean;
};

function Btn({ tone = "ghost", icon, pending = false, disabled, children, ...rest }: BtnProps) {
	return (
		<button
			type="button"
			{...rest}
			aria-busy={pending || undefined}
			className={styles.btn}
			data-tone={tone}
			disabled={disabled || pending}
		>
			{icon}
			{children}
		</button>
	);
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
	readonly onValueChange: (value: string) => void;
};

function Field({ onValueChange, ...rest }: FieldProps) {
	return (
		<input
			aria-label={rest.placeholder}
			autoComplete="off"
			type="text"
			{...rest}
			className={styles.field}
			onChange={(e) => onValueChange(e.target.value)}
		/>
	);
}

type SwitchProps = {
	readonly label: string;
	readonly checked: boolean;
	readonly disabled?: boolean;
	readonly onCheckedChange: (checked: boolean) => void;
};

function Switch({ label, checked, disabled, onCheckedChange }: SwitchProps) {
	return (
		<button
			aria-checked={checked}
			aria-label={label}
			className={styles.switch}
			disabled={disabled}
			onClick={() => onCheckedChange(!checked)}
			role="switch"
			type="button"
		>
			<span aria-hidden="true" className={styles.switchTrack}>
				<span className={styles.switchThumb} />
			</span>
		</button>
	);
}

const STATUS_TONE: Record<string, "positive" | "negative" | undefined> = {
	ok: "positive",
	error: "negative",
};

function RoutinesScreen({ held, workspace }: ThingViewProps<typeof RoutinesKind, typeof ROUTINES_READ>) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const wsHold = useWorkspace(workspace, WS_CHILDREN);
	const rawChildren = wsHold.kind === "ready" ? (wsHold.held.data.children as unknown) : undefined;
	const childList = Array.isArray(rawChildren)
		? rawChildren
		: rawChildren && typeof rawChildren === "object" && "rows" in rawChildren && Array.isArray((rawChildren as { rows: unknown }).rows)
			? (rawChildren as { rows: unknown[] }).rows
			: [];
	const sessions = (childList as readonly { workspace: string; kind: string; name: string }[])
		.filter((c) => c && typeof c.workspace === "string" && c.kind === "pi.sessions.session")
		.slice(0, 8);
	const write = held.can.write;
	const action = useAction(held);
	const [tab, setTab] = useState<"routines" | "history">("routines");
	const [expandedId, setExpandedId] = useState<string | null>(null);
	const [showNew, setShowNew] = useState(false);
	const [name, setName] = useState("");
	const [interval, setInterval] = useState("60");
	const [dailyTime, setDailyTime] = useState("");
	const [prompt, setPrompt] = useState("");
	const [targetSessionId, setTargetSessionId] = useState("");

	const routines = held.data.routines;
	const runs = held.data.runs;
	const enabledCount = routines.filter((r) => r.enabled).length;

	const handleCreate = (e: FormEvent) => {
		e.preventDefault();
		if (!write || !name.trim() || !prompt.trim()) return;
		const mins = Math.max(1, Math.min(10080, Number.parseInt(interval, 10) || 60));
		void action.run(async (ctx) => {
			await write.createRoutine(
				{
					name,
					intervalMinutes: mins,
					...(dailyTime.trim() ? { dailyTime: dailyTime.trim() } : {}),
					prompt,
					...(targetSessionId.trim() ? { targetSessionId: targetSessionId.trim() } : {}),
					enabled: true,
				},
				ctx,
			);
			setName("");
			setPrompt("");
			setDailyTime("");
			setTargetSessionId("");
			setShowNew(false);
		});
	};

	const applyTemplate = (tpl: (typeof TEMPLATES)[number]) => {
		setName(tpl.name);
		setInterval(tpl.mins);
		setDailyTime(tpl.daily);
		setPrompt(tpl.prompt);
		if (!targetSessionId && sessions[0]) setTargetSessionId(sessions[0].workspace);
		setShowNew(true);
	};

	const installStarterPack = () => {
		if (!write) return;
		const mia = sessions.find((s) => s.name.toLowerCase().includes("mia"));
		const ops = sessions.find(
			(s) => s.name.toLowerCase().includes("machine") || s.name.toLowerCase().includes("maintenance"),
		);
		const existingNames = new Set(routines.map((r) => r.name.toLowerCase()));
		const pack = [
			{
				name: "Morning Brief",
				intervalMinutes: 1440,
				dailyTime: "08:00",
				targetSessionId: mia?.workspace,
				prompt:
					"Generate Owner's Morning Brief: summarize active Work items, pending Inbox Rule 2 cards, primary-host host health (via ruddir__cockpit__hub__status), and top 3 priorities. Render a clean dark-themed HTML widget via pi.html-widgets alongside a 3-bullet summary.",
			},
			{
				name: "Hourly Work Sweep",
				intervalMinutes: 60,
				dailyTime: undefined,
				targetSessionId: mia?.workspace,
				prompt:
					"Check ruddir__work__board__list for any stuck, blocked, or unreviewed items. Check Burn Guard mode first. Only dispatch or nudge if Burn Guard is normal.",
			},
			{
				name: "System & Disk Health",
				intervalMinutes: 1440,
				dailyTime: "07:00",
				targetSessionId: ops?.workspace ?? mia?.workspace,
				prompt:
					"Run ruddir__cockpit__hub__status and check primary-host CPU, RAM, disk usage, and active services. Only raise a Rule 2 card if action or a restart is needed.",
			},
		].filter((item) => !existingNames.has(item.name.toLowerCase()));

		if (pack.length === 0) return;
		void action.run(async (ctx) => {
			for (const item of pack) {
				await write.createRoutine(
					{
						name: item.name,
						intervalMinutes: item.intervalMinutes,
						...(item.dailyTime ? { dailyTime: item.dailyTime } : {}),
						prompt: item.prompt,
						...(item.targetSessionId ? { targetSessionId: item.targetSessionId } : {}),
						enabled: false,
					},
					ctx,
				);
			}
		});
	};

	return (
		<div className={styles.root}>
			<header className={styles.header}>
				<div className={styles.titleGroup}>
					<h2 className={styles.title}>{t("viewTitle")}</h2>
					<span className={styles.countBadge}>{enabledCount} active</span>
				</div>
				<div className={styles.headerControls}>
					<nav aria-label="Routines views" className={styles.tabs}>
						<button
							aria-pressed={tab === "routines"}
							className={styles.tab}
							onClick={() => setTab("routines")}
							type="button"
						>
							Schedules
							<span className={styles.tabCount}>{routines.length}</span>
						</button>
						<button
							aria-pressed={tab === "history"}
							className={styles.tab}
							onClick={() => setTab("history")}
							type="button"
						>
							Run History
							<span className={styles.tabCount}>{runs.length}</span>
						</button>
					</nav>
					{write && tab === "routines" ? (
						<Btn
							aria-expanded={showNew}
							aria-label={t("newRoutine")}
							icon={showNew ? <CloseIcon /> : <AddIcon />}
							onClick={() => setShowNew((v) => !v)}
							title={t("newRoutine")}
							tone="soft"
						>
							New
						</Btn>
					) : null}
				</div>
			</header>

			<ErrorLine text={action.error} />

			{tab === "history" ? (
				runs.length === 0 ? (
					<div className={styles.empty}>No routine runs recorded yet.</div>
				) : (
					<ul className={styles.list}>
						{runs.map((rec) => (
							<li className={styles.run} key={rec.id}>
								<div className={styles.runHead}>
									<div className={styles.rowMain}>
										<span className={styles.dot} data-tone={rec.status === "ok" ? "positive" : "negative"} />
										<span className={styles.rowTitle}>{rec.routineName}</span>
									</div>
									<span className={styles.runTime}>
										<span className={styles.status} data-tone={rec.status === "ok" ? "positive" : "negative"}>
											{rec.status}
										</span>
										{" · "}
										{rec.trigger}
										{" · "}
										{rec.at.replace("T", " ").slice(0, 19)} UTC
									</span>
								</div>
								<p className={styles.note}>{rec.note}</p>
							</li>
						))}
					</ul>
				)
			) : (
				<>
					{write ? (
						<div className={styles.templates}>
							<span className={styles.templatesLabel}>Quick templates</span>
							{TEMPLATES.map((tpl) => (
								<Btn key={tpl.label} onClick={() => applyTemplate(tpl)}>
									{tpl.label}
								</Btn>
							))}
							{routines.length < 3 ? (
								<>
									<div className={styles.spacer} />
									<Btn icon={<AutoAwesomeIcon />} onClick={installStarterPack} pending={action.pending} tone="soft">
										Install Starter Pack (paused)
									</Btn>
								</>
							) : null}
						</div>
					) : null}

					{showNew && write ? (
						<form className={styles.panel} onSubmit={handleCreate}>
							<h3 className={styles.panelTitle}>New routine</h3>
							<div className={styles.formRow}>
								<label className={`${styles.labeled} ${styles.labeledWide}`}>
									<span className={styles.note}>Routine name</span>
									<Field aria-label={undefined} onValueChange={setName} placeholder="e.g. Morning Brief" value={name} />
								</label>
								<label className={styles.labeled}>
									<span className={styles.note}>Interval (min)</span>
									<Field
										aria-label={undefined}
										inputMode="numeric"
										onValueChange={setInterval}
										placeholder="60"
										value={interval}
									/>
								</label>
								<label className={styles.labeled}>
									<span className={styles.note}>Daily time (HH:MM)</span>
									<Field
										aria-label={undefined}
										onValueChange={setDailyTime}
										placeholder="08:00 (optional)"
										value={dailyTime}
									/>
								</label>
							</div>
							<div aria-label="Schedule presets" className={styles.pills} role="group">
								{PRESETS.map((p) => (
									<Btn
										aria-pressed={interval === p.mins && dailyTime === p.daily}
										key={p.label}
										onClick={() => {
											setInterval(p.mins);
											setDailyTime(p.daily);
										}}
									>
										{p.label}
									</Btn>
								))}
							</div>
							<textarea
								aria-label="Prompt"
								className={styles.field}
								onChange={(e) => setPrompt(e.target.value)}
								placeholder="Prompt or instructions to dispatch on schedule…"
								rows={3}
								value={prompt}
							/>
							<p className={styles.note}>Target session (pick a live session or paste ID)</p>
							{sessions.length > 0 ? (
								<div aria-label="Live sessions" className={styles.pills} role="group">
									{sessions.map((s) => (
										<Btn
											aria-pressed={targetSessionId === s.workspace}
											icon={<ChatBubbleIcon />}
											key={s.workspace}
											onClick={() => setTargetSessionId(s.workspace)}
											title={s.name}
										>
											{s.name.length > 28 ? `${s.name.slice(0, 27)}…` : s.name}
										</Btn>
									))}
								</div>
							) : null}
							<Field
								onValueChange={setTargetSessionId}
								placeholder="Target session ID (optional)"
								value={targetSessionId}
							/>
							<div className={styles.formActions}>
								<Btn onClick={() => setShowNew(false)}>Cancel</Btn>
								<Btn
									disabled={!name.trim() || !prompt.trim()}
									pending={action.pending}
									tone="accent"
									type="submit"
								>
									Save routine
								</Btn>
							</div>
						</form>
					) : null}

					{routines.length === 0 ? (
						<div className={styles.empty}>{t("emptyRoutines")}</div>
					) : (
						<div className={styles.list}>
							{routines.map((r) => {
								const expanded = expandedId === r.id;
								const tone = STATUS_TONE[r.lastStatus];
								return (
									<section
										className={styles.row}
										data-expanded={expanded ? "" : undefined}
										data-paused={r.enabled ? undefined : ""}
										key={r.id}
									>
										<div className={styles.rowHeader}>
											<button
												aria-expanded={expanded}
												className={styles.rowToggle}
												onClick={() => setExpandedId(expanded ? null : r.id)}
												type="button"
											>
												<span className={styles.rowMain}>
													<span className={styles.dot} data-tone={tone} />
													<span className={styles.rowTitle}>{r.name}</span>
												</span>
												<span className={styles.rowMeta}>
													<span>{formatScheduleLabel(r.intervalMinutes, r.dailyTime)}</span>
													<span className={styles.status} data-tone={tone}>
														{r.runCount > 0 ? `${r.lastStatus} · ${r.runCount} runs` : "Never run"}
													</span>
													{r.enabled ? null : <span>Paused</span>}
												</span>
											</button>
											{write ? (
												<>
													<Btn
														aria-label={`Run ${r.name} now`}
														icon={<BoltIcon />}
														onClick={() => void action.run((ctx) => write.runNow({ id: r.id }, ctx))}
														pending={action.pending}
														title="Run now"
													/>
													<Switch
														checked={r.enabled}
														disabled={action.pending}
														label={`${r.name} enabled`}
														onCheckedChange={(checked) =>
															void action.run((ctx) => write.toggleRoutine({ id: r.id, enabled: checked }, ctx))
														}
													/>
												</>
											) : null}
											<span aria-hidden="true" className={styles.chevron}>
												<ExpandMoreIcon />
											</span>
										</div>

										{expanded ? (
											<div className={styles.detail}>
												<div className={styles.detailField}>
													<span className={styles.label}>Prompt</span>
													<p className={styles.detailValue}>{r.prompt}</p>
												</div>
												{r.lastNote ? (
													<div className={styles.detailField}>
														<span className={styles.label}>Last run</span>
														<p className={styles.detailValue}>{r.lastNote}</p>
													</div>
												) : null}
												<div className={styles.detailField}>
													<span className={styles.label}>Webhook</span>
													<code className={styles.code}>
														POST /_ruddir/webhooks/routines/{r.id} (header: x-ruddir-webhook-secret)
													</code>
												</div>
												{write ? (
													<div className={styles.actionBar}>
														<Btn
															icon={<BoltIcon />}
															onClick={() => void action.run((ctx) => write.runNow({ id: r.id }, ctx))}
															pending={action.pending}
															tone="accent"
														>
															Run now
														</Btn>
														{r.targetSessionId ? (
															<Btn
																icon={<ChatBubbleIcon />}
																onClick={() =>
																	links.open({ kind: "workspace", workspace: r.targetSessionId as WorkspaceId })
																}
															>
																Open session
															</Btn>
														) : null}
														<div className={styles.spacer} />
														<Btn
															icon={<DeleteIcon />}
															onClick={() => void action.run((ctx) => write.deleteRoutine({ id: r.id }, ctx))}
															tone="danger"
														>
															Delete
														</Btn>
													</div>
												) : null}
											</div>
										) : null}
									</section>
								);
							})}
						</div>
					)}
				</>
			)}
		</div>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, RoutinesKind, {
		title: messages.message("kindTitle"),
		icon: CalendarMonthIcon,
		views: [
			{
				id: RoutinesView,
				title: messages.message("viewTitle"),
				area: "main",
				component: RoutinesScreen,
				read: ROUTINES_READ,
			},
		],
	});
	self.contribute(Translations, messages.translations);
});
