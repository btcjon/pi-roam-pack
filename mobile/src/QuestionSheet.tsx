// What an alert opens: the whole question or approval, read fresh from Pi, and its answer.
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { alerts, type Card, type Outcome } from "./alerts";
import { Button, color } from "./ui";

const SAYS: Record<Outcome, string> = {
	answered: "Pi has your answer.",
	elsewhere: "This was already answered. Nothing changed.",
	used: "This was already answered from this iPhone. Nothing changed.",
	over: "This no longer needs an answer.",
	refused: "This iPhone is no longer connected to Pi. Connect it again to answer here.",
	clock: "Not sent: this iPhone's clock is off by more than five minutes.",
	face: "Not sent: this one needs Face ID.",
	offline: "Pi doesn't answer, so nothing is confirmed. Try again.",
	failed: "Pi couldn't take it, so nothing is confirmed. Try again.",
	cancelled: "Not sent: Face ID didn't confirm it.",
	noFaceID: "Not sent: Face ID is off on this iPhone, and this needs it.",
};
/** After these there is nothing left to answer. */
const FINAL: readonly Outcome[] = ["answered", "elsewhere", "used", "over", "refused"];

export function QuestionSheet({ alert, onClose }: { alert: string; onClose: () => void }) {
	const insets = useSafeAreaInsets();
	const [card, setCard] = useState<Card>();
	const [outcome, setOutcome] = useState<Outcome>();
	const [words, setWords] = useState("");
	const [busy, setBusy] = useState(false);

	const read = useCallback(async () => {
		setOutcome(undefined);
		const found = await alerts.read(alert);
		if (found.card === undefined) setOutcome(found.outcome ?? "failed");
		else setCard(JSON.parse(found.card) as Card);
	}, [alert]);
	useEffect(() => void read(), [read]);

	const give = async (answer: Record<string, string>, reason: string) => {
		setBusy(true);
		setOutcome(undefined);
		const text = words.trim();
		const whole = text === "" ? answer : { ...answer, text };
		setOutcome(await alerts.answer(alert, whole, card?.level === "face" ? reason : null));
		setBusy(false);
	};
	const done = outcome !== undefined && FINAL.includes(outcome);

	return (
		<KeyboardAvoidingView behavior="padding" style={styles.sheet} accessibilityViewIsModal>
			<ScrollView
				contentContainerStyle={[styles.content, { paddingTop: insets.top + 24 }]}
				keyboardShouldPersistTaps="handled"
			>
				{card === undefined ? (
					outcome === undefined && <ActivityIndicator color={color.accent} />
				) : (
					<>
						<Text style={styles.kind}>{card.title}</Text>
						<Text accessibilityRole="header" style={styles.text}>{card.text}</Text>
						{card.facts.map(({ label, value }, index) => (
							<View key={`${index}-${label}`} style={styles.fact}>
								<Text style={styles.label}>{label}</Text>
								<Text selectable style={styles.value}>{value}</Text>
							</View>
						))}
						{card.kind === "other" && <Text style={styles.value}>Answer this one in Pi.</Text>}
					</>
				)}
				{outcome !== undefined && <Text accessibilityLiveRegion="polite" style={styles.outcome}>{SAYS[outcome]}</Text>}
			</ScrollView>
			<View style={[styles.actions, { paddingBottom: Math.max(insets.bottom, 16) }]}>
				{card !== undefined && !done && card.kind !== "other" && (
					<>
						{card.level === "face" && <Text style={styles.note}>Face ID confirms your answer.</Text>}
						{card.choices.map((choice) => (
							<Button key={choice} disabled={busy} onPress={() => void give({ choice }, `Answer: ${choice}`)}>{choice}</Button>
						))}
						<TextInput
							accessibilityLabel={card.kind === "approval" ? "Note" : "Your answer"}
							placeholder={card.kind === "approval" ? "Add a note" : "Write an answer"}
							placeholderTextColor={color.quiet}
							value={words}
							onChangeText={setWords}
							maxLength={card.kind === "approval" ? 1000 : 4000}
							multiline
							style={styles.input}
						/>
						{card.kind === "approval" ? (
							<View style={styles.row}>
								<View style={styles.half}>
									<Button disabled={busy} look="danger" onPress={() => void give({ approved: "no" }, "Decline this")}>Decline</Button>
								</View>
								<View style={styles.half}>
									<Button disabled={busy} look="main" onPress={() => void give({ approved: "yes" }, "Approve this")}>Approve</Button>
								</View>
							</View>
						) : (
							<Button disabled={busy || words.trim() === ""} look="main" onPress={() => void give({}, "Send this answer")}>Send</Button>
						)}
					</>
				)}
				{card === undefined && (outcome === "offline" || outcome === "failed") && <Button look="main" onPress={() => void read()}>Try again</Button>}
				<Button disabled={busy} onPress={onClose}>{done ? "Done" : "Answer later"}</Button>
			</View>
		</KeyboardAvoidingView>
	);
}

const styles = StyleSheet.create({
	sheet: { position: "absolute", inset: 0, backgroundColor: color.ground },
	content: { paddingHorizontal: 20, paddingBottom: 24, gap: 14 },
	kind: { color: color.accent, fontSize: 15, fontWeight: "600" },
	text: { color: color.text, fontSize: 24, lineHeight: 31, fontWeight: "700" },
	fact: { gap: 2 },
	label: { color: color.quiet, fontSize: 13 },
	value: { color: color.text, fontSize: 16, lineHeight: 23 },
	outcome: { color: color.text, fontSize: 16, lineHeight: 23, backgroundColor: color.raised, padding: 14, borderRadius: 12, overflow: "hidden" },
	note: { color: color.quiet, fontSize: 14, textAlign: "center" },
	actions: { paddingHorizontal: 20, paddingTop: 12, gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.line },
	input: { color: color.text, fontSize: 16, minHeight: 48, maxHeight: 120, borderRadius: 12, borderWidth: 1, borderColor: color.line, paddingHorizontal: 14, paddingVertical: 13 },
	row: { flexDirection: "row", gap: 10 },
	half: { flex: 1 },
});
