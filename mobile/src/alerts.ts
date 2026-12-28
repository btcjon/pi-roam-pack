// The native part (`modules/pi-alerts`), as the screens use it. Keys, signatures and Face ID stay in there.
import { type NativeModule, requireNativeModule } from "expo";

export type Outcome =
	| "answered" | "elsewhere" | "used" | "over" | "refused" | "clock" | "face" | "offline" | "failed" | "cancelled" | "noFaceID";

export type Card = {
	readonly alert: string;
	readonly kind: "question" | "approval" | "other";
	/** `face`: the server takes an answer only from the key behind Face ID. */
	readonly level: "ask" | "face";
	readonly title: string;
	readonly text: string;
	readonly choices: readonly string[];
	readonly facts: readonly { readonly label: string; readonly value: string }[];
};

type Registration = { payload: string; signature: string; faceSignature: string; pushToken: string };

declare class PiAlertsModule extends NativeModule<{ onOpen(event: { alert: string }): void; onBack(): void }> {
	readonly server: string;
	watchBack(): Promise<void>;
	isConnected(): boolean;
	takeOpened(): string | null;
	/** The kept copy of the page's sign-in (`sign-in.ts`). */
	signIn(): string | null;
	keepSignIn(signIn: string | null): void;
	permission(): Promise<"yes" | "no" | "unasked">;
	askPermission(): Promise<boolean>;
	unlock(reason: string): Promise<"yes" | "no" | "none">;
	prepare(name: string): Promise<Registration | null>;
	connected(device: string, pushToken: string): Promise<void>;
	disconnect(): Promise<void>;
	read(alert: string): Promise<{ card?: string; outcome?: Outcome }>;
	answer(alert: string, answer: Record<string, string>, reason: string | null): Promise<Outcome>;
	tidy(): Promise<void>;
}

export const alerts = requireNativeModule<PiAlertsModule>("PiAlerts");
