import { defineFacet, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AppsIcon,
	AutoAwesomeIcon,
	CalendarMonthIcon,
	ChatBubbleIcon,
	ErrorLine,
	FolderIcon,
	LockIcon,
	MemoryIcon,
	RefreshIcon,
	TaskAltIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	useLinks,
	useMessages,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ButtonHTMLAttributes,
	type FormEvent,
	type InputHTMLAttributes,
	type ReactNode,
	useEffect,
	useState,
} from "react";
import styles from "./cockpit.module.css";
import { type BurnSummaryValue, CockpitKind, CockpitView, type HostStatsValue } from "./contract.ts";
import { messages } from "./messages.ts";

const COCKPIT_READ = ["burnGuard", "fleet"] as const;

const ROSTER = [
	{
		key: "mia",
		role: "Mia (Chief of Staff)",
		tier: "T3 · Claude Max",
		scope: "Main chat stays free; hands work over, writes Rule 2 cards, asks for approvals.",
	},
	{
		key: "planner",
		role: "Planner",
		tier: "T3 · Claude Opus",
		scope: "Plans, architecture, multi-part wishes, files scoped jobs in Work.",
	},
	{
		key: "design",
		role: "Design",
		tier: "T3 · Claude Opus",
		scope: "Screens, cards, wording, visual polish, and UX clarity.",
	},
	{
		key: "ops",
		role: "Machine Maintenance",
		tier: "T2 · Codex / Ops",
		scope: "Server, disk, memory, backups, reconnects, and DB hygiene.",
	},
	{
		key: "research-agent",
		role: "Research & Notion",
		tier: "T2 · Gemini / Claude",
		scope: "Deep research, web verification, Notion synthesis, and World Context.",
	},
	{
		key: "reviewer",
		role: "Reviewer A / C",
		tier: "T3 · Independent Subagent",
		scope: "High-stakes review: money, sign-ins, keys, sends, deletes, DB, restarts, merges.",
	},
	{
		key: "tester",
		role: "Tester",
		tier: "T2 · Separate Subagent",
		scope: "Independent real-try verification with proof before anything is called done.",
	},
	{
		key: "place-finance",
		role: "Finance / Client Delivery",
		tier: "Private Place",
		scope: "Private chats only — never logged in shared work trackers or public files.",
	},
] as const;

const TIERS = [
	{ tier: "T0 · Script ($0)", desc: "Deterministic scripts, checks, and cron — zero tokens." },
	{ tier: "T1 · Fast", desc: "Triage, summaries, quick lookups, and high-fan-out scans." },
	{ tier: "T2 · Workhorse", desc: "Scoped builds, test writing, refactors, and routine research." },
	{ tier: "T3 · Frontier", desc: "Architecture, Mia COS, Planner, Design, and high-stakes review." },
] as const;

const RULES = [
	"1. Aim higher than asked — find the root cause; write 'Stretch:' on jobs.",
	"2. Owner decides — money, sends/posts, publishing, deletes, sign-ins/keys/access, taste, forced restarts, anything irreversible. One Rule 2 card in Inbox. No answer = no.",
	"3. Private stays private — family, faith, health, finance, clients stay in their own chats. Never print secrets/keys.",
	"4. All work in one place — code work starts as a scoped job in Work with 'Works when'. What Owner stopped stays stopped.",
	"5. Bold in idea, small in step — fix root causes, include a test that fails without the fix.",
	"6. Someone else reviews — independent Reviewer Verdict form (never self-review).",
	"7. Someone else tries it — independent Tester real-try proof ('Not tried yet' until then).",
	"8. Done means it runs and was tried — built or merged is not done.",
] as const;

const PARKED = [
	"Pi Durable (standalone)",
	"OpenRig (orchd2)",
	"Writing to Dropbox",
	"OpenCode Go",
	"Windmill (paused)",
	"Auto-Ship / old GitHub merge queue",
	"Parked bots: Product Design B/C, Fast-Fix & Infra Eng",
] as const;

const PILLARS = [
	"Native Inbox (bottom-left rail icon) handles Rule 2 Approval cards + automatic bash gate",
	"Work (sidebar) tracks Wish → Build → Review → Real Try → Live, Bolder Ideas, and RSI pass rate",
	"Routines (sidebar) runs interval & daily HH:MM schedules + signed webhooks into target sessions",
	"Memory & World (sidebar) stores durable World Context facts searchable by every agent",
] as const;

const MODE_TONE = { normal: "positive", conserve: "warning", paused: "negative" } as const;

type Tone = "accent" | "positive" | "negative" | "warning";

function usageTone(usedPct: number): Tone {
	return usedPct >= 90 ? "negative" : usedPct >= 75 ? "warning" : "positive";
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
	readonly tone?: "accent" | "soft" | "ghost";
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

function Tag({ tone, children }: { readonly tone?: Tone; readonly children: ReactNode }) {
	return (
		<span className={styles.tag} data-tone={tone}>
			{children}
		</span>
	);
}

type StatProps = {
	readonly label: string;
	readonly value: ReactNode;
	readonly unit?: string;
	readonly note?: string;
	readonly large?: boolean;
	/** Draws a meter under the value. */
	readonly pct?: number;
	readonly tone?: Tone;
};

function Stat({ label, value, unit, note, large = false, pct, tone }: StatProps) {
	return (
		<div className={styles.stat}>
			<span className={styles.label}>{label}</span>
			<p className={styles.statValue} data-size={large ? "large" : undefined}>
				{value}
				{unit ? <span className={styles.statUnit}> {unit}</span> : null}
			</p>
			{pct === undefined ? null : (
				<span aria-hidden="true" className={styles.meter} data-tone={tone}>
					<span className={styles.meterFill} style={{ inlineSize: `${pct}%` }} />
				</span>
			)}
			{note ? <p className={styles.note}>{note}</p> : null}
		</div>
	);
}

function CockpitScreen({ held, workspace }: ThingViewProps<typeof CockpitKind, typeof COCKPIT_READ>) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const globalThings = useThings(workspace);
	const workThing = globalThings.kind === "ready" ? globalThings.rows.find((r) => r.kind === "ruddir.work.board") : undefined;
	const routinesThing =
		globalThings.kind === "ready" ? globalThings.rows.find((r) => r.kind === "ruddir.routines.scheduler") : undefined;
	const worldThing =
		globalThings.kind === "ready" ? globalThings.rows.find((r) => r.kind === "ruddir.world.brain") : undefined;
	const gateThing =
		globalThings.kind === "ready" ? globalThings.rows.find((r) => r.kind === "ruddir.approvals.gate") : undefined;

	const read = held.can.read;
	const edit = held.can.edit;
	const action = useAction(held);
	const [tab, setTab] = useState<"overview" | "roster" | "burn" | "rules">("overview");
	const [editingReserves, setEditingReserves] = useState(false);
	const [host, setHost] = useState<HostStatsValue | null>(null);
	const [burnRows, setBurnRows] = useState<readonly BurnSummaryValue[]>([]);
	const [burnLoaded, setBurnLoaded] = useState(false);
	const [burnUpdatedAt, setBurnUpdatedAt] = useState<string | null>(null);
	const bg = held.data.burnGuard;
	const fleet = Array.isArray(held.data.fleet) ? held.data.fleet : [];
	const fleetByKey = new Map(fleet.map((m) => [m.key, m]));
	const places = fleet.filter((m) => m.kind === "place");

	const [claudePct, setClaudePct] = useState(String(bg.claudeReservePct));
	const [codexPct, setCodexPct] = useState(String(bg.codexReservePct));
	const [geminiPct, setGeminiPct] = useState(String(bg.geminiReservePct));
	const [note, setNote] = useState(bg.note);

	const refreshHost = () => {
		if (!read) return;
		void action.run(async (ctx) => {
			const stats = await read.hostStats({}, ctx);
			setHost(stats);
		});
	};

	const formatStamp = () =>
		new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

	const refreshBurn = () => {
		if (!read) return;
		void action.run(async (ctx) => {
			const rows = await read.burnSnapshot({}, ctx);
			setBurnRows(rows);
			setBurnLoaded(true);
			setBurnUpdatedAt(formatStamp());
		});
	};

	useEffect(() => {
		if (tab !== "burn" || !read || burnLoaded) return;
		let cancelled = false;
		void action.run(async (ctx) => {
			const rows = await read.burnSnapshot({}, ctx);
			if (!cancelled) {
				setBurnRows(rows);
				setBurnLoaded(true);
				setBurnUpdatedAt(formatStamp());
			}
		});
		return () => {
			cancelled = true;
		};
	}, [tab, Boolean(read), burnLoaded]);

	useEffect(() => {
		if (!read) return;
		let cancelled = false;
		void action.run(async (ctx) => {
			const stats = await read.hostStats({}, ctx);
			if (!cancelled) setHost(stats);
		});
		return () => {
			cancelled = true;
		};
	}, [Boolean(read)]);

	const clampPct = (v: string, fallback: number) => {
		const n = Number.parseInt(v, 10);
		return Number.isNaN(n) ? fallback : Math.max(0, Math.min(50, n));
	};

	const saveReserves = (e: FormEvent) => {
		e.preventDefault();
		if (!edit) return;
		void action.run(async (ctx) => {
			await edit.setBurnGuard(
				{
					claudeReservePct: clampPct(claudePct, bg.claudeReservePct),
					codexReservePct: clampPct(codexPct, bg.codexReservePct),
					geminiReservePct: clampPct(geminiPct, bg.geminiReservePct),
					note,
				},
				ctx,
			);
			setEditingReserves(false);
		});
	};

	return (
		<div className={styles.root}>
			<header className={styles.header}>
				<div className={styles.titleGroup}>
					<h2 className={styles.title}>{t("viewTitle")}</h2>
					<Tag tone={MODE_TONE[bg.mode]}>Burn Guard: {bg.mode}</Tag>
				</div>
				<nav aria-label="Cockpit views" className={styles.tabs}>
					<button
						aria-pressed={tab === "overview"}
						className={styles.tab}
						onClick={() => setTab("overview")}
						type="button"
					>
						Overview & Pacing
					</button>
					<button
						aria-pressed={tab === "roster"}
						className={styles.tab}
						onClick={() => setTab("roster")}
						type="button"
					>
						Who Does What
						<span className={styles.tabCount}>{ROSTER.length}</span>
					</button>
					<button
						aria-pressed={tab === "burn"}
						className={styles.tab}
						onClick={() => setTab("burn")}
						type="button"
					>
						Burn Log
						{burnRows.length > 0 ? <span className={styles.tabCount}>{burnRows.length}</span> : null}
					</button>
					<button
						aria-pressed={tab === "rules"}
						className={styles.tab}
						onClick={() => setTab("rules")}
						type="button"
					>
						Rule Book
					</button>
				</nav>
			</header>

			<ErrorLine text={action.error} />

			{tab === "overview" ? (
				<>
					<div className={styles.quickLinks}>
						{workThing ? (
							<Btn
								icon={<TaskAltIcon />}
								onClick={() => links.open({ kind: "thing", workspace, thing: workThing.thing })}
								tone="soft"
							>
								Open Work Board
							</Btn>
						) : null}
						{routinesThing ? (
							<Btn
								icon={<CalendarMonthIcon />}
								onClick={() => links.open({ kind: "thing", workspace, thing: routinesThing.thing })}
								tone="soft"
							>
								Open Routines
							</Btn>
						) : null}
						{worldThing ? (
							<Btn
								icon={<MemoryIcon />}
								onClick={() => links.open({ kind: "thing", workspace, thing: worldThing.thing })}
								tone="soft"
							>
								Open Memory & World
							</Btn>
						) : null}
						{gateThing ? (
							<Btn
								icon={<LockIcon />}
								onClick={() => links.open({ kind: "thing", workspace, thing: gateThing.thing }, { kind: "settings" })}
								tone="soft"
							>
								Configure Rule 2 Gate
							</Btn>
						) : null}
					</div>

					<section className={styles.panel}>
						<div className={styles.panelHead}>
							<div className={styles.wrap}>
								<h3 className={styles.panelTitle}>Live Host Health</h3>
								{host ? (
									<Tag tone="positive">
										{host.hostname} · {host.platform}
									</Tag>
								) : null}
								<Tag tone={fleet.length >= 9 ? "positive" : undefined}>Fleet: {fleet.length}/9</Tag>
							</div>
							<Btn icon={<RefreshIcon />} onClick={refreshHost} pending={action.pending}>
								Refresh
							</Btn>
						</div>
						{host ? (
							<div className={styles.stats}>
								<Stat label="Uptime" value={host.uptimeLabel} />
								<Stat label="CPU load (1m)" value={host.load1.toFixed(2)} />
								<Stat
									label="Memory free"
									note={`${host.memUsedPct}% used`}
									pct={host.memUsedPct}
									tone={usageTone(host.memUsedPct)}
									unit={`/ ${host.totalMemGb} GB`}
									value={host.freeMemGb}
								/>
								<Stat
									label="Disk free"
									note={`${host.diskUsedPct}% used`}
									pct={host.diskUsedPct}
									tone={usageTone(host.diskUsedPct)}
									unit={`/ ${host.diskTotalGb} GB`}
									value={host.diskFreeGb}
								/>
							</div>
						) : (
							<p className={styles.note}>Loading host telemetry…</p>
						)}
					</section>

					<section className={styles.panel}>
						<div className={styles.panelHead}>
							<h3 className={styles.panelTitle}>Burn Guard & Anti-Burn Routing</h3>
							{edit ? (
								<div className={styles.wrap}>
									<div aria-label="Burn Guard mode" className={styles.segments} role="group">
										{(["normal", "conserve", "paused"] as const).map((m) => (
											<Btn
												aria-pressed={bg.mode === m}
												key={m}
												onClick={() => void action.run((ctx) => edit.setBurnGuard({ mode: m }, ctx))}
												pending={action.pending}
											>
												<span className={styles.dot} data-tone={bg.mode === m ? MODE_TONE[m] : undefined} />
												{m}
											</Btn>
										))}
									</div>
									<Btn
										aria-expanded={editingReserves}
										onClick={() => {
											setClaudePct(String(bg.claudeReservePct));
											setCodexPct(String(bg.codexReservePct));
											setGeminiPct(String(bg.geminiReservePct));
											setNote(bg.note);
											setEditingReserves((v) => !v);
										}}
										tone="soft"
									>
										{editingReserves ? "Close" : "Edit reserves"}
									</Btn>
								</div>
							) : null}
						</div>
						<p className={styles.note}>{bg.note}</p>
						<div className={styles.stats}>
							<Stat
								label="Claude Max reserve"
								large
								note="Protected for Mia COS & Planner"
								value={`${bg.claudeReservePct}%`}
							/>
							<Stat
								label="OpenAI Codex reserve"
								large
								note="Workhorse builds & verification"
								value={`${bg.codexReservePct}%`}
							/>
							<Stat
								label="Gemini reserve"
								large
								note="Parallel builders & research"
								value={`${bg.geminiReservePct}%`}
							/>
						</div>
						{editingReserves && edit ? (
							<form className={`${styles.editor} ${styles.panelRule}`} onSubmit={saveReserves}>
								<div className={styles.formRow}>
									<label className={styles.labeled}>
										<span className={styles.note}>Claude %</span>
										<Field aria-label={undefined} inputMode="numeric" onValueChange={setClaudePct} value={claudePct} />
									</label>
									<label className={styles.labeled}>
										<span className={styles.note}>Codex %</span>
										<Field aria-label={undefined} inputMode="numeric" onValueChange={setCodexPct} value={codexPct} />
									</label>
									<label className={styles.labeled}>
										<span className={styles.note}>Gemini %</span>
										<Field aria-label={undefined} inputMode="numeric" onValueChange={setGeminiPct} value={geminiPct} />
									</label>
								</div>
								<Field onValueChange={setNote} placeholder="Pacing note…" value={note} />
								<div className={styles.formActions}>
									<Btn onClick={() => setEditingReserves(false)}>Cancel</Btn>
									<Btn pending={action.pending} tone="accent" type="submit">
										Save reserves
									</Btn>
								</div>
							</form>
						) : null}
						<div className={`${styles.tiers} ${styles.panelRule}`}>
							{TIERS.map((row) => (
								<div key={row.tier}>
									<p className={styles.tierName}>{row.tier}</p>
									<p className={styles.note}>{row.desc}</p>
								</div>
							))}
						</div>
					</section>

					<section className={styles.panel}>
						<h3 className={styles.panelTitle}>Native Pi Roam Pillars Active</h3>
						<ul className={styles.lines}>
							{PILLARS.map((pillar) => (
								<li className={styles.line} key={pillar}>
									<span aria-hidden="true" className={styles.lineMark}>
										•
									</span>
									<span className={styles.lineText}>{pillar}</span>
								</li>
							))}
						</ul>
					</section>
				</>
			) : null}

			{tab === "roster" ? (
				<>
					<section className={styles.panel}>
						<div className={styles.panelHead}>
							<h3 className={styles.panelTitle}>Ruddir Standing Fleet & Private Places</h3>
							{edit ? (
								<Btn
									icon={<AutoAwesomeIcon />}
									onClick={() => void action.run((ctx) => edit.bootstrapFleet({}, ctx))}
									pending={action.pending}
									tone={fleet.length >= 9 ? "soft" : "accent"}
								>
									{fleet.length >= 9 ? "Sync Fleet" : "Bootstrap Ruddir Fleet"}
								</Btn>
							) : null}
						</div>
						<p className={styles.note}>
							{fleet.length > 0
								? `${fleet.length}/9 standing specialist sessions & isolated Places live on this Pi.`
								: "Creates Mia, Planner, Design, Machine Maintenance, Research & Notion sessions plus Engineering, Research, Finance (Private) & Clients (Private) Places."}
						</p>
					</section>

					<ul className={styles.list}>
						{ROSTER.map((r) => {
							const member = fleetByKey.get(r.key);
							return (
								<li className={styles.row} key={r.role}>
									<div className={styles.rowHead}>
										<div className={styles.rowMain}>
											<span className={styles.rowTitle}>{r.role}</span>
											<Tag tone={r.tier.includes("Private") ? "warning" : "accent"}>{r.tier}</Tag>
										</div>
										{member ? (
											<Btn
												icon={member.kind === "place" ? <FolderIcon /> : <ChatBubbleIcon />}
												onClick={() =>
													links.open({ kind: "workspace", workspace: member.workspaceId as WorkspaceId })
												}
												tone="soft"
											>
												{member.kind === "place" ? "Open Place" : "Open Chat"}
											</Btn>
										) : null}
									</div>
									<p className={styles.note}>{r.scope}</p>
								</li>
							);
						})}
					</ul>

					{places.length > 0 ? (
						<section className={styles.panel}>
							<h3 className={styles.panelTitle}>Persistent Places (Rule 3 Isolation)</h3>
							<div className={styles.wrap}>
								{places.map((p) => (
									<Btn
										icon={p.isPrivate ? <LockIcon /> : <FolderIcon />}
										key={p.key}
										onClick={() => links.open({ kind: "workspace", workspace: p.workspaceId as WorkspaceId })}
										tone="soft"
									>
										{p.name}
									</Btn>
								))}
							</div>
						</section>
					) : null}
				</>
			) : null}

			{tab === "burn" ? (
				<>
					<div className={styles.panelHead}>
						<div className={styles.wrap}>
							<h3 className={styles.panelTitle}>Provider Token &amp; Cost Ledger</h3>
							{burnUpdatedAt ? <Tag>Updated {burnUpdatedAt}</Tag> : null}
						</div>
						<Btn icon={<RefreshIcon />} onClick={refreshBurn} pending={action.pending} tone="soft">
							Refresh
						</Btn>
					</div>
					{burnRows.length === 0 ? (
						<div className={styles.empty}>
							{burnLoaded ? (
								<>
									<p className={styles.emptyTitle}>No token burn entries logged yet</p>
									<p className={styles.note}>
										Agents report session usage via{" "}
										<code className={styles.code}>ruddir__cockpit__hub__report_burn</code> to track
										per-provider spend, calls, and token totals.
									</p>
									<Btn icon={<RefreshIcon />} onClick={refreshBurn} pending={action.pending} tone="soft">
										Refresh now
									</Btn>
								</>
							) : (
								<p className={styles.note}>Loading burn snapshot…</p>
							)}
						</div>
					) : (
						<>
							<section className={styles.panel}>
								<div className={styles.stats}>
									<Stat
										label="Total spend"
										large
										value={`$${burnRows.reduce((s, r) => s + r.totalCost, 0).toFixed(4)}`}
									/>
									<Stat
										label="Model calls"
										large
										value={burnRows.reduce((s, r) => s + r.totalCalls, 0).toLocaleString()}
									/>
									<Stat
										label="Input + output tokens"
										large
										value={burnRows.reduce((s, r) => s + r.totalInput + r.totalOutput, 0).toLocaleString()}
									/>
								</div>
							</section>
							<ul className={styles.list}>
								{burnRows.map((row) => (
									<li className={styles.row} key={row.provider}>
										<div className={styles.rowHead}>
											<span className={styles.rowTitle}>{row.provider}</span>
											<span className={styles.statValue}>${row.totalCost.toFixed(4)}</span>
										</div>
										<p className={styles.note}>
											{row.totalCalls.toLocaleString()} calls · {row.totalInput.toLocaleString()} in ·{" "}
											{row.totalOutput.toLocaleString()} out · {row.totalCacheRead.toLocaleString()} cache read ·{" "}
											{row.entryCount} entries
										</p>
									</li>
								))}
							</ul>
						</>
					)}
				</>
			) : null}

			{tab === "rules" ? (
				<>
					<section className={styles.panel}>
						<h3 className={styles.panelTitle}>Ruddir Operating Rules (Rules 2 & 3 beat everything)</h3>
						<ul className={styles.lines}>
							{RULES.map((rule) => {
								const split = rule.indexOf(" ");
								return (
									<li className={styles.line} key={rule}>
										<span className={styles.lineMark}>{rule.slice(0, split)}</span>
										<span className={styles.lineText}>{rule.slice(split + 1)}</span>
									</li>
								);
							})}
						</ul>
					</section>
					<section className={styles.panel}>
						<h3 className={styles.panelTitle}>Parked — Do Not Start Unless Asked (NOT-NOW.md)</h3>
						<div className={styles.wrap}>
							{PARKED.map((p) => (
								<Tag key={p}>{p}</Tag>
							))}
						</div>
					</section>
				</>
			) : null}
		</div>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, CockpitKind, {
		title: messages.message("kindTitle"),
		icon: AppsIcon,
		views: [
			{
				id: CockpitView,
				title: messages.message("viewTitle"),
				area: "main",
				component: CockpitScreen,
				read: COCKPIT_READ,
			},
		],
	});
	self.contribute(Translations, messages.translations);
});
