import { IconButton } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	CloseIcon,
	ForumIcon,
	plugin as webPlugin,
	StopCircleIcon,
	thingPage,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	composerPart,
	SessionParts,
	type SidePartProps,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { canInterrupt, type VoicePhase } from "./call-state.ts";
import { VOICE_ROUTES, type VoiceStatusResponse, type VoiceTranscriptRole } from "./contract.ts";
import { messages } from "./messages.ts";
import { VoiceKind } from "./own.ts";
import styles from "./voice.module.css";
import { isSecureVoiceContext, type VoiceCall } from "./voice-call.ts";
import { voiceAuthHeaders } from "./voice-fetch.ts";
import { MicGlyph, useShowsCall, useVoiceCall, VoicePillPart } from "./voice-pill.tsx";
import { SETTINGS_READ, VoiceSettingsPart } from "./voice-settings.tsx";

const voiceWeb = webPlugin("ruddir.voice");
const LiveVoicePaneToken = voiceWeb.sidePart<undefined>("live-voice");

/** How a call looks: its phase, and `working` for a quiet one whose task the agent works on. */
function lookOf(phase: VoicePhase, working: boolean): VoicePhase | "working" {
	return working && (phase === "listening" || phase === "thinking") ? "working" : phase;
}

function formatTime(at: number): string {
	return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function InterruptGlyph() {
	return (
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<path d="M6 12h12" />
			<circle cx="12" cy="12" r="9" />
		</svg>
	);
}

function WaveformGlyph() {
	return (
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
			<path d="M3 10.75v2.5M6.6 8v8M10.2 4.5v15M13.8 7v10M17.4 9v6M21 10.75v2.5" />
		</svg>
	);
}

/** The composer's voice button; none outside a session, which has no agent to talk to. */
function VoiceButton({ where: { session, conversation } }: ComposerButtonProps) {
	if (session === undefined) return null;
	return <CallButton conversation={conversation} session={session} />;
}

/** Starts the call right here, shown by the pill over the composer (`voice-pill.tsx`), or ends it. */
function CallButton({ session, conversation }: { readonly session: string; readonly conversation: string | undefined }) {
	const { t } = useMessages(messages);
	const [call, { phase, working, conversation: owner }] = useVoiceCall(session);
	const live = phase !== "idle" && phase !== "offline" && owner === conversation;
	useShowsCall(call, live);
	const label = !live ? t("startCall") : working ? t("endCallWorking") : t("endCall");
	return (
		<IconButton
			aria-label={label}
			aria-pressed={live}
			className={styles.composerButton}
			data-voice-state={live ? lookOf(phase, working) : "idle"}
			density="default"
			hierarchy="tertiary"
			onClick={() => {
				if (live) return call.end();
				// The session's call runs in another of its conversations: it moves here.
				if (call.active) call.end();
				void call.start(conversation);
			}}
			title={label}
		>
			<WaveformGlyph />
		</IconButton>
	);
}

/** The session's call with its whole transcript, for whoever opens the pane: the same call as the composer's. */
function LiveVoicePane({ session, conversation }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const [call, { phase, muted, working, provider, error, rows }] = useVoiceCall(session);
	useShowsCall(call, true);
	const active = phase !== "idle" && phase !== "offline";
	const [status, setStatus] = useState<VoiceStatusResponse | null>(null);
	const [statusError, setStatusError] = useState<string | null>(null);
	const transcriptEndRef = useRef<HTMLDivElement | null>(null);
	const insecure = !isSecureVoiceContext();

	const loadStatus = useCallback(async () => {
		try {
			const res = await fetch(VOICE_ROUTES.status, {
				headers: voiceAuthHeaders(),
				credentials: "same-origin",
			});
			if (!res.ok) {
				setStatusError(
					res.status === 401 || res.status === 403
						? "Owner sign-in required for voice."
						: `Voice status error (${res.status}).`,
				);
				return;
			}
			const data = (await res.json()) as VoiceStatusResponse;
			setStatus(data);
			setStatusError(null);
		} catch {
			setStatusError("Unable to reach voice status endpoint.");
		}
	}, []);

	// Again as a call starts or ends: the settings may have changed since the pane opened.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `active` is when, not what.
	useEffect(() => {
		void loadStatus();
	}, [active, loadStatus]);

	useEffect(() => {
		transcriptEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
	}, [rows.length]);

	const look = lookOf(phase, working);
	const stateLabel = look === "working" ? t("stateDelegated") : t(`phase-${look}`);

	const roleLabel = (role: VoiceTranscriptRole): string => {
		if (role === "user") return t("roleUser");
		if (role === "voice") return t("roleVoice");
		if (role === "tool") return t("roleTool");
		return t("roleSystem");
	};

	const chosenProvider = status?.selectedProvider === "auto" ? undefined : status?.selectedProvider;
	const showProviderWarning = status !== null && !status.webrtcReady;

	return (
		<div className={styles.root}>
			<header className={styles.header}>
				<div className={styles.titleGroup}>
					<h2 className={styles.title}>{t("paneTitle")}</h2>
					<span className={styles.statePill}>
						<span className={styles.dot} data-state={look} />
						{stateLabel}
					</span>
				</div>
				<span className={styles.providerBadge}>
					{provider ?? chosenProvider ?? status?.defaultProvider ?? "offline"}
				</span>
			</header>

			<section className={styles.stage}>
				<div className={styles.ringWrap} data-state={look}>
					<LevelRing call={call} />
					<div className={styles.orbCore}>
						<MicGlyph muted={muted} />
					</div>
				</div>
				<p className={styles.caption}>{t("subtitle")}</p>
			</section>

			<div className={styles.controls}>
				{!active ? (
					<button
						type="button"
						className={`${styles.btn} ${styles.btnPrimary}`}
						onClick={() => void call.start(conversation)}
						disabled={showProviderWarning && !insecure}
					>
						<MicGlyph muted={false} />
						{t("start")}
					</button>
				) : (
					<>
						<button
							type="button"
							className={`${styles.btn} ${muted ? styles.btnActive : ""}`}
							onClick={() => call.toggleMute()}
							aria-pressed={muted}
						>
							<MicGlyph muted={muted} />
							{muted ? t("unmute") : t("mute")}
						</button>
						<button
							type="button"
							className={styles.btn}
							onClick={() => call.interrupt()}
							disabled={!canInterrupt(phase)}
						>
							<InterruptGlyph />
							{t("interrupt")}
						</button>
						{working && (
							<button type="button" className={`${styles.btn} ${styles.btnActive}`} onClick={() => void call.stopAgent()}>
								<StopCircleIcon />
								{t("stopAgent")}
							</button>
						)}
						<button type="button" className={`${styles.btn} ${styles.btnDanger}`} onClick={() => call.end()}>
							<CloseIcon />
							{t("end")}
						</button>
					</>
				)}
			</div>

			{insecure && !error && (
				<div className={styles.banner} data-tone="warn">
					<span className={styles.bannerTitle}>{t("insecureOriginTitle")}</span>
					<p className={styles.bannerBody}>{t("insecureOriginBody")}</p>
				</div>
			)}

			{statusError && !error && (
				<div className={styles.banner} data-tone="error">
					<span className={styles.bannerTitle}>Status unavailable</span>
					<p className={styles.bannerBody}>{statusError}</p>
				</div>
			)}

			{showProviderWarning && !insecure && !error && (
				<div className={styles.banner} data-tone="warn">
					<span className={styles.bannerTitle}>{t("noProviderTitle")}</span>
					<p className={styles.bannerBody}>{t("noProviderBody")}</p>
				</div>
			)}

			{error && (
				<div className={styles.banner} data-tone={error.title === "insecureOriginTitle" ? "warn" : "error"}>
					<span className={styles.bannerTitle}>{t(error.title)}</span>
					<p className={styles.bannerBody}>{error.body === undefined ? error.detail : t(error.body)}</p>
				</div>
			)}

			<div className={styles.transcript} role="log" aria-live="polite">
				{rows.length === 0 ? (
					<p className={styles.empty}>{t("emptyTranscript")}</p>
				) : (
					rows.map((row) => (
						<article key={row.id} className={styles.entry} data-role={row.role}>
							<div className={styles.entryMeta}>
								<span>{roleLabel(row.role)}</span>
								<span>{formatTime(row.at)}</span>
							</div>
							<p className={styles.entryText}>{row.text}</p>
						</article>
					))
				)}
				<div ref={transcriptEndRef} />
			</div>
		</div>
	);
}

/** Apart from the pane: it alone draws again at each level. */
function LevelRing({ call }: { readonly call: VoiceCall }) {
	const levels = useSyncExternalStore(call.levels.subscribe, call.levels.read, call.levels.read);
	return (
		<div className={styles.levelRing} style={{ "--voice-level": (levels.at(-1) ?? 0).toFixed(3) } as CSSProperties} />
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, VoiceKind, {
		title: messages.message("paneTitle"),
		icon: ForumIcon,
		views: [],
		configuration: true,
		settings: { component: VoiceSettingsPart, read: SETTINGS_READ },
	});
	self.contribute(SessionParts, [
		sidePart({
			token: LiveVoicePaneToken,
			title: messages.message("paneTitle"),
			icon: ForumIcon,
			component: LiveVoicePane,
			keepMounted: true,
		}),
	]);
	composerPart(self, { slot: "controls", part: voiceWeb.id("call"), component: VoiceButton });
	composerPart(self, { slot: "below", part: voiceWeb.id("pill"), component: VoicePillPart });
	self.contribute(Translations, messages.translations);
});
