// The Usage & Plans dashboard: what the plans saved against API prices, the live limits, and the cost per day and
// provider. The pane and the settings section draw it alike, laid out by its own width, not the window's.

import "./dashboard.css";
import {
	BACKGROUND_CONTEXT,
	PI_WORKSPACE,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	RefreshIcon,
	useAction,
	useHeld,
	useLinks,
	useMe,
	useMessages,
	usePageSlot,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import { type CSSProperties, useEffect, useId, useState } from "react";
import { useSubscriptionsData } from "./accounts.ts";
import { DailyChart, DailyTable } from "./chart.tsx";
import {
	estimatedTimeToHitLimitSeconds,
	type SubscriptionAccount,
	type UsageWindow,
	usageWindowTiming,
} from "./contract.ts";
import { FoldedSlot, PeriodSlot } from "./contract.web.ts";
import {
	accountsOf,
	FAMILY_MARKS,
	FAMILY_NAMES,
	restOf,
	windowsOf,
} from "./families.ts";
import {
	counted,
	dayName,
	dollars,
	duration,
	signedDollars,
	tokens,
	wholeDollars,
} from "./format.ts";
import { messages } from "./messages.ts";
import {
	PLANS,
	type Plan,
	plansOf,
	type Savings,
	savingsOf,
} from "./savings.ts";
import {
	type FamilyUsage,
	PLAN_FAMILIES,
	PlanChoicePreference,
	type PlanFamily,
	type UsageHistory,
	UsageHistoryReader,
	type UsagePeriod,
} from "./usage-contract.ts";

const NO_READ = [] as const;
const INFO = ["info"] as const;
const PERIODS = [7, 30] as const;
const USAGE_EVERY_MS = 60_000;
/** Fewer measured days than this make a year's figure a rough guess, and the card says so. */
const STEADY_DAYS = 14;

const useWords = () => useMessages(messages).t;

export function Dashboard({ place }: { readonly place: "pane" | "section" }) {
	const me = useMe();
	const t = useWords();
	const owner = me?.kind === "person" && me.owner;
	return (
		<div
			className="uplan"
			data-place={place}
			data-subscriptions-pane={place === "pane" ? "" : undefined}
		>
			{owner ? (
				<OwnerDashboard place={place} />
			) : (
				<ErrorLine text={t("ownersOnly")} />
			)}
		</div>
	);
}

function OwnerDashboard({ place }: { readonly place: "pane" | "section" }) {
	const t = useWords();
	const [period, setPeriod] = usePageSlot(PeriodSlot);
	const quotas = useSubscriptionsData(true);
	const usage = useUsageHistory(period);
	const { history } = usage;
	const busy = quotas.loading || usage.loading;
	return (
		<div className="uplan-inner">
			<header className="uplan-bar">
				{/* The settings section stands under its own title already. */}
				{place === "pane" ? <h2>{t("title")}</h2> : null}
				<fieldset aria-label={t("period")} className="uplan-switch">
					{PERIODS.map((days) => (
						<button
							aria-pressed={period === days}
							data-usage-period={days}
							key={days}
							onClick={() => setPeriod(days)}
							type="button"
						>
							{t("periodDays", days)}
						</button>
					))}
				</fieldset>
				<button
					aria-busy={busy}
					aria-label={t("refresh")}
					className="uplan-icon"
					data-subscriptions-refresh=""
					onClick={() => {
						quotas.refresh();
						usage.refresh();
					}}
					title={t("refresh")}
					type="button"
				>
					<RefreshIcon />
				</button>
			</header>

			{usage.error === undefined ? null : (
				<ErrorLine text={t("usageFailed", usage.error)} />
			)}
			{history === undefined ? (
				usage.error === undefined ? (
					<p className="uplan-note">{t("loading")}</p>
				) : null
			) : history.since === null ? (
				<p className="uplan-note">{t("noLedger")}</p>
			) : (
				<SavingsCard accounts={quotas.accounts} history={history} />
			)}
			<Limits
				accounts={quotas.accounts}
				error={quotas.error}
				loading={quotas.loading}
				now={quotas.now}
			/>
			{history === undefined || history.since === null ? null : (
				<Costs history={history} since={history.since} />
			)}
		</div>
	);
}

/** The ledger's history for `period`, read again every minute while the page shows. */
function useUsageHistory(period: UsagePeriod) {
	const hold = useHeld(UsageHistoryReader, {}, NO_READ);
	const client = hold.kind === "ready" ? hold.held.plain : undefined;
	const [asked, setAsked] = useState(0);
	const [state, setState] = useState<{
		readonly history?: UsageHistory;
		readonly error?: string;
	}>({});
	const [loading, setLoading] = useState(true);
	useEffect(() => {
		if (client === undefined) return;
		const stop = new AbortController();
		const read = () => {
			if (document.visibilityState === "hidden") return;
			setLoading(true);
			client
				.read(
					{ days: period },
					withAbortSignal(stop.signal, BACKGROUND_CONTEXT),
				)
				.then(
					(history) => {
						if (stop.signal.aborted) return;
						setState({ history });
						setLoading(false);
					},
					(error: unknown) => {
						if (stop.signal.aborted) return;
						// The last numbers stay, under the line that says why they are not new.
						setState((before) => ({
							...before,
							error: error instanceof Error ? error.message : String(error),
						}));
						setLoading(false);
					},
				);
		};
		read();
		const timer = setInterval(read, USAGE_EVERY_MS);
		document.addEventListener("visibilitychange", read);
		return () => {
			stop.abort();
			clearInterval(timer);
			document.removeEventListener("visibilitychange", read);
		};
	}, [client, period, asked]);
	const away =
		hold.kind === "failed"
			? hold.error
			: hold.kind === "unavailable"
				? hold.why
				: undefined;
	return {
		history: state.history,
		error: away ?? state.error,
		loading: loading && away === undefined,
		refresh: () => setAsked((count) => count + 1),
	};
}

const widthOf = (share: number): CSSProperties => ({
	inlineSize: `${Math.max(0, Math.min(1, share)) * 100}%`,
});

function SavingsCard({
	history,
	accounts,
}: {
	readonly history: UsageHistory;
	readonly accounts: readonly SubscriptionAccount[];
}) {
	const t = useWords();
	const [folded, setFolded] = usePageSlot(FoldedSlot);
	const [choice, setChoice] = usePreference(PlanChoicePreference);
	const saving = useAction();
	const details = useId();
	const plans = plansOf(choice, accounts);
	const savings = savingsOf(history, plans);
	const { measuredDays } = history;
	const won = savings.saved >= 0;
	return (
		<section
			className="uplan-hero"
			data-folded={folded ? "" : undefined}
			data-usage-savings=""
			data-won={won ? "" : undefined}
		>
			<button
				aria-controls={details}
				aria-expanded={!folded}
				aria-label={t(folded ? "unfold" : "fold")}
				className="uplan-icon uplan-fold"
				onClick={() => setFolded(!folded)}
				title={t(folded ? "unfold" : "fold")}
				type="button"
			>
				<Chevron />
			</button>
			<div className="uplan-headline">
				<div>
					<h3>{t(won ? "saved" : "notSaved", measuredDays)}</h3>
					<strong data-usage-saved="">{dollars(savings.saved)}</strong>
					{folded ? null : (
						<p>
							{!won
								? t("notYearly")
								: measuredDays < STEADY_DAYS
									? t(
											"perYearRough",
											wholeDollars(savings.perYear),
											measuredDays,
										)
									: t("perYear", wholeDollars(savings.perYear))}
						</p>
					)}
				</div>
				<dl className="uplan-stats">
					<div data-stat="value">
						<dt>{t("value")}</dt>
						<dd>
							{savings.valuePerDollar === undefined
								? "–"
								: `${savings.valuePerDollar.toFixed(1)}×`}
						</dd>
					</div>
					{folded ? null : (
						<>
							<div>
								<dt>{t("paid")}</dt>
								<dd>
									{savings.paidOff === undefined
										? t("paidPart", Math.floor(savings.paidShare * 100))
										: t(
												"paidOn",
												dayName(savings.paidOff.day),
												savings.paidOff.nth,
											)}
								</dd>
							</div>
							<div>
								<dt>{t("savedDaily")}</dt>
								<dd>{dollars(savings.perDay)}</dd>
							</div>
						</>
					)}
				</dl>
			</div>
			<div hidden={folded} id={details}>
				<Comparison savings={savings} />
				<div className="uplan-plans">
					{PLAN_FAMILIES.map((family) => (
						<PlanCard
							family={family}
							key={family}
							onPick={(id) =>
								void saving.run((ctx) =>
									setChoice({ ...choice, [family]: id }, ctx),
								)
							}
							plan={plans[family]}
							savings={savings}
						/>
					))}
				</div>
				<ErrorLine text={saving.error} />
			</div>
		</section>
	);
}

/** Two bars on one scale: the API price by provider, and the plans with what they saved beside them. */
function Comparison({ savings }: { readonly savings: Savings }) {
	const t = useWords();
	const { api, plan, saved } = savings;
	const scale = Math.max(api, plan, 0.01);
	return (
		<div className="uplan-compare">
			<div className="uplan-row">
				<span>{t("apiPrice")}</span>
				<div className="uplan-track">
					{PLAN_FAMILIES.map((family) =>
						savings.families[family].api > 0 ? (
							<i
								className="uplan-fill"
								data-family={family}
								key={family}
								style={widthOf(savings.families[family].api / scale)}
								title={`${FAMILY_NAMES[family]} ${dollars(savings.families[family].api)}`}
							/>
						) : null,
					)}
				</div>
				<b>{dollars(api)}</b>
			</div>
			<div className="uplan-row">
				<span>{t("yourPlans")}</span>
				<div className="uplan-track">
					{plan > 0 ? (
						<i className="uplan-plan-fill" style={widthOf(plan / scale)} />
					) : null}
					{saved > 0 ? (
						<em style={widthOf(saved / scale)}>
							{saved / scale > 0.4 ? (
								<span>{t("savedAmount", dollars(saved))}</span>
							) : null}
						</em>
					) : null}
				</div>
				<b>{dollars(plan)}</b>
			</div>
		</div>
	);
}

function PlanCard({
	family,
	plan,
	savings,
	onPick,
}: {
	readonly family: PlanFamily;
	readonly plan: Plan;
	readonly savings: Savings;
	readonly onPick: (id: string) => void;
}) {
	const t = useWords();
	const { api, plan: price, saved } = savings.families[family];
	const name = FAMILY_NAMES[family];
	return (
		<article
			className="uplan-plan"
			data-family={family}
			data-usage-plan={family}
		>
			<header>
				<Mark family={family} />
				<h4>{name}</h4>
				<b data-won={saved > 0 ? "" : undefined}>{signedDollars(saved)}</b>
			</header>
			<label className="uplan-select">
				<select
					aria-label={t("planOf", name)}
					onChange={(event) => onPick(event.target.value)}
					value={plan.id}
				>
					{PLANS[family].map((each) => (
						<option key={each.id} value={each.id}>
							{each.monthly === 0
								? t("noPlan")
								: t(
										"planOption",
										each.name,
										Number.isInteger(each.monthly)
											? `$${each.monthly}`
											: dollars(each.monthly),
									)}
						</option>
					))}
				</select>
				<UpDown />
			</label>
			<p>
				<span>
					{t("api")} {dollars(api)}
				</span>
				<span>
					{t("plan")} {dollars(price)}
				</span>
			</p>
		</article>
	);
}

function Limits({
	accounts,
	loading,
	error,
	now,
}: {
	readonly accounts: readonly SubscriptionAccount[];
	readonly loading: boolean;
	readonly error: string | undefined;
	readonly now: number;
}) {
	const t = useWords();
	const rest = restOf(accounts);
	return (
		<section className="uplan-limits" data-usage-limits="">
			<h3>{t("limits")}</h3>
			{error === undefined ? null : <ErrorLine text={error} />}
			{accounts.length === 0 && loading ? (
				<p className="uplan-note">{t("checking")}</p>
			) : (
				<div className="uplan-quotas">
					{(["claude", "gemini", "chatgpt", "grok"] as const).map((family) => {
						const { main, failing } = accountsOf(family, accounts);
						return (
							<QuotaCard
								account={main}
								failing={failing}
								family={family}
								key={family}
								now={now}
							/>
						);
					})}
				</div>
			)}
			{rest.map((account) => (
				<div
					className="uplan-rest"
					data-subscription-account={account.providerId}
					key={account.providerId}
				>
					<b>{account.accountName}</b>
					{account.usage === null ? null : <Balance account={account} />}
					{windowsOf(account.usage?.windows ?? []).shown.map((w) => (
						<Meter
							key={`${w.limitName}:${w.durationSeconds}`}
							now={now}
							window={w}
						/>
					))}
					{account.error === null ? null : <Failure account={account} />}
				</div>
			))}
		</section>
	);
}

function QuotaCard({
	family,
	account,
	failing,
	now,
}: {
	readonly family: PlanFamily;
	readonly account: SubscriptionAccount | undefined;
	readonly failing: readonly SubscriptionAccount[];
	readonly now: number;
}) {
	const t = useWords();
	const windows = windowsOf(account?.usage?.windows ?? []);
	return (
		<article
			className="uplan-quota"
			data-family={family}
			data-subscription-account={account?.providerId}
		>
			<header>
				<Mark family={family} />
				<h4>
					{FAMILY_NAMES[family]}
					{account === undefined ? null : (
						<small>
							{family === "grok"
								? (account.usage?.plan ?? account.accountName)
								: account.accountName}
						</small>
					)}
				</h4>
				{account?.stale ? <em>{t("stale")}</em> : null}
			</header>
			{account === undefined ? (
				<p className="uplan-note">{t("notConnected")}</p>
			) : null}
			{windows.shown.map((w) => (
				<Meter
					key={`${w.limitName}:${w.durationSeconds}`}
					now={now}
					window={w}
				/>
			))}
			{account?.usage && windows.shown.length === 0 ? (
				<>
					<Balance account={account} />
					<p className="uplan-note">{t("noLimits")}</p>
				</>
			) : null}
			{failing.map((each) => (
				<Failure account={each} key={each.providerId} />
			))}
			{windows.unused.length === 0 ? null : (
				<details>
					<summary>
						{t("unused", windows.unused.length)}
						<Chevron />
					</summary>
					{windows.unused.map((w) => (
						<Meter
							key={`${w.limitName}:${w.durationSeconds}`}
							now={now}
							window={w}
						/>
					))}
				</details>
			)}
		</article>
	);
}

function Balance({ account }: { readonly account: SubscriptionAccount }) {
	const t = useWords();
	const balance = account.usage?.balance;
	if (balance === undefined) return null;
	return (
		<p className="uplan-balance">
			<b>{dollars(balance.available)}</b> {t("available")}
			{balance.monthSpend ? (
				<span>{t("monthSpend", dollars(balance.monthSpend))}</span>
			) : null}
		</p>
	);
}

/** An account that couldn't be read. Its settings hold the sign-in, so the way there is right here. */
function Failure({ account }: { readonly account: SubscriptionAccount }) {
	const t = useWords();
	const links = useLinks();
	const hold = useWorkspace(PI_WORKSPACE, INFO);
	const root =
		hold.kind === "ready" ? hold.held.data.info.workspace : undefined;
	const signIn = /reconnect|credential|sign/iu.test(account.error ?? "");
	return (
		<div
			className="uplan-alert"
			data-usage-alert={signIn ? "sign-in" : "failed"}
		>
			<b>{t(signIn ? "signInStopped" : "checkFailed", account.accountName)}</b>
			{signIn ? null : <span>{account.error}</span>}
			{signIn && root !== undefined ? (
				<a
					href={links.href(
						{ kind: "thing", workspace: root, thing: account.providerId },
						{ kind: "settings" },
					)}
				>
					{t("reconnect")}
				</a>
			) : null}
		</div>
	);
}

/** One limit: what is left of it, a tick where an even use would stand now, and whether it lasts. */
function Meter({
	window: w,
	now,
}: {
	readonly window: UsageWindow;
	readonly now: number;
}) {
	const t = useWords();
	const left = w.limitReached
		? 0
		: Math.max(0, Math.min(100, 100 - w.usedPercent));
	const timing = usageWindowTiming(w, new Date(now));
	const reset =
		w.resetsAt === null ? undefined : (Date.parse(w.resetsAt) - now) / 1000;
	const ends = estimatedTimeToHitLimitSeconds({ reported: w, timing });
	const running = timing.state === "active";
	const short = left > 0 && running && Number.isFinite(ends);
	const seconds = w.durationSeconds;
	const length =
		seconds === null
			? w.limitName
			: seconds % 86_400 === 0
				? t("daily", seconds / 86_400)
				: t("hours", Math.round(seconds / 3600));
	const name =
		w.meteredFeature === null || seconds === null
			? length
			: `${w.limitName} · ${length}`;
	const percent = left > 0 && left < 1 ? "<1%" : `${Math.round(left)}%`;
	return (
		<div
			className="uplan-meter"
			data-level={left <= 10 ? "critical" : left <= 25 ? "warn" : "normal"}
		>
			<div>
				<span>{name}</span>
				<b>
					{percent} <small>{t("left")}</small>
				</b>
			</div>
			<div aria-hidden="true" className="uplan-meter-bar">
				<i style={widthOf(left / 100)} />
				{timing.elapsedPercent === null ? null : (
					<em
						style={{
							insetInlineStart: `${Math.max(0, Math.min(100, 100 - timing.elapsedPercent))}%`,
						}}
					/>
				)}
			</div>
			<p>
				<span>
					{reset === undefined
						? t("noReset")
						: reset <= 0
							? t("resetDue")
							: t("resetsIn", duration(reset))}
				</span>
				{left === 0 ? (
					<span data-pace="short">{t("reached")}</span>
				) : running ? (
					<span data-pace={short ? "short" : "lasts"}>
						{short ? t("runsOut", duration(ends)) : t("lasts")}
					</span>
				) : null}
			</p>
		</div>
	);
}

function Costs({
	history,
	since,
}: {
	readonly history: UsageHistory;
	readonly since: string;
}) {
	const t = useWords();
	const [table, setTable] = useState(false);
	const { families } = history;
	const sum = (pick: (family: FamilyUsage) => number) =>
		families.reduce((all, family) => all + pick(family), 0);
	const total = sum((family) => family.cost);
	const unpriced = sum((family) => family.unpricedTokens);
	return (
		<section className="uplan-costs" data-usage-costs="">
			<div className="uplan-total">
				<strong>{dollars(total)}</strong>
				<p>
					{t(
						"totalMeta",
						counted(history.sessions),
						counted(sum((family) => family.calls)),
					)}
				</p>
				{unpriced > 0 ? <p>{t("unpriced", tokens(unpriced))}</p> : null}
			</div>
			<div className="uplan-daily">
				<header>
					<h3>{t("dailyCost")}</h3>
					<button
						aria-pressed={table}
						onClick={() => setTable(!table)}
						type="button"
					>
						{t(table ? "viewChart" : "viewData")}
					</button>
				</header>
				{table ? (
					<DailyTable history={history} />
				) : (
					<DailyChart history={history} />
				)}
			</div>
			<ul className="uplan-families">
				{[...families]
					.sort((a, b) => b.cost - a.cost)
					.map((usage) => (
						<FamilyRow key={usage.family} total={total} usage={usage} />
					))}
			</ul>
			<p className="uplan-how">{t("how", dayName(since))}</p>
		</section>
	);
}

function FamilyRow({
	usage,
	total,
}: {
	readonly usage: FamilyUsage;
	readonly total: number;
}) {
	const t = useWords();
	const { family, cost } = usage;
	const lines = [
		[
			total > 0 && cost > 0
				? t("shareOfCost", ((cost / total) * 100).toFixed(1))
				: undefined,
			t("tokenCount", tokens(usage.tokens)),
		],
		[
			usage.sessions > 0 ? t("sessionCount", usage.sessions) : undefined,
			usage.cacheHitPercent === null
				? undefined
				: t("cacheHit", usage.cacheHitPercent.toFixed(1)),
		],
	].map((facts) => facts.filter((fact) => fact !== undefined).join(" · "));
	return (
		<li data-usage-family={family}>
			<i className="uplan-dot" data-family={family} />
			{family === "other" ? null : <Mark family={family} />}
			<b>{family === "other" ? t("familyOther") : FAMILY_NAMES[family]}</b>
			<b>
				{cost === 0 && usage.unpricedTokens > 0
					? t("priceUnknown")
					: dollars(cost)}
			</b>
			{lines.map((line) => (line === "" ? null : <p key={line}>{line}</p>))}
		</li>
	);
}

function Mark({ family }: { readonly family: PlanFamily }) {
	return (
		<span aria-hidden="true" className="uplan-mark" data-family={family}>
			<ProviderMark
				kind={FAMILY_MARKS[family]}
				name={FAMILY_NAMES[family]}
				size="18px"
			/>
		</span>
	);
}

function Chevron() {
	return (
		<svg
			aria-hidden="true"
			className="uplan-chevron"
			fill="none"
			height="16"
			viewBox="0 0 16 16"
			width="16"
		>
			<path
				d="M4 10l4-4 4 4"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.6"
			/>
		</svg>
	);
}

function UpDown() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			height="16"
			viewBox="0 0 16 16"
			width="16"
		>
			<path
				d="M5 6l3-3 3 3M5 10l3 3 3-3"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.5"
			/>
		</svg>
	);
}
