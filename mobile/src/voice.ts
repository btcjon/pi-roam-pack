// The native part (`modules/pi-voice`): listening and reading aloud, both on the phone.
import { type NativeModule, requireNativeModule } from "expo";

declare class PiVoiceModule extends NativeModule<{
	onWords(event: { text: string }): void;
	onEnd(event: { text: string; problem: "" | "interrupted" | "failed" }): void;
	onRead(): void;
}> {
	isAllowed(): boolean;
	ask(): Promise<"yes" | "microphone" | "speech">;
	start(): Promise<"yes" | "language" | "failed">;
	finish(): Promise<void>;
	cancel(): Promise<void>;
	read(text: string): Promise<void>;
	hush(): Promise<void>;
	readsAloud(): boolean;
	setReadsAloud(on: boolean): void;
}

export const voice = requireNativeModule<PiVoiceModule>("PiVoice");
