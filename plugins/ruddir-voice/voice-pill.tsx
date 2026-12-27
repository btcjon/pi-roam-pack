// The live call right above the composer: a slim pill with what the voice does, its waveform and the call's controls.
// It hangs on the composer's `below` slot, whose row `voice.module.css` lifts over the field while the pill shows.

import { IconButton } from "@earendil-works/elanor-react";
import { CloseIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, useEffect, useRef, useSyncExternalStore } from "react";
import { canInterrupt } from "./call-state.ts";
import { messages } from "./messages.ts";
import styles from "./voice.module.css";
import { type CallSnapshot, type VoiceCall, voiceCall } from "./voice-call.ts";
import { voiceAuthHeaders } from "./voice-fetch.ts";

/** The session's call and how it stands. */
export function useVoiceCall(session: string): readonly [VoiceCall, CallSnapshot] {
	const call = voiceCall(session, voiceAuthHeaders);
	return [call, useSyncExternalStore(call.state.subscribe, call.state.read, call.state.read)];
}

/** Counts the caller among the surfaces with the call's controls while `shows`. */
export function useShowsCall(call: VoiceCall, shows: boolean): void {
	useEffect(() => (shows ? call.show() : undefined), [call, shows]);
}

export function MicGlyph({ muted }: { readonly muted: boolean }) {
	return (
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<rect x="9" y="3" width="6" height="11" rx="3" />
			<path d="M5 11a7 7 0 0 0 14 0" />
			<path d="M12 18v3" />
			{muted && <path d="M4 4l16 16" />}
		</svg>
	);
}

function StopGlyph() {
	return (
		<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
			<rect x="7" y="7" width="10" height="10" rx="2" />
		</svg>
	);
}

/** The composer's part: nothing but in the conversation whose call it is. */
export function VoicePillPart({ where: { session, conversation }, focus }: ComposerButtonProps) {
	if (session === undefined) return null;
	return <VoicePill conversation={conversation} focus={focus} session={session} />;
}

function VoicePill({
	session,
	conversation,
	focus,
}: {
	readonly session: string;
	readonly conversation: string | undefined;
	readonly focus: () => void;
}) {
	const { t } = useMessages(messages);
	const [call, { phase, muted, working, error, conversation: owner }] = useVoiceCall(session);
	const pill = useRef<HTMLElement>(null);
	const shows = phase !== "idle" && owner === conversation;
	useShowsCall(call, shows);
	if (!shows) return null;
	const offline = phase === "offline";
	return (
		<div className={styles.pillDock} data-voice-pill="">
			{error !== null && (
				<p className={styles.pillError} role="alert">
					<strong>{t(error.title)}</strong> {error.body === undefined ? error.detail : t(error.body)}
				</p>
			)}
			<div className={styles.pillWorking} role="status">
				{working && <span>{t("miaWorking")}</span>}
			</div>
			<section aria-label={t("callLabel")} className={styles.pill} data-phase={phase} ref={pill}>
				<span aria-hidden="true" className={styles.dot} data-state={phase} />
				<span aria-live="polite" className={styles.srOnly}>
					{t(`phase-${phase}`)}
				</span>
				<PillWaveform call={call} />
				<IconButton
					aria-label={t("mute")}
					aria-pressed={muted}
					className={styles.pillButton}
					density="default"
					disabled={offline}
					hierarchy="tertiary"
					onClick={() => call.toggleMute()}
					title={muted ? t("unmute") : t("mute")}
				>
					<MicGlyph muted={muted} />
				</IconButton>
				<IconButton
					aria-label={t("interrupt")}
					className={styles.pillButton}
					density="default"
					disabled={!canInterrupt(phase)}
					hierarchy="tertiary"
					onClick={() => call.interrupt()}
					title={t("interrupt")}
				>
					<StopGlyph />
				</IconButton>
				<IconButton
					aria-label={offline ? t("dismiss") : t("endCall")}
					className={styles.pillButton}
					density="default"
					hierarchy="tertiary"
					onClick={() => {
						// The pill goes with the call: a keyboard's focus in it goes back to the text.
						const inside = pill.current?.contains(document.activeElement) === true;
						call.end();
						if (inside) focus();
					}}
					title={offline ? t("dismiss") : t("endCall")}
				>
					<CloseIcon />
				</IconButton>
			</section>
		</div>
	);
}

/** Apart from the pill: it alone draws again at each level. */
function PillWaveform({ call }: { readonly call: VoiceCall }) {
	const levels = useSyncExternalStore(call.levels.subscribe, call.levels.read, call.levels.read);
	return (
		<span aria-hidden="true" className={styles.pillWave}>
			{levels.map((level, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: the bars are places; the levels move through them.
				<span className={styles.pillBar} key={index} style={{ "--bar-level": level.toFixed(3) } as CSSProperties} />
			))}
		</span>
	);
}
