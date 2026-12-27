// The Live Voice thing's Settings: how the next call is made, and which providers this host has credentials for.

import { Button, Stack } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	InputRow,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import {
	DEFAULT_REALTIME_MODEL,
	modelOf,
	providerHealth,
	VOICE_NAMES,
	VOICE_PROVIDER_CHOICES,
	VOICE_ROUTES,
	type VoiceName,
	type VoiceProviderChoice,
	type VoiceStatusResponse,
} from "./contract.ts";
import { messages } from "./messages.ts";
import type { VoiceKind } from "./own.ts";
import styles from "./voice.module.css";
import { voiceAuthHeaders } from "./voice-fetch.ts";
import { createVoicePreview, type VoicePreviewSnapshot } from "./voice-preview.ts";

/** What the part reads: its registration's `read` (`web.tsx`). */
export const SETTINGS_READ = ["settings"] as const;

const voiceTitle = (voice: VoiceName) => `${voice.charAt(0).toUpperCase()}${voice.slice(1)}`;
const VOICE_OPTIONS = VOICE_NAMES.map((voice) => ({ value: voice, label: voiceTitle(voice) }));
const HEALTH_TEXT = { ready: "healthReady", unwired: "healthUnwired", missing: "healthMissing" } as const;

export function VoiceSettingsPart({ held, readOnly }: ThingSettingsProps<typeof VoiceKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { provider, voice, model, includeContext } = held.data.settings;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const health = useProviderHealth();
	// The voice just picked, shown before the server has saved it.
	const [pendingVoice, setPendingVoice] = useState<VoiceName>();
	const shownVoice = pendingVoice ?? voice;
	useEffect(() => {
		if (voice === pendingVoice) setPendingVoice(undefined);
	}, [voice, pendingVoice]);
	const preview = useVoicePreview(shownVoice);

	// What was typed and not saved yet; none: the field shows the saved model.
	const [draft, setDraft] = useState<string>();
	const [badModel, setBadModel] = useState(false);
	const dirty = draft !== undefined && draft.trim() !== model;
	const saveModel = async () => {
		if (edit === undefined || draft === undefined || action.pending) return;
		const next = modelOf(draft);
		if (next === undefined) return setBadModel(true);
		const saved = await action.run((ctx) => edit.set({ model: next }, ctx));
		if (saved.kind === "done") setDraft((now) => (now === draft ? undefined : now));
	};

	const chosen = health.status?.providers.find((each) => each.id === provider);
	const chosenHealth = chosen === undefined ? "ready" : providerHealth(chosen);

	return (
		<Stack align="stretch" gap="small" data-ruddir-voice-settings="">
			<RowHeading>{t("callHeading")}</RowHeading>
			<RowNote>{t("callHelp")}</RowNote>
			<RowList>
				<PickRow<VoiceProviderChoice>
					label={t("providerLabel")}
					description={
						provider === "auto"
							? t("providerAutoHelp")
							: chosenHealth === "ready"
								? undefined
								: t(chosenHealth === "unwired" ? "providerUnwired" : "providerMissing")
					}
					options={VOICE_PROVIDER_CHOICES.map((value) => ({ value, label: t(`provider-${value}`) }))}
					value={provider}
					onPick={
						edit &&
						((picked) => void action.overlap((ctx) => edit.set({ provider: picked }, ctx)))
					}
				/>
				<div className={styles.voiceRow}>
					<PickRow<VoiceName>
						label={t("voiceLabel")}
						options={VOICE_OPTIONS}
						value={shownVoice}
						onPick={
							edit &&
							((picked) => {
								setPendingVoice(picked);
								void action.overlap((ctx) => edit.set({ voice: picked }, ctx)).then((res) => {
									if (res.kind !== "done") setPendingVoice((cur) => (cur === picked ? undefined : cur));
								});
							})
						}
					/>
					{/* Before the button, which so stays under the pointer; never disabled: every press plays or says why not. */}
					<span aria-live="polite" className={styles.previewStatus}>
						{preview.now.state === "loading"
							? t("previewLoading", voiceTitle(preview.now.voice))
							: preview.now.state === "playing"
								? t("previewPlaying", voiceTitle(preview.now.voice))
								: null}
					</span>
					<Button hierarchy="secondary" onClick={preview.play}>
						{t("preview")}
					</Button>
				</div>
				<ErrorLine
					text={
						preview.now.state === "error"
							? t(`previewError-${preview.now.error}`, voiceTitle(preview.now.voice))
							: undefined
					}
				/>
				{edit === undefined ? (
					<ValueRow label={t("modelLabel")} value={model} />
				) : (
					<InputRow
						label={t("modelLabel")}
						description={t("modelHelp")}
						placeholder={DEFAULT_REALTIME_MODEL}
						value={draft ?? model}
						onChange={(typed) => {
							setDraft(typed);
							setBadModel(false);
						}}
						onSubmit={() => void saveModel()}
						end={
							dirty ? (
								<Button hierarchy="secondary" pending={action.pending} onClick={() => void saveModel()}>
									{t("save")}
								</Button>
							) : undefined
						}
					/>
				)}
				<SwitchRow
					label={t("contextLabel")}
					description={t("contextHelp")}
					checked={includeContext}
					disabled={action.pending}
					onChange={edit && ((on) => void action.run((ctx) => edit.set({ includeContext: on }, ctx)))}
				/>
			</RowList>
			<ErrorLine text={badModel ? t("modelInvalid") : action.error} />

			<div className={styles.healthHead}>
				<RowHeading>{t("healthHeading")}</RowHeading>
				<Button hierarchy="tertiary" pending={health.loading} onClick={() => void health.load()}>
					{t("refresh")}
				</Button>
			</div>
			{health.status === undefined ? (
				health.failed === undefined && <RowNote>{t("healthLoading")}</RowNote>
			) : (
				<RowList>
					{health.status.providers.map((each) => {
						const state = providerHealth(each);
						return (
							<ValueRow
								key={each.id}
								label={t(`provider-${each.id}`)}
								value={
									<span className={styles.health}>
										<span aria-hidden="true" className={styles.healthDot} data-health={state} />
										{t(HEALTH_TEXT[state])}
									</span>
								}
							/>
						);
					})}
				</RowList>
			)}
			<ErrorLine text={health.failed && t(health.failed)} />
		</Stack>
	);
}

/** The providers' state from the status route, which never carries a credential. */
function useProviderHealth() {
	const [status, setStatus] = useState<VoiceStatusResponse>();
	const [failed, setFailed] = useState<"healthOwnerOnly" | "healthFailed">();
	const [loading, setLoading] = useState(false);
	const load = useCallback(async () => {
		setLoading(true);
		try {
			const res = await fetch(VOICE_ROUTES.status, { headers: voiceAuthHeaders(), credentials: "same-origin" });
			if (res.ok) {
				setStatus((await res.json()) as VoiceStatusResponse);
				setFailed(undefined);
			} else {
				setStatus(undefined);
				setFailed(res.status === 401 || res.status === 403 ? "healthOwnerOnly" : "healthFailed");
			}
		} catch {
			setStatus(undefined);
			setFailed("healthFailed");
		} finally {
			setLoading(false);
		}
	}, []);
	useEffect(() => void load(), [load]);
	return { status, failed, loading, load };
}

/**
 * The sample of `voice`, the one the picker shows: another one shown, or the part gone, silences it (at the commit, so
 * never after a press on the new one).
 */
function useVoicePreview(voice: VoiceName) {
	const [now, setNow] = useState<VoicePreviewSnapshot>({ state: "idle" });
	const [controller] = useState(() => createVoicePreview(setNow));
	// biome-ignore lint/correctness/useExhaustiveDependencies: a change of `voice` is what stops the old sample.
	useLayoutEffect(() => () => controller.stop(), [controller, voice]);
	return { now, play: () => controller.play(voice) };
}
