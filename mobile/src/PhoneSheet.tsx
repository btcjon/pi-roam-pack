// This iPhone and Pi: sign in with a link, turn alerts on, disconnect.
import { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Linking, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { alerts } from "./alerts";
import { Button, color } from "./ui";

/** Pi's own ten-minute device link, for this Pi only; undefined for any other text. */
export function deviceLink(text: string, server: string): string | undefined {
	try {
		const url = new URL(text.trim());
		return url.origin === server && url.pathname === "/_pi-roam/sign-in/link/" && url.hash.length > 1 ? url.href : undefined;
	} catch {
		return undefined;
	}
}

export function PhoneSheet({ signedOut, connect, onLink, onClose }: {
	signedOut: boolean;
	/** Registers through the signed-in page; says why when it can't. */
	connect: () => Promise<string | undefined>;
	onLink: (url: string) => void;
	onClose: () => void;
}) {
	const insets = useSafeAreaInsets();
	const [connected, setConnected] = useState(alerts.isConnected());
	const [permission, setPermission] = useState<"yes" | "no" | "unasked">();
	const [link, setLink] = useState("");
	const [says, setSays] = useState("");
	const [busy, setBusy] = useState(false);
	useEffect(() => void alerts.permission().then(setPermission), []);

	const turnOn = async () => {
		setBusy(true);
		setSays("");
		await alerts.askPermission();
		setPermission(await alerts.permission());
		setSays((await connect()) ?? "Connected. Pi's questions now come to this iPhone.");
		setConnected(alerts.isConnected());
		setBusy(false);
	};
	const turnOff = () =>
		Alert.alert("Disconnect this iPhone?", "Pi's questions stop coming here, and nothing can be answered from its lock screen.", [
			{ text: "Cancel", style: "cancel" },
			{
				text: "Disconnect",
				style: "destructive",
				onPress: () => void alerts.disconnect().then(() => {
					setConnected(false);
					setSays("Disconnected.");
				}),
			},
		]);
	const open = () => {
		const url = deviceLink(link, alerts.server);
		if (url === undefined) return setSays(`That isn't a device link of ${new URL(alerts.server).host}.`);
		onLink(url);
		onClose();
	};

	return (
		<KeyboardAvoidingView behavior="padding" style={[styles.sheet, { paddingTop: insets.top + 24, paddingBottom: Math.max(insets.bottom, 16) }]} accessibilityViewIsModal>
			<Text accessibilityRole="header" style={styles.title}>This iPhone</Text>
			{signedOut ? (
				<>
					<Text style={styles.text}>On a computer where you're signed in to Pi, make a device link. Copy it and paste it here within ten minutes.</Text>
					<TextInput
						accessibilityLabel="Device link"
						placeholder="Device link"
						placeholderTextColor={color.quiet}
						value={link}
						onChangeText={setLink}
						autoCapitalize="none"
						autoCorrect={false}
						secureTextEntry
						style={styles.input}
					/>
					<Button look="main" disabled={link.trim() === ""} onPress={open}>Sign in</Button>
				</>
			) : connected ? (
				<>
					<Text style={styles.text}>Pi's questions come to this iPhone. Approvals open the app and ask for Face ID.</Text>
					<Button look="danger" onPress={turnOff}>Disconnect this iPhone</Button>
				</>
			) : (
				<>
					<Text style={styles.text}>Get Pi's questions as alerts and answer them from the lock screen. Approvals always open the app and ask for Face ID.</Text>
					<Button look="main" disabled={busy} onPress={() => void turnOn()}>Turn on alerts</Button>
				</>
			)}
			{permission === "no" && !signedOut && (
				<>
					<Text style={styles.text}>Notifications are off for Ruddir Pi in iOS Settings, so no alert can show.</Text>
					<Button onPress={() => void Linking.openSettings()}>Open iOS Settings</Button>
				</>
			)}
			{says !== "" && <Text accessibilityLiveRegion="polite" style={styles.says}>{says}</Text>}
			<View style={styles.grow} />
			<Button disabled={busy} onPress={onClose}>Close</Button>
		</KeyboardAvoidingView>
	);
}

const styles = StyleSheet.create({
	sheet: { position: "absolute", inset: 0, backgroundColor: color.ground, paddingHorizontal: 20, gap: 14 },
	title: { color: color.text, fontSize: 28, fontWeight: "700" },
	text: { color: color.quiet, fontSize: 16, lineHeight: 23 },
	says: { color: color.text, fontSize: 16, lineHeight: 23 },
	input: { color: color.text, fontSize: 16, minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: color.line, paddingHorizontal: 14 },
	grow: { flex: 1 },
});
