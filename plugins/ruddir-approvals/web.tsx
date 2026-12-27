import { defineFacet, type Static, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	ExpandLessIcon,
	ExpandMoreIcon,
	LockIcon,
	plugin,
	type RequestFormProps,
	requestForm,
	type ThingViewProps,
	thingPage,
	useAction,
	useHeld,
	useMe,
	useMessages,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { type ButtonHTMLAttributes, type ComponentType, type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { AskBackProps } from "../ruddir-inbox/web-plugin.ts";
import styles from "./approvals.module.css";
import { discussNote, discussText, hasHiddenAmountOrRecipient, looksLikeCommand } from "./checks.ts";
import { type AuditLogEntryValue, GateKind, headline, Rule2Approval, SendApproval, SendGate } from "./contract.ts";
import { messages } from "./messages.ts";
import { useSteadyPress } from "./press.ts";
import { DEFAULT_BASH_RULES, parseBashRules } from "./rules.ts";

/** "Ask a question" from Needs Me (`ruddir-inbox`), bound by name: none while it is off. It only sends text to the agent. */
const AskBackPanel = plugin("ruddir.inbox").registry<ComponentType<AskBackProps>, ComponentType<AskBackProps> | undefined>(
	"ask-back-panel",
	{ version: 1 },
);

const CATEGORY_LABEL: Record<string, string> = {
	spend: "Spend",
	send: "Send / Post",
	publish: "Publish",
	delete: "Delete",
	access: "Access / Keys",
	taste: "Taste",
	restart: "Forced Restart",
	irreversible: "Irreversible",
};

const REC_LABEL: Record<string, string> = {
	approve: "Rec: Approve",
	decline: "Rec: Decline",
	discuss: "Rec: Discuss",
};

type Tone = "accent" | "positive" | "negative" | "warning" | "target";

const REC_TONE: Record<string, Tone | undefined> = { approve: "positive", decline: "negative", discuss: "accent" };

const DECISION_TONE: Record<string, Tone | undefined> = { approved: "positive", declined: "negative" };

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

function Tag({ tone, children }: { readonly tone?: Tone; readonly children: ReactNode }) {
	return (
		<span className={styles.tag} data-tone={tone}>
			{children}
		</span>
	);
}

type ApprovalProps = RequestFormProps<Static<typeof Rule2Approval.input>, Static<typeof Rule2Approval.answer>>;

/** Leaves room for the words a "Discuss" answer puts in front of the note. */
const NOTE_MAX = 900;

/** The Inbox row's text, and the heading of the card and the sheet. Inline elements only: the row is a button. */
function Rule2Description({ input }: Pick<ApprovalProps, "input">) {
	const { t } = useMessages(messages);
	return (
		<span className={styles.headline}>
			<span className={styles.tags}>
				<Tag>{CATEGORY_LABEL[input.category] ?? input.category}</Tag>
				{input.amountOrTarget ? <Tag tone="target">{input.amountOrTarget}</Tag> : null}
				<Tag tone={REC_TONE[input.recommendation]}>{REC_LABEL[input.recommendation] ?? input.recommendation}</Tag>
				{!input.reversible ? <Tag tone="negative">{t("reversibleNo")}</Tag> : null}
			</span>
			<span>{input.summary}</span>
		</span>
	);
}

function Details({ text, startOpen, label }: { readonly text: string; readonly startOpen: boolean; readonly label?: string }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(startOpen);
	const code = looksLikeCommand(text) ? "" : undefined;
	return (
		<div className={styles.details}>
			<button
				aria-expanded={open}
				className={styles.detailsToggle}
				onClick={() => setOpen((v) => !v)}
				type="button"
			>
				{open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
				<span>{label ?? t("details")}</span>
				{!open ? (
					<span className={styles.detailsPreview} data-code={code}>
						{text}
					</span>
				) : null}
			</button>
			{open ? (
				<p className={styles.detailsText} data-code={code}>
					{text}
				</p>
			) : null}
		</div>
	);
}

type Decision = "approve" | "decline" | "discuss";

const DECISIONS: readonly Decision[] = ["approve", "decline", "discuss"];

/** The host prints the description and `why` above this form, so neither is repeated here. */
function Rule2ApprovalForm({
	request,
	input,
	why,
	compact,
	status,
	mine,
	draft,
	setDraft,
	canAnswer,
	refreshing,
	answer,
	decline,
	pending,
	failed,
}: ApprovalProps) {
	const { t } = useMessages(messages);
	const field = useRef<HTMLTextAreaElement>(null);
	const hintId = useId();
	const [needsText, setNeedsText] = useState(false);
	const text = draft?.note ?? "";
	const hiddenWarn = hasHiddenAmountOrRecipient(input.summary, input.amountOrTarget, input.details);
	const discussed = discussText(mine?.note);
	const AskBack = useRegistry(AskBackPanel);
	const askBack = useRef<() => void>(undefined);
	// Asking back takes the place of Discuss, which closes the card.
	const [canAsk, setCanAsk] = useState(false);
	const open = canAnswer || refreshing;
	const press = useSteadyPress("[data-decision]");
	const needText = () => {
		setNeedsText(true);
		field.current?.focus();
	};

	const decide = (decision: Decision) => {
		// While the request is read again (at each change of any request), nothing is sent, and the card says so.
		if (!canAnswer && refreshing) press.stop();
		if (!canAnswer || pending) return;
		const note = text.trim();
		if (decision === "approve") {
			void answer({ approved: true, ...(note ? { note } : {}) });
		} else if (decision === "decline") {
			// A native decline carries no words to the agent, so one with a note is sent as an answer.
			void (note ? answer({ approved: false, note }) : decline());
		} else if (note) {
			void answer({ approved: false, note: discussNote(note) });
		} else {
			needText();
		}
	};

	// While the request is read again, only the person's own draft may stay visible.
	return (
		<div className={styles.root} data-compact={compact ? "" : undefined} ref={press.guard}>
			{!refreshing && !why.includes(input.recommendationNote) ? (
				<p className={styles.note}>{input.recommendationNote}</p>
			) : null}
			{!refreshing && hiddenWarn && status === "open" ? (
				<p className={styles.callout} role="alert">
					{t("hiddenWarning")}
				</p>
			) : null}
			{!refreshing && input.details ? <Details startOpen={!compact || hiddenWarn} text={input.details} /> : null}

			{!refreshing && status === "resolved" && mine ? (
				<div className={styles.outcome}>
					<Tag tone={mine.approved ? "positive" : discussed !== undefined ? "accent" : "negative"}>
						{t(mine.approved ? "approvedOutcome" : discussed !== undefined ? "discussOutcome" : "declinedOutcome")}
					</Tag>
					{mine.note ? (
						<p className={styles.note}>
							{t("yourNote")}: {discussed ?? mine.note}
						</p>
					) : null}
				</div>
			) : null}

			<div className={styles.form}>
				{open ? (
					<>
						<textarea
							aria-describedby={hintId}
							aria-label={t("notePlaceholder")}
							className={styles.field}
							disabled={pending}
							maxLength={NOTE_MAX}
							onChange={(e) => {
								setNeedsText(false);
								setDraft({ approved: false, note: e.target.value });
							}}
							onKeyDown={(e) => {
								if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.repeat || e.nativeEvent.isComposing) return;
								e.preventDefault();
								if (canAsk) askBack.current?.();
								else decide("discuss");
							}}
							placeholder={t("notePlaceholder")}
							ref={field}
							rows={compact ? 2 : 3}
							value={text}
						/>
						<p className={styles.hint} id={hintId} role="status">
							{t(canAsk ? (needsText ? "askNeedsText" : "askHint") : needsText ? "discussNeedsText" : "noteHint")}
						</p>
					</>
				) : null}
				{AskBack ? (
					<div className={styles.askBack}>
						<AskBack
							ask={askBack}
							disabled={pending}
							onAsked={() => setDraft({ approved: false, note: "" })}
							onCanAsk={setCanAsk}
							onEmpty={needText}
							request={request}
							settled={!open}
							text={text}
						/>
					</div>
				) : null}
				{open ? (
					// biome-ignore lint/a11y/useSemanticElements: a fieldset can't be laid out as the segmented row
					<div aria-label={t("decision")} className={styles.picker} data-answers={canAsk ? "2" : undefined} role="group">
						{DECISIONS.filter((decision) => !canAsk || decision !== "discuss").map((decision) => (
							<button
								className={styles.segment}
								data-decision={decision}
								disabled={pending}
								key={decision}
								onClick={() => decide(decision)}
								type="button"
							>
								{t(decision)}
							</button>
						))}
					</div>
				) : null}
				{press.stopped ? <PressAgain /> : null}
				{open && failed ? <ErrorLine text={t("sendFailed")} /> : null}
			</div>
		</div>
	);
}

/** Below the buttons, so it moves none of them. */
function PressAgain() {
	const { t } = useMessages(messages);
	return (
		<p className={styles.hint} data-ruddir-press-again="" role="status">
			{t("pressAgain")}
		</p>
	);
}

type SendProps = RequestFormProps<Static<typeof SendApproval.input>, Static<typeof SendApproval.answer>>;

/** The Inbox row and the heading. A private place's words stay out of it: lists can be seen over a shoulder. */
function SendDescription({ input }: Pick<SendProps, "input">) {
	const { t } = useMessages(messages);
	const categories = [...new Set(input.sends.map(({ category }) => category))];
	return (
		<span className={styles.headline}>
			<span className={styles.tags}>
				{categories.map((category) => (
					<Tag key={category}>{CATEGORY_LABEL[category]}</Tag>
				))}
			</span>
			<span>{input.secluded ? t("sendPrivate") : headline(input.sends)}</span>
		</span>
	);
}

function SendCard({ send }: { readonly send: Static<typeof SendApproval.input>["sends"][number] }) {
	const { t } = useMessages(messages);
	return (
		<section className={styles.send}>
			<div className={styles.tags}>
				<Tag>{CATEGORY_LABEL[send.category]}</Tag>
				<Tag tone="target">{send.service}</Tag>
				<Tag>{send.action}</Tag>
			</div>
			<p className={styles.sendLine}>
				<b>{t("sendTo")}</b> {send.to.length > 0 ? send.to.join(", ") : t("sendNoTo")}
			</p>
			{send.cost || send.category === "spend" ? (
				<p className={styles.sendLine}>
					<b>{t("sendCost")}</b> {send.cost ?? t("sendCostUnknown")}
				</p>
			) : null}
			{send.unsure ? <p className={styles.callout}>{send.unsure}</p> : null}
			{send.text ? <p className={styles.sendText}>{send.text}</p> : null}
		</section>
	);
}

function SendApprovalForm(form: SendProps) {
	const { t } = useMessages(messages);
	const { request, input, compact, status, mine, draft, setDraft, canAnswer, refreshing, answer, decline, pending, failed } = form;
	const note = (draft?.note ?? "").trim();
	const discussed = discussText(mine?.note);
	// A private place's words show when Owner asks for them, and he can't approve what he hasn't seen.
	const [open, setOpen] = useState(!input.secluded);
	const AskBack = useRegistry(AskBackPanel);
	const field = useRef<HTMLTextAreaElement>(null);
	const answerable = canAnswer || refreshing;
	const press = useSteadyPress("[data-decision]");
	const decide = (approved: boolean) => {
		// As on the Rule 2 card: nothing is sent while the request is read again.
		if (!canAnswer && refreshing) press.stop();
		if (!canAnswer || pending || (approved && !open)) return;
		void (approved || note ? answer({ approved, ...(note ? { note } : {}) }) : decline());
	};
	return (
		<div className={styles.root} data-compact={compact ? "" : undefined} data-send-approval="" ref={press.guard}>
			{open || refreshing ? null : (
				<Btn onClick={() => setOpen(true)} tone="soft">
					{t("sendShow")}
				</Btn>
			)}
			{refreshing || !open
				? null
				: // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes
					input.sends.map((send, at) => <SendCard key={at} send={send} />)}
			{refreshing || !open ? null : <Details label={t("sendCall")} startOpen={input.sends.some(({ unsure }) => unsure !== undefined)} text={`${input.tool}\n${input.call}`} />}
			{!refreshing && status === "resolved" && mine ? (
				<div className={styles.outcome}>
					<Tag tone={mine.approved ? "positive" : "negative"}>{t(mine.approved ? "approvedOutcome" : "declinedOutcome")}</Tag>
					{mine.note ? <p className={styles.note}>{`${t("yourNote")}: ${discussed ?? mine.note}`}</p> : null}
				</div>
			) : null}
			<div className={styles.form}>
				{answerable ? (
					<>
						<textarea
							aria-label={t("notePlaceholder")}
							className={styles.field}
							disabled={pending}
							maxLength={NOTE_MAX}
							onChange={(e) => setDraft({ approved: false, note: e.target.value })}
							placeholder={t("notePlaceholder")}
							ref={field}
							rows={2}
							value={draft?.note ?? ""}
						/>
						<p className={styles.hint}>{t("sendOnce")}</p>
					</>
				) : null}
				{AskBack && open ? (
					<div className={styles.askBack}>
						<AskBack
							disabled={pending}
							onAsked={() => setDraft({ approved: false, note: "" })}
							onEmpty={() => field.current?.focus()}
							request={request}
							settled={!answerable}
							text={draft?.note ?? ""}
						/>
					</div>
				) : null}
				{answerable ? (
					// biome-ignore lint/a11y/useSemanticElements: a fieldset can't be laid out as the segmented row
					<div aria-label={t("decision")} className={styles.picker} data-answers="2" role="group">
						<button
							className={styles.segment}
							data-decision="approve"
							disabled={pending || !open}
							onClick={() => decide(true)}
							type="button"
						>
							{t("approve")}
						</button>
						<button
							className={styles.segment}
							data-decision="decline"
							disabled={pending}
							onClick={() => decide(false)}
							type="button"
						>
							{t("decline")}
						</button>
					</div>
				) : null}
				{press.stopped ? <PressAgain /> : null}
				{answerable && failed ? <ErrorLine text={t("sendFailed")} /> : null}
			</div>
		</div>
	);
}

const SEND_GATE_READ = ["on"] as const;

/** The send gate's switch, for the Pi's owner: the server refuses it to everyone else. */
function SendGateSwitch() {
	const { t } = useMessages(messages);
	const me = useMe();
	const isOwner = me?.kind === "person" && me.owner;
	const hold = useHeld(SendGate, isOwner ? {} : undefined, SEND_GATE_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	return (
		<section className={styles.section}>
			<div className={styles.sectionHead}>
				<h3 className={styles.sectionTitle}>{t("sendGateLabel")}</h3>
				{held ? (
					<Switch
						checked={held.data.on}
						disabled={action.pending}
						label={t("sendGateLabel")}
						onCheckedChange={(on) => void action.run((ctx) => held.plain.set({ on }, ctx))}
					/>
				) : null}
			</div>
			<p className={styles.note}>{t(isOwner ? "sendGateHelp" : "sendGateOwner")}</p>
			<ErrorLine text={hold.kind === "failed" ? hold.error : action.error} />
		</section>
	);
}

const GATE_SETTINGS_READ = ["enabled", "bashRules"] as const;

function GateSettings({ held }: ThingViewProps<typeof GateKind, typeof GATE_SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const read = held.can.read;
	const edit = held.can.edit;
	const action = useAction(held);
	const [draftRules, setDraftRules] = useState(held.data.bashRules);
	const [audit, setAudit] = useState<readonly AuditLogEntryValue[]>([]);
	const [auditLoaded, setAuditLoaded] = useState(false);
	const dirty = draftRules !== held.data.bashRules;
	const parsed = parseBashRules(draftRules);

	const loadAudit = () => {
		if (!read) return;
		void action.run(async (ctx) => {
			const entries = await read.queryAudit({ limit: "50" }, ctx);
			setAudit(entries);
			setAuditLoaded(true);
		});
	};

	useEffect(() => {
		if (!read || auditLoaded) return;
		let cancelled = false;
		void action.run(async (ctx) => {
			const entries = await read.queryAudit({ limit: "50" }, ctx);
			if (!cancelled) {
				setAudit(entries);
				setAuditLoaded(true);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [Boolean(read), auditLoaded]);

	return (
		<div className={styles.root}>
			<SendGateSwitch />
			<section className={styles.section}>
				<div className={styles.sectionHead}>
					<h3 className={styles.sectionTitle}>{t("enabledLabel")}</h3>
					<Switch
						checked={held.data.enabled}
						disabled={edit === undefined || action.pending}
						label={t("enabledLabel")}
						onCheckedChange={(checked) => {
							if (edit) void action.run((ctx) => edit.set({ enabled: checked }, ctx));
						}}
					/>
				</div>
				<p className={styles.note}>{t("enabledHelp")}</p>
			</section>

			<section className={styles.section}>
				<h3 className={styles.sectionTitle}>Automatic Bash Gate Rules</h3>
				<p className={styles.note}>
					Matching ask commands automatically park and raise a Rule 2 card in your Inbox; deny commands are blocked.
				</p>
				<textarea
					aria-label="Automatic Bash Gate Rules"
					className={`${styles.field} ${styles.codeField}`}
					disabled={edit === undefined || action.pending}
					onChange={(e) => setDraftRules(e.target.value)}
					rows={10}
					spellCheck={false}
					value={draftRules}
				/>
				{parsed.problems.length > 0 ? (
					<p className={styles.callout}>
						Unrecognized rule on line {parsed.problems[0]?.line}: {parsed.problems[0]?.text}
					</p>
				) : null}
				{edit ? (
					<div className={styles.actionBar}>
						<Btn
							disabled={!dirty}
							onClick={() => void action.run((ctx) => edit.set({ bashRules: draftRules }, ctx))}
							pending={action.pending}
							tone="accent"
						>
							Save bash rules
						</Btn>
						<Btn onClick={() => setDraftRules(DEFAULT_BASH_RULES)} tone="soft">
							Reset to Full YOLO rules
						</Btn>
						{dirty ? <Btn onClick={() => setDraftRules(held.data.bashRules)}>Revert</Btn> : null}
					</div>
				) : null}
			</section>

			<section className={styles.section}>
				<div className={styles.sectionHead}>
					<h3 className={styles.sectionTitle}>
						Rule 2 Audit History
						<span className={styles.count}>{audit.length}</span>
					</h3>
					{read ? (
						<Btn onClick={loadAudit} pending={action.pending}>
							Refresh
						</Btn>
					) : null}
				</div>
				{audit.length === 0 ? (
					<p className={styles.note}>
						{auditLoaded ? "No Rule 2 audit decisions recorded yet." : "Loading audit history…"}
					</p>
				) : (
					<ul className={styles.list}>
						{audit.map((entry) => (
							<li className={styles.entry} key={entry.id}>
								<div className={styles.entryHead}>
									<Tag tone={DECISION_TONE[entry.decision] ?? "warning"}>{entry.decision}</Tag>
									<Tag>{CATEGORY_LABEL[entry.category] ?? entry.category}</Tag>
									<span className={styles.entryTime}>{entry.at.replace("T", " ").slice(0, 19)} UTC</span>
								</div>
								<p className={styles.entrySummary}>{entry.summary}</p>
								{entry.note ? <p className={styles.note}>Note: {entry.note}</p> : null}
							</li>
						))}
					</ul>
				)}
			</section>
			<ErrorLine text={action.error} />
		</div>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, GateKind, {
		title: messages.message("kindTitle"),
		icon: LockIcon,
		views: [],
		configuration: true,
		settings: { component: GateSettings, read: GATE_SETTINGS_READ },
	});
	requestForm(self, Rule2Approval, Rule2ApprovalForm, {
		icon: LockIcon,
		description: Rule2Description,
		keepDraft: true,
	});
	requestForm(self, SendApproval, SendApprovalForm, { icon: LockIcon, description: SendDescription, keepDraft: true });
	self.contribute(Translations, messages.translations);
});
