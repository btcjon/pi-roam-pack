// Plays a voice's recorded sample from a click in Settings: one plain audio element per press, nothing else.

import { voiceClipPath, type VoiceName } from "./contract.ts";

/** Longest a sample may go without moving forward before the press is reported as failed. */
export const PREVIEW_STALL_MS = 8_000;

/** `blocked`: the browser refused to play; `failed`: the sample didn't load or decode; `stalled`: it never moved. */
export type VoicePreviewError = "blocked" | "failed" | "stalled";

export type VoicePreviewSnapshot =
	| { readonly state: "idle" }
	| { readonly state: "loading" | "playing"; readonly voice: VoiceName }
	| { readonly state: "error"; readonly voice: VoiceName; readonly error: VoicePreviewError };

export type VoicePreviewController = {
	/** Plays `voice` from its start, in place of whatever plays. Call it inside the click. */
	play(voice: VoiceName): void;
	/** Silences the sample and puts an error away. */
	stop(): void;
};

export function createVoicePreview(onChange: (snapshot: VoicePreviewSnapshot) => void): VoicePreviewController {
	let current: HTMLAudioElement | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;

	/** Lets the element go: its late events and `play()` answer no longer count. */
	const release = () => {
		clearTimeout(timer);
		const audio = current;
		current = undefined;
		if (audio === undefined) return;
		audio.pause();
		audio.removeAttribute("src");
		audio.load();
	};

	return {
		play(voice) {
			release();
			const audio = document.createElement("audio");
			current = audio;
			const fail = (error: VoicePreviewError) => {
				if (current !== audio) return;
				release();
				onChange({ state: "error", voice, error });
			};
			const watch = () => {
				clearTimeout(timer);
				timer = setTimeout(() => fail("stalled"), PREVIEW_STALL_MS);
			};
			let playing = false;
			let reached = 0;
			audio.addEventListener("timeupdate", () => {
				// Only a sample that moves forward counts as playing.
				if (current !== audio || audio.currentTime <= reached) return;
				reached = audio.currentTime;
				watch();
				if (playing) return;
				playing = true;
				onChange({ state: "playing", voice });
			});
			audio.addEventListener("ended", () => {
				if (current !== audio) return;
				release();
				onChange({ state: "idle" });
			});
			audio.addEventListener("error", () => fail("failed"));
			onChange({ state: "loading", voice });
			watch();
			audio.src = voiceClipPath(voice);
			audio.play().catch((error: unknown) => {
				fail(error instanceof Error && error.name === "NotAllowedError" ? "blocked" : "failed");
			});
		},
		stop() {
			release();
			onChange({ state: "idle" });
		},
	};
}
