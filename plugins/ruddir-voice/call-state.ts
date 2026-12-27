// What a live call is doing, as its surfaces show it. No browser or Pi Roam imports: plain Node tests import it.

/** `muted` is a listening call with its microphone off; `offline` a call that failed. */
export type VoicePhase = "idle" | "starting" | "listening" | "thinking" | "speaking" | "muted" | "offline";

/** The voice's turn, followed from the provider's events. */
export type VoiceTurn = {
	/** A response is under way: the provider refuses a second one. */
	readonly responding: boolean;
	/** Words of the response arrive. */
	readonly drafting: boolean;
	/** Its sound plays, which goes on after the response is done. */
	readonly playing: boolean;
};

export const QUIET: VoiceTurn = { responding: false, drafting: false, playing: false };

/** `turn` after the provider's event `type`; the same object when it changes nothing. */
export function turnAfter(turn: VoiceTurn, type: string | undefined): VoiceTurn {
	switch (type) {
		case "response.created":
			return { ...turn, responding: true };
		// The provider's current names, and those of its beta.
		case "response.output_audio_transcript.delta":
		case "response.audio_transcript.delta":
			return turn.drafting ? turn : { ...turn, drafting: true };
		case "response.output_audio_transcript.done":
		case "response.audio_transcript.done":
			return { ...turn, drafting: false };
		case "response.done":
			return { ...turn, responding: false, drafting: false };
		case "output_audio_buffer.started":
			return { ...turn, playing: true };
		case "output_audio_buffer.stopped":
		case "output_audio_buffer.cleared":
			return { ...turn, playing: false };
		default:
			return turn;
	}
}

/** The phase of a connected call. */
export function livePhase(turn: VoiceTurn, muted: boolean): VoicePhase {
	if (turn.drafting || turn.playing) return "speaking";
	if (turn.responding) return "thinking";
	return muted ? "muted" : "listening";
}

export function canInterrupt(phase: VoicePhase): boolean {
	return phase === "speaking" || phase === "thinking";
}

/** How many bars the pill's waveform has. */
export const PILL_BARS = 12;
export const FLAT_LEVELS: readonly number[] = Array.from({ length: PILL_BARS }, () => 0);

/** The levels with `next` (0 to 1) in at the end and the oldest out; the same array while all is silent. */
export function levelsWith(levels: readonly number[], next: number): readonly number[] {
	if (next === 0 && levels.every((level) => level === 0)) return levels;
	return [...levels.slice(1), next];
}

/** An analyser's frequency bytes as one level from 0 to 1. */
export function levelOf(data: Uint8Array): number {
	if (data.length === 0) return 0;
	let sum = 0;
	for (const value of data) sum += value;
	return Math.min(1, (sum / (data.length * 255)) * 2.6);
}
