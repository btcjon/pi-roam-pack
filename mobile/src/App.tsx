import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Keyboard, KeyboardAvoidingView, Linking, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { alerts } from "./alerts";
import { buildBeforeContentLoadedScript, buildHostDispatchScript, buildMobileHostValues, HostBridgeController } from "./bridge/host-bridge";
import { fieldIn, WATCH_FIELD } from "./field";
import { ask, post as postFrom, takeReply } from "./page";
import { PhoneSheet } from "./PhoneSheet";
import { QuestionSheet } from "./QuestionSheet";
import { putBackScript, READ_SIGN_IN, signInOf } from "./sign-in";
import { Talk } from "./Talk";
import { chatAt, type Post } from "./talk";
import { Button, color } from "./ui";

const HOME = `${alerts.server}/`;
/** Away for longer than this, and Pi is locked again. */
const LOCK_AFTER_MS = 60_000;
const RETRY_MS = 5000;
/** The microphone button stands this far over the page's message field: the page's own small buttons are between them. */
const TALK_ABOVE = 30;
/** NSURLErrorNotConnectedToInternet: the phone itself has no network. */
const NO_NETWORK = -1009;

type Trouble = "phone" | "pi";
const isPi = (url: string) => {
	try {
		return new URL(url).origin === alerts.server;
	} catch {
		return false;
	}
};
const openOutside = (url: string) => {
	if (/^(https?|mailto|tel):/i.test(url)) void Linking.openURL(url).catch(() => {});
};

export function App() {
	return (
		<SafeAreaProvider>
			<StatusBar style="light" />
			<Shell />
		</SafeAreaProvider>
	);
}

function Shell() {
	const insets = useSafeAreaInsets();
	const { width, height } = useWindowDimensions();
	const web = useRef<WebView<object>>(null);
	const [locked, setLocked] = useState(true);
	const [noFaceID, setNoFaceID] = useState(false);
	const [hidden, setHidden] = useState(false);
	const [trouble, setTrouble] = useState<Trouble>();
	const [ready, setReady] = useState(false);
	const [signedOut, setSignedOut] = useState(false);
	const [phone, setPhone] = useState(false);
	const [offered, setOffered] = useState(alerts.isConnected());
	const [alert, setAlert] = useState(() => alerts.takeOpened());
	const [keyboard, setKeyboard] = useState(false);
	const [url, setUrl] = useState(HOME);

	// Pi's page can approve too, and there the server asks for no Face ID. So the whole app is behind it.
	const asking = useRef(false);
	const unlock = useCallback(async () => {
		if (asking.current) return;
		asking.current = true;
		const how = await alerts.unlock("Open Pi");
		asking.current = false;
		setNoFaceID(how === "none");
		if (how === "yes") setLocked(false);
	}, []);
	const leftAt = useRef(0);
	useEffect(() => {
		if (AppState.currentState === "active") void unlock();
		const states = AppState.addEventListener("change", (state) => {
			// Also what iOS shows in the app switcher.
			setHidden(state !== "active");
			if (state === "background") {
				leftAt.current = Date.now();
				Keyboard.dismiss();
			}
			if (state === "active") void alerts.tidy();
		});
		return () => states.remove();
	}, [unlock]);
	useEffect(() => {
		if (hidden || leftAt.current === 0) return;
		const away = Date.now() - leftAt.current;
		leftAt.current = 0;
		if (away >= LOCK_AFTER_MS || away < 0) setLocked(true);
	}, [hidden]);
	useEffect(() => {
		if (locked && !hidden) void unlock();
	}, [locked, hidden, unlock]);

	useEffect(() => {
		const opened = alerts.addListener("onOpen", (event) => {
			alerts.takeOpened();
			setAlert(event.alert);
		});
		return () => opened.remove();
	}, []);

	// The page goes back only while nothing of the app lies over it.
	const covered = locked || phone || alert !== null || trouble !== undefined;
	useEffect(() => {
		void alerts.watchBack();
		if (covered) return;
		const back = alerts.addListener("onBack", () => web.current?.injectJavaScript("history.back(); true;"));
		return () => back.remove();
	}, [covered]);

	const values = useMemo(
		() => buildMobileHostValues({ ...insets, bottom: keyboard ? 0 : insets.bottom }, width),
		[insets, keyboard, width],
	);
	const post = useCallback<Post>((path, body) => postFrom(path, body, (script) => web.current?.injectJavaScript(script)), []);
	const [route, setRoute] = useState("");
	const [kept] = useState(() => alerts.signIn());
	const beforeLoad = useMemo(() => [putBackScript(alerts.server, kept), buildBeforeContentLoadedScript(), WATCH_FIELD].join("\n"), [kept]);
	const copy = useRef(kept);
	useEffect(() => {
		if (signedOut) {
			// Ended or refused. Not when there was no copy to read: a locked phone gives none.
			if (copy.current !== null) alerts.keepSignIn(null);
			copy.current = null;
		} else if (route !== "")
			void ask(READ_SIGN_IN, (script) => web.current?.injectJavaScript(script)).then((reply) => {
				const signIn = signInOf(reply);
				if (signIn === undefined || signIn === copy.current) return;
				alerts.keepSignIn(signIn);
				copy.current = signIn;
			});
	}, [signedOut, route]);
	const [chat, setChat] = useState<string>();
	const [field, setField] = useState<number | null>(null);
	const fieldAt = useRef(0);
	if (field !== null) fieldAt.current = field;
	const [path = ""] = route.split("?", 1);
	useEffect(() => {
		let left = false;
		setChat(undefined);
		if (!signedOut && path !== "") void chatAt(path, post).then((found) => !left && setChat(found));
		return () => {
			left = true;
		};
	}, [path, signedOut, post]);
	const bridge = useRef<HostBridgeController>(null);
	bridge.current ??= new HostBridgeController(values, {
		sendToPage: (message) => web.current?.injectJavaScript(buildHostDispatchScript(message)),
		onStateChange: ({ covered, signedOut }) => {
			if (!covered) setReady(true);
			setSignedOut(signedOut);
		},
		onRoute: ({ key }) => setRoute(key),
		onReport: (why) => console.warn(`host bridge: ${why}`),
	});
	useEffect(() => void bridge.current?.sendValues(values), [values]);
	useEffect(() => {
		const shown = Keyboard.addListener("keyboardWillShow", () => setKeyboard(true));
		const gone = Keyboard.addListener("keyboardWillHide", () => setKeyboard(false));
		return () => {
			shown.remove();
			gone.remove();
		};
	}, []);

	const failed = useRef(false);
	const fail = (what: Trouble) => {
		failed.current = true;
		setTrouble(what);
	};
	useEffect(() => {
		if (trouble === undefined || hidden) return;
		const timer = setInterval(() => web.current?.reload(), RETRY_MS);
		return () => clearInterval(timer);
	}, [trouble, hidden]);

	const connect = async () => {
		const registration = await alerts.prepare("iPhone");
		if (registration === null) return "Not connected: Face ID didn't confirm it.";
		const { pushToken, ...body } = registration;
		if (pushToken === "") return "Not connected: Apple's push service didn't answer. Try again.";
		const { status, value } = await post("/x/ruddir.phone/register", body);
		if (status !== 200 || typeof value.device !== "string")
			return status === 404 ? "Not connected: this Pi doesn't have the phone plugin yet." : "Not connected: Pi didn't accept it. Try again.";
		await alerts.connected(value.device, pushToken);
		return undefined;
	};

	return (
		<View style={styles.fill}>
			<KeyboardAvoidingView behavior="padding" style={styles.fill} accessibilityElementsHidden={locked}>
				<WebView<object>
					ref={web}
					source={{ uri: url }}
					style={styles.web}
					injectedJavaScriptBeforeContentLoaded={beforeLoad}
					onMessage={({ nativeEvent }) => {
						const { url, data } = nativeEvent;
						if (!isPi(url) || takeReply(data)) return;
						const field = fieldIn(data);
						if (field === undefined) bridge.current?.handleRawMessage(data);
						else setField(field);
					}}
					onLoadStart={() => {
						failed.current = false;
						setField(null);
					}}
					onLoadEnd={() => {
						if (failed.current) return;
						setTrouble(undefined);
						setReady(true);
					}}
					onError={({ nativeEvent }) => fail(nativeEvent.code === NO_NETWORK ? "phone" : "pi")}
					onHttpError={({ nativeEvent }) => {
						if (nativeEvent.statusCode >= 500) fail("pi");
					}}
					renderError={() => <View />}
					// iOS drops a page's process when memory is short; the sign-in is on disk.
					onContentProcessDidTerminate={() => web.current?.reload()}
					onShouldStartLoadWithRequest={(request) => {
						if (request.isTopFrame === false || request.url === "about:blank" || isPi(request.url)) return true;
						openOutside(request.url);
						return false;
					}}
					onOpenWindow={({ nativeEvent }) => openOutside(nativeEvent.targetUrl)}
					// Pi's own live voice, in its page.
					mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
					allowsInlineMediaPlayback
					mediaPlaybackRequiresUserAction={false}
					keyboardDisplayRequiresUserAction={false}
					automaticallyAdjustContentInsets={false}
					contentInsetAdjustmentBehavior="never"
					bounces={false}
				/>
			</KeyboardAvoidingView>

			{!ready && trouble === undefined && (
				<View style={styles.cover}>
					<Text style={styles.text}>Opening Pi…</Text>
				</View>
			)}
			{trouble !== undefined && (
				<View style={styles.cover}>
					<Text accessibilityRole="header" style={styles.title}>{trouble === "phone" ? "This iPhone is offline" : "Pi can't be reached"}</Text>
					<Text style={styles.text}>
						{trouble === "phone"
							? "Pi opens again when the connection is back."
							: "This iPhone has a connection, but Pi doesn't answer. The app keeps trying."}
					</Text>
					<Button look="main" onPress={() => web.current?.reload()}>Try now</Button>
				</View>
			)}
			{ready && trouble === undefined && (signedOut || !offered) && (
				<View style={[styles.offer, { bottom: insets.bottom + 12 }]}>
					<Text style={styles.offerText}>{signedOut ? "Sign in with a device link" : "Get Pi's questions on this iPhone?"}</Text>
					<View style={styles.row}>
						{!signedOut && <Button onPress={() => setOffered(true)}>Not now</Button>}
						<Button look="main" onPress={() => setPhone(true)}>{signedOut ? "Paste link" : "Turn on"}</Button>
					</View>
				</View>
			)}
			{chat !== undefined && !covered && !hidden && !keyboard && (
				<Talk session={chat} post={post} offered={field !== null} bottom={height - fieldAt.current + TALK_ABOVE} />
			)}
			{phone && (
				<PhoneSheet
					signedOut={signedOut}
					connect={connect}
					onLink={(link) => {
						setReady(false);
						setUrl(link);
					}}
					onClose={() => {
						setPhone(false);
						setOffered(alerts.isConnected());
					}}
				/>
			)}
			{alert !== null && !locked && <QuestionSheet key={alert} alert={alert} onClose={() => setAlert(null)} />}

			{locked && (
				<View style={styles.cover} accessibilityViewIsModal>
					<Text accessibilityRole="header" style={styles.title}>Pi is locked</Text>
					<Text style={styles.text}>{noFaceID ? "Pi opens only with Face ID. Turn it on in iOS Settings." : "Face ID opens it."}</Text>
					<Button look="main" onPress={() => void (noFaceID ? Linking.openSettings() : unlock())}>
						{noFaceID ? "Open iOS Settings" : "Unlock"}
					</Button>
					<Button
						onPress={() => {
							setPhone(true);
							void unlock();
						}}
					>
						This iPhone
					</Button>
				</View>
			)}
			{hidden && !locked && <View style={styles.cover} />}
		</View>
	);
}

const styles = StyleSheet.create({
	fill: { flex: 1, backgroundColor: color.ground },
	web: { flex: 1, backgroundColor: color.ground },
	cover: { position: "absolute", inset: 0, backgroundColor: color.ground, justifyContent: "center", paddingHorizontal: 28, gap: 14 },
	title: { color: color.text, fontSize: 24, fontWeight: "700", textAlign: "center" },
	text: { color: color.quiet, fontSize: 16, lineHeight: 23, textAlign: "center" },
	offer: { position: "absolute", left: 12, right: 12, backgroundColor: color.raised, borderColor: color.line, borderWidth: 1, borderRadius: 16, padding: 14, gap: 12 },
	offerText: { color: color.text, fontSize: 16, fontWeight: "600" },
	row: { flexDirection: "row", gap: 10, justifyContent: "flex-end" },
});
