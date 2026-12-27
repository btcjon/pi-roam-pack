import { defineFacet, PI_WORKSPACE, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ArrowUpwardIcon,
	CheckIcon,
	ErrorLine,
	ExpandMoreIcon,
	LinkIcon,
	OpenInNewIcon,
	RestartAltIcon,
	SmartToyIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	useLinks,
	useMessages,
	useSelection,
	useThing,
	useThings,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	composerPart,
	type EntryRendererProps,
	entryRenderer,
} from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type ButtonHTMLAttributes,
	type FormEvent,
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import styles from "./connectors.module.css";
import {
	BindableSessions,
	type ConnectorsId,
	ConnectorsKind,
	ConnectorsView,
	type DispatchResultValue,
	type ExternalBotValue,
	ExternalReply,
	type ExternalReplyData,
	SESSIONS_FROM,
} from "./contract.ts";
import { circuitState, MESSAGE_MAX, relayBotForSession, splitMirroredExchange, WEBHOOK_URL } from "./helpers.ts";
import { messages } from "./messages.ts";
import { connectorsPlugin } from "./plugin.ts";
import {
	checksInOnSchedule,
	mcpUrl,
	SERVICE_UNIT,
	type SetupSteps,
	setupSteps,
	standingRulePrompt,
	stepsDone,
	TOKEN_ENV_LINE,
} from "./setup.ts";

const READ = ["bots", "setup"] as const;
const DOTS = ["paired", "outboundWake", "liveReturnMirror"] as const;
const MORE = "more";
/** How many of the last used sessions the setup guide offers as buttons. */
const QUICK_SESSIONS = 3;

type Held = ThingViewProps<typeof ConnectorsKind, typeof READ>["held"];

type Setup = Held["data"]["setup"];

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

function ago(iso: string): string {
	const seconds = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
	const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "narrow" });
	if (seconds < 60) return relative.format(0, "second");
	if (seconds < 3600) return relative.format(-Math.floor(seconds / 60), "minute");
	if (seconds < 86400) return relative.format(-Math.floor(seconds / 3600), "hour");
	return relative.format(-Math.floor(seconds / 86400), "day");
}

/** The time now, read again when `until` has passed: a circuit's pause ends without a change on the server. */
function useNowUntil(until: string | undefined): number {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const left = until === undefined ? 0 : Date.parse(until) - Date.now();
		setNow(Date.now());
		if (left <= 0) return;
		const timer = setTimeout(() => setNow(Date.now()), left + 50);
		return () => clearTimeout(timer);
	}, [until]);
	return now;
}

function CopyButton({ text, label, name }: { readonly text: string; readonly label?: string; readonly name?: string }) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), 1400);
		return () => clearTimeout(timer);
	}, [copied]);
	const copy = () =>
		void action
			.run(() => navigator.clipboard.writeText(text))
			.then((result) => {
				if (result.kind === "done") setCopied(true);
			});
	return (
		<>
			<Btn
				aria-label={copied ? undefined : name}
				icon={copied ? <CheckIcon aria-hidden="true" /> : <LinkIcon aria-hidden="true" />}
				onClick={copy}
				tone="soft"
			>
				<span aria-live="polite">{copied ? t("copied") : (label ?? t("copy"))}</span>
			</Btn>
			<ErrorLine text={action.error} />
		</>
	);
}

function Webhook() {
	const { t } = useMessages(messages);
	return (
		<div className={styles.webhook}>
			<span className={styles.label}>{t("webhook")}</span>
			<code className={styles.url} title={WEBHOOK_URL}>
				{WEBHOOK_URL}
			</code>
			<CopyButton text={WEBHOOK_URL} />
		</div>
	);
}

type Sessions = {
	readonly rows: readonly { readonly id: string; readonly name: string }[];
	readonly more: (() => void) | undefined;
};

function useSessions(): Sessions {
	const list = useSelection(BindableSessions, { workspace: SESSIONS_FROM });
	const action = useAction();
	if (list.kind !== "ready") return { rows: [], more: undefined };
	return {
		rows: list.rows.map((row) => ({ id: row.row, name: row.name })),
		more: list.moreAfter ? () => void action.run((ctx) => list.more(ctx)) : undefined,
	};
}

function SessionPicker({
	bot,
	sessions,
	disabled,
	onPick,
}: {
	readonly bot: ExternalBotValue;
	readonly sessions: Sessions;
	readonly disabled: boolean;
	readonly onPick: (session: string | undefined) => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { sessionId } = bot;
	const listed = sessions.rows.some(({ id }) => id === sessionId);
	return (
		<div className={styles.session}>
			<label className={styles.sessionLabel}>
				<span className={styles.label}>{t("session")}</span>
				<select
					className={styles.field}
					disabled={disabled}
					onChange={({ target }) => {
						if (target.value === MORE) sessions.more?.();
						else onPick(target.value === "" ? undefined : target.value);
					}}
					value={sessionId ?? ""}
				>
					<option value="">{t("sessionNone")}</option>
					{sessionId !== undefined && !listed ? (
						<option value={sessionId}>{t("sessionOther", sessionId)}</option>
					) : null}
					{sessions.rows.map(({ id, name }) => (
						<option key={id} value={id}>
							{name}
						</option>
					))}
					{sessions.more === undefined ? null : <option value={MORE}>{t("moreSessions")}</option>}
				</select>
			</label>
			{sessionId === undefined ? null : (
				<Btn
					aria-label={t("openSession")}
					icon={<OpenInNewIcon aria-hidden="true" />}
					onClick={() => links.open({ kind: "workspace", workspace: sessionId as WorkspaceId })}
					title={t("openSession")}
				/>
			)}
		</div>
	);
}

function HealthDots({ bot, chain = false }: { readonly bot: ExternalBotValue; readonly chain?: boolean }) {
	const { t } = useMessages(messages);
	return (
		<ul className={styles.health} data-chain={chain ? "" : undefined}>
			{DOTS.map((dot) => (
				<li className={styles.healthItem} data-on={bot[dot] ? "" : undefined} key={dot}>
					<span aria-hidden="true" className={styles.dot} />
					{t(dot)}
					<span className={styles.srOnly}>{t(bot[dot] ? "dotOn" : "dotOff")}</span>
				</li>
			))}
		</ul>
	);
}

function Step({
	number,
	title,
	done,
	current,
	children,
}: {
	readonly number: number;
	readonly title: string;
	readonly done: boolean;
	readonly current: boolean;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	return (
		<li aria-current={current ? "step" : undefined} className={styles.step} data-done={done ? "" : undefined}>
			<span aria-hidden="true" className={styles.stepMark}>
				{done ? <CheckIcon /> : number}
			</span>
			<div className={styles.stepBody}>
				<h4 className={styles.stepTitle}>
					{title}
					<span className={styles.srOnly}>, {t(done ? "stepDone" : "stepOpen")}</span>
				</h4>
				{children}
			</div>
		</li>
	);
}

/** An address or a line to copy, whole in its tooltip when it is cut. */
function CopyRow({ label, text, name }: { readonly label?: string; readonly text: string; readonly name: string }) {
	return (
		<div className={styles.copyRow}>
			{label === undefined ? null : <span className={styles.label}>{label}</span>}
			<code className={styles.url} title={text}>
				{text}
			</code>
			<CopyButton name={name} text={text} />
		</div>
	);
}

function SetupGuide({
	id,
	bot,
	setup,
	steps,
	sessions,
	circuitOpen,
	settingPending,
	pinging,
	onPick,
	onPing,
}: {
	readonly id: string;
	readonly bot: ExternalBotValue;
	readonly setup: Setup;
	readonly steps: SetupSteps;
	readonly sessions: Sessions;
	readonly circuitOpen: boolean;
	readonly settingPending: boolean;
	readonly pinging: boolean;
	/** Left out for a person who may only look. */
	readonly onPick: ((session: string | undefined) => void) | undefined;
	readonly onPing: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const { id: botId, name, sessionId } = bot;
	const address = mcpUrl(bot);
	const rule = standingRulePrompt(botId, name);
	const current = (["session", "token", "pair", "verify"] as const).find((step) => !steps[step]);
	const blocked = !setup.tokenConfigured
		? t("pingNoToken")
		: !bot.enabled
			? t("pingOff")
			: circuitOpen
				? t("pingPaused")
				: undefined;
	return (
		<ol aria-label={t("setupOf", name)} className={styles.steps} id={id}>
			<Step current={current === "session"} done={steps.session} number={1} title={t("stepSession")}>
				{sessionId === undefined ? (
					<>
						<p className={styles.hint}>{t("stepSessionHint")}</p>
						{onPick === undefined || sessions.rows.length === 0 ? null : (
							<div className={styles.quick}>
								{sessions.rows.slice(0, QUICK_SESSIONS).map((row) => (
									<Btn
										disabled={settingPending}
										key={row.id}
										onClick={() => onPick(row.id)}
										title={row.name}
										tone="soft"
									>
										<span className={styles.clip}>{row.name}</span>
									</Btn>
								))}
							</div>
						)}
					</>
				) : null}
				<SessionPicker
					bot={bot}
					disabled={onPick === undefined || settingPending}
					onPick={(session) => onPick?.(session)}
					sessions={sessions}
				/>
			</Step>

			<Step current={current === "token"} done={steps.token} number={2} title={t("stepToken")}>
				<p className={styles.state} data-ok={setup.tokenConfigured ? "" : undefined}>
					{t(setup.tokenConfigured ? "tokenOn" : "tokenOff")}
				</p>
				{setup.tokenConfigured ? null : (
					<>
						<CopyRow name={t("copyLine")} text={TOKEN_ENV_LINE} />
						<p className={styles.hint}>{t("tokenHint", SERVICE_UNIT)}</p>
					</>
				)}
			</Step>

			<Step current={current === "pair"} done={steps.pair} number={3} title={t("stepPair")}>
				<p className={styles.hint}>{t("pairHow", botId)}</p>
				{address === undefined ? null : (
					<CopyRow label={t("mcpAddress")} name={t("copyMcp")} text={address} />
				)}
				<div className={styles.copyRow}>
					<span className={styles.label}>{t("rule")}</span>
					<CopyButton label={t("copyRule")} text={rule} />
				</div>
				<p className={styles.hint}>{t("ruleHint", name)}</p>
				<details className={styles.rule}>
					<summary>{t("showRule")}</summary>
					<pre>{rule}</pre>
				</details>
				<CopyRow label={t("webhook")} name={t("copyWebhook")} text={WEBHOOK_URL} />
				<p className={styles.state} data-ok={setup.webhookConfigured ? "" : undefined}>
					{t(setup.webhookConfigured ? "webhookOn" : "webhookOff")}
				</p>
			</Step>

			<Step current={current === "verify"} done={steps.verify} number={4} title={t("stepVerify")}>
				<HealthDots bot={bot} chain />
				{steps.verify ? (
					<p className={styles.state} data-ok="">
						{t("verified")}
					</p>
				) : (
					<p className={styles.hint}>{t(checksInOnSchedule(botId) ? "verifySchedule" : "verifyHint", name)}</p>
				)}
				{onPing === undefined ? null : (
					<div className={styles.quick}>
						<Btn
							disabled={blocked !== undefined}
							icon={<ArrowUpwardIcon aria-hidden="true" />}
							onClick={onPing}
							pending={pinging}
							tone="accent"
						>
							{t("sendPing")}
						</Btn>
						{blocked === undefined ? null : <span className={styles.hint}>{blocked}</span>}
					</div>
				)}
			</Step>
		</ol>
	);
}

function BotCard({
	held,
	bot,
	sessions,
	setup,
}: {
	readonly held: Held;
	readonly bot: ExternalBotValue;
	readonly sessions: Sessions;
	readonly setup: Setup;
}) {
	const { t } = useMessages(messages);
	const setting = useAction(held);
	const sending = useAction(held);
	const [text, setText] = useState("");
	const [result, setResult] = useState<DispatchResultValue>();
	const circuit = circuitState(bot, useNowUntil(bot.circuitOpenUntil));
	const { write } = held.can;
	const { id: botId, name, lastError } = bot;
	const canSend = setup.tokenConfigured;
	const [guideOpen, setGuideOpen] = useState(false);
	const guideId = useId();
	const steps = setupSteps(bot, setup);
	const done = stepsDone(steps);
	const total = Object.keys(steps).length;

	const pick = (session: string | undefined) =>
		void setting.run((ctx) =>
			write!.bindSession({ botId, ...(session === undefined ? {} : { sessionId: session as never }) }, ctx),
		);

	const dispatch = (message: string, onSent?: () => void) => {
		if (write === undefined) return;
		setResult(undefined);
		void sending.run(async (ctx) => {
			const answer = await write.dispatch({ botId, message }, ctx);
			setResult(answer);
			if (answer.status === "sent") onSent?.();
		});
	};
	const send = (event: FormEvent) => {
		event.preventDefault();
		// The words are kept when they did not arrive, to send again.
		dispatch(text.trim() || t("testText"), () => setText(""));
	};

	return (
		<li className={styles.card} data-off={bot.enabled ? undefined : ""}>
			<div className={styles.cardHead}>
				<h3 className={styles.name}>{name}</h3>
				<span className={styles.pill}>{bot.transport}</span>
				<label className={styles.toggle}>
					<input
						checked={bot.enabled}
						disabled={write === undefined || setting.pending}
						onChange={({ target: { checked } }) =>
							void setting.run((ctx) => write!.toggleBot({ botId, enabled: checked }, ctx))
						}
						type="checkbox"
					/>
					{t("enabled")}
				</label>
			</div>

			<button
				aria-controls={guideOpen ? guideId : undefined}
				aria-expanded={guideOpen}
				aria-label={`${t("setupOf", name)}, ${t("setupProgress", done, total)}`}
				className={styles.guideToggle}
				onClick={() => setGuideOpen((now) => !now)}
				type="button"
			>
				{t("setupGuide")}
				{done === total ? null : <span className={styles.progress}>{t("setupProgress", done, total)}</span>}
				<ExpandMoreIcon aria-hidden="true" />
			</button>

			{guideOpen ? null : <HealthDots bot={bot} />}

			{circuit === "closed" ? null : (
				<div className={styles.notice} data-tone={circuit === "open" ? "negative" : "warning"}>
					<WarningIcon aria-hidden="true" />
					<span className={styles.noticeText}>
						{circuit === "open"
							? t("circuitOpen", new Date(bot.circuitOpenUntil!).toLocaleTimeString([], { timeStyle: "short" }))
							: t("circuitHalfOpen")}
					</span>
					{write === undefined ? null : (
						<Btn
							icon={<RestartAltIcon aria-hidden="true" />}
							onClick={() => void setting.run((ctx) => write.resetCircuit({ botId }, ctx))}
							pending={setting.pending}
							tone="soft"
						>
							{t("resetCircuit")}
						</Btn>
					)}
				</div>
			)}

			{guideOpen ? (
				<SetupGuide
					bot={bot}
					circuitOpen={circuit === "open"}
					id={guideId}
					onPick={write === undefined ? undefined : pick}
					onPing={write === undefined ? undefined : () => dispatch(t("testText"))}
					pinging={sending.pending}
					sessions={sessions}
					settingPending={setting.pending}
					setup={setup}
					steps={steps}
				/>
			) : (
				<>
					<SessionPicker
						bot={bot}
						disabled={write === undefined || setting.pending}
						onPick={pick}
						sessions={sessions}
					/>
					<label className={styles.toggle} title={t("wakeHint")}>
						<input
							checked={bot.wakeAgent}
							disabled={write === undefined || setting.pending}
							onChange={({ target: { checked } }) =>
								void setting.run((ctx) => write!.toggleBot({ botId, enabled: bot.enabled, wakeAgent: checked }, ctx))
							}
							type="checkbox"
						/>
						{t("wakeAgent")}
					</label>

					{write === undefined ? null : (
						<form className={styles.send} onSubmit={send}>
							<input
								aria-label={t("messageTo", name)}
								autoComplete="off"
								className={styles.field}
								disabled={!bot.enabled || !canSend}
								maxLength={MESSAGE_MAX}
								onChange={({ target }) => setText(target.value)}
								placeholder={t("messageTo", name)}
								value={text}
							/>
							<Btn
								disabled={!bot.enabled || !canSend || circuit === "open"}
								icon={<ArrowUpwardIcon aria-hidden="true" />}
								pending={sending.pending}
								tone="accent"
								type="submit"
							>
								{t(text.trim() === "" ? "sendTest" : "send")}
							</Btn>
						</form>
					)}
				</>
			)}

			<ErrorLine text={setting.error ?? sending.error} />
			<p aria-live="polite" className={styles.meta}>
				{result !== undefined ? <span data-status={result.status}>{result.detail}</span> : null}
				{result === undefined && lastError !== undefined ? (
					<span data-status="failed">{t("lastError", lastError)}</span>
				) : null}
				{bot.lastOutboundAt === undefined ? null : <span>{t("lastOut", ago(bot.lastOutboundAt))}</span>}
				{bot.lastInboundAt === undefined ? null : <span>{t("lastIn", ago(bot.lastInboundAt))}</span>}
				{bot.lastOutboundAt === undefined && bot.lastInboundAt === undefined ? <span>{t("never")}</span> : null}
			</p>
		</li>
	);
}

export function ConnectorsScreen({ held }: ThingViewProps<typeof ConnectorsKind, typeof READ>) {
	const { t } = useMessages(messages);
	const sessions = useSessions();
	const { bots, setup } = held.data;
	return (
		<div className={styles.root}>
			<header className={styles.header}>
				<h2 className={styles.title}>{t("viewTitle")}</h2>
				<Webhook />
			</header>
			{setup.tokenConfigured ? null : (
				<p className={styles.notice} data-tone="warning">
					<WarningIcon aria-hidden="true" />
					<span className={styles.noticeText}>{t("noToken")}</span>
				</p>
			)}
			{setup.webhookConfigured ? null : (
				<p className={styles.notice} data-tone="warning">
					<WarningIcon aria-hidden="true" />
					<span className={styles.noticeText}>{t("noSecret")}</span>
				</p>
			)}
			<ul className={styles.grid}>
				{bots.map((bot) => (
					<BotCard bot={bot} held={held} key={bot.id} sessions={sessions} setup={setup} />
				))}
			</ul>
		</div>
	);
}

/** A reply or outbound send in a transcript, as plain text: outside bot traffic is never drawn as markup. */
function ReplyBody({ entry }: EntryRendererProps<ExternalReplyData>) {
	const { t } = useMessages(messages);
	const { name, title, text, placed, direction } = entry.data;
	const outbound = direction === "outbound";
	if (outbound) {
		return (
			<div className={styles.exchange}>
				<div className={styles.bubble} data-direction="outbound">
					<span className={styles.replyBadge} data-direction="outbound">
						{t("sentTo", name)}
					</span>
					{title === null ? null : <strong className={styles.replyTitle}>{title}</strong>}
					<p className={styles.replyText}>{text}</p>
				</div>
			</div>
		);
	}
	const { userPrompt, botReply } = splitMirroredExchange(text);
	const sourceLabel = name.replace(/\s+Bot$/i, "");
	return (
		<div className={styles.exchange}>
			{userPrompt === undefined ? null : (
				<div className={styles.bubble} data-direction="outbound" data-mirrored="true">
					<span className={styles.replyBadge} data-direction="outbound">
						{t("mirroredFrom", sourceLabel)}
					</span>
					<p className={styles.replyText}>{userPrompt}</p>
				</div>
			)}
			<div className={styles.reply} data-direction="inbound">
				{placed ? (
					<span className={styles.replyBadge} data-direction="inbound">
						{name}
					</span>
				) : null}
				{title === null ? null : <strong className={styles.replyTitle}>{title}</strong>}
				<p className={styles.replyText}>{botReply}</p>
			</div>
		</div>
	);
}

/** Direct-relay composer in a bound External Bot session (`wakeAgent === false`): sends straight to the bridge with 0 local LLM tokens. */
function RelayComposerPart({ where: { session } }: ComposerButtonProps) {
	if (session === undefined) return null;
	return <RelayComposer session={session} />;
}

function RelayComposer({ session }: { readonly session: string }) {
	const list = useThings(PI_WORKSPACE, { kind: ConnectorsKind });
	const hubId = list.kind === "ready" ? (list.rows[0]?.thing as ConnectorsId | undefined) : undefined;
	const hold = useThing(ConnectorsKind, PI_WORKSPACE, hubId, READ);
	if (hold.kind !== "ready") return null;
	const bot = relayBotForSession(hold.held.data.bots, session);
	if (bot === undefined) return null;
	return <RelayComposerBox bot={bot} held={hold.held} />;
}

function RelayComposerBox({ bot, held }: { readonly bot: ExternalBotValue; readonly held: Held }) {
	const { t } = useMessages(messages);
	const sending = useAction(held);
	const resetting = useAction(held);
	const [text, setText] = useState("");
	const [result, setResult] = useState<DispatchResultValue>();
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const circuit = circuitState(bot, useNowUntil(bot.circuitOpenUntil));
	const { setup } = held.data;
	const { write } = held.can;
	const canSend = write !== undefined && bot.enabled && setup.tokenConfigured && circuit !== "open";

	useEffect(() => {
		if (document.activeElement?.matches('input, textarea, [aria-busy="true"]')) return;
		textareaRef.current?.focus();
	}, [bot.id]);

	const send = () => {
		const message = text.trim();
		if (message === "" || !canSend || sending.pending) return;
		setResult(undefined);
		void sending.run(async (ctx) => {
			const answer = await write.dispatch({ botId: bot.id, message }, ctx);
			setResult(answer);
			if (answer.status === "sent") {
				setText("");
				if (textareaRef.current !== null) {
					textareaRef.current.style.height = "auto";
					textareaRef.current.focus();
				}
			}
		});
	};

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
		event.preventDefault();
		send();
	};

	return (
		<div className={styles.relayDock} data-bot={bot.id} data-external-relay-composer="">
			<div className={styles.relayHead}>
				<span className={styles.relayBadge}>
					<span aria-hidden="true" className={styles.relayDot} data-on={bot.paired ? "" : undefined} />
					{t("relayDirect", bot.name)}
				</span>
				<span className={styles.relayNote}>{t("relayZeroTokens")}</span>
			</div>
			{setup.tokenConfigured ? null : (
				<p className={styles.notice} data-tone="warning">
					<WarningIcon aria-hidden="true" />
					<span className={styles.noticeText}>{t("noToken")}</span>
				</p>
			)}
			{circuit === "closed" ? null : (
				<div className={styles.notice} data-tone={circuit === "open" ? "negative" : "warning"}>
					<WarningIcon aria-hidden="true" />
					<span className={styles.noticeText}>
						{circuit === "open"
							? t("circuitOpen", new Date(bot.circuitOpenUntil!).toLocaleTimeString([], { timeStyle: "short" }))
							: t("circuitHalfOpen")}
					</span>
					{write === undefined ? null : (
						<Btn
							icon={<RestartAltIcon aria-hidden="true" />}
							onClick={() => void resetting.run((ctx) => write.resetCircuit({ botId: bot.id }, ctx))}
							pending={resetting.pending}
							tone="soft"
						>
							{t("resetCircuit")}
						</Btn>
					)}
				</div>
			)}
			{write === undefined ? (
				<p className={styles.hint}>{t("relayNoWrite")}</p>
			) : (
				<form
					className={styles.relayForm}
					onSubmit={(event) => {
						event.preventDefault();
						send();
					}}
				>
					<textarea
						aria-label={t("messageTo", bot.name)}
						className={styles.relayInput}
						disabled={!canSend}
						maxLength={MESSAGE_MAX}
						onChange={({ target }) => {
							setText(target.value);
							target.style.height = "auto";
							target.style.height = `${Math.min(target.scrollHeight, 180)}px`;
						}}
						onKeyDown={onKeyDown}
						placeholder={t("relayPlaceholder", bot.name)}
						ref={textareaRef}
						rows={1}
						value={text}
					/>
					<Btn
						aria-label={t("send")}
						disabled={!canSend || text.trim() === ""}
						icon={<ArrowUpwardIcon aria-hidden="true" />}
						pending={sending.pending}
						tone="accent"
						type="submit"
					>
						{t("send")}
					</Btn>
				</form>
			)}
			<div className={styles.relayFoot}>
				<span className={styles.relayHint}>{t("relaySendHint")}</span>
				{result !== undefined && result.status !== "sent" ? (
					<span className={styles.relayStatus} data-status={result.status}>
						{result.detail}
					</span>
				) : null}
				<ErrorLine text={sending.error ?? resetting.error} />
			</div>
		</div>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, ConnectorsKind, {
		title: messages.message("kindTitle"),
		icon: SmartToyIcon,
		views: [
			{
				id: ConnectorsView,
				title: messages.message("viewTitle"),
				area: "main",
				component: ConnectorsScreen,
				read: READ,
			},
		],
	});
	entryRenderer(self, ExternalReply, ReplyBody);
	composerPart(self, { slot: "below", part: connectorsPlugin.id("relay-composer"), component: RelayComposerPart });
	self.contribute(Translations, messages.translations);
});
