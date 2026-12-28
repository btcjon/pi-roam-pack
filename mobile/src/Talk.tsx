// The microphone button over an open chat: hold it and let go to send, or tap it, talk, and tap again.
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, PanResponder, StyleSheet, Text, View } from "react-native";
import { answerAfter, type Post, say, WORDS_MAX } from "./talk";
import { Button, color } from "./ui";
import { voice } from "./voice";

/** Shorter than this is a tap. */
const TAP_MS = 350;
/** Pulled up this far while holding, letting go drops the words. */
const DROP_AT = -70;

type Now =
	| { at: "rest" }
	| { at: "listening"; how: "hold" | "tap" }
	/** The microphone is closed and the last words come in. */
	| { at: "sending" }
	| { at: "waiting" }
	| { at: "reading" }
	/** Not sent: `words` are kept, so nothing has to be said twice. */
	| { at: "stopped"; says: string; words: string; settings?: boolean };

const REFUSED = {
	microphone: "The microphone is off for Ruddir Pi.",
	speech: "Speech recognition is off for Ruddir Pi.",
	language: "This iPhone can't recognize its language by itself yet. Turn on Dictation in iOS Settings, under General, Keyboard.",
	failed: "The microphone didn't start. Try again.",
} as const;

/** `offered`: whether the page's message field is there to stand over. Something over it for a moment ends no talk. */
export function Talk({ session, post, offered, bottom }: { session: string; post: Post; offered: boolean; bottom: number }) {
	const [now, setNow] = useState<Now>({ at: "rest" });
	const [words, setWords] = useState("");
	const [drops, setDrops] = useState(false);
	const [aloud, setAloud] = useState(voice.readsAloud());
	const live = useRef({ now, session, post, aloud });
	live.current = { now, session, post, aloud };
	/** Counts what `rest` ended: a start still on its way then goes no further. */
	const turn = useRef(0);
	const held = useRef(false);
	const pressedAt = useRef(0);
	const waiting = useRef<AbortController>(undefined);

	const go = useCallback((next: Now) => {
		live.current.now = next;
		setNow(next);
	}, []);
	const rest = useCallback(() => {
		turn.current += 1;
		waiting.current?.abort();
		void voice.cancel();
		void voice.hush();
		setWords("");
		setDrops(false);
		go({ at: "rest" });
	}, [go]);
	// Another chat, the lock or iOS's app switcher: nothing goes on listening or talking.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `session` is when, not what.
	useEffect(() => rest, [session, rest]);

	const send = useCallback(async (text: string) => {
		const { session, post } = live.current;
		if (text.trim() === "") return rest();
		const own = new AbortController();
		waiting.current?.abort();
		waiting.current = own;
		go({ at: "sending" });
		const at = await say(session, text, post);
		if (own.signal.aborted) return;
		if (at === undefined) return go({ at: "stopped", says: "Pi didn't confirm it. Look in the chat before you send it again.", words: text });
		setWords("");
		if (!live.current.aloud) return go({ at: "rest" });
		go({ at: "waiting" });
		const answer = await answerAfter(session, at, post, own.signal);
		if (own.signal.aborted) return;
		if (answer === undefined) return go({ at: "rest" });
		go({ at: "reading" });
		await voice.read(answer);
	}, [go, rest]);

	useEffect(() => {
		const heard = voice.addListener("onWords", ({ text }) => {
			setWords(text);
			if (text.length >= WORDS_MAX && live.current.now.at === "listening") {
				void voice.cancel();
				go({ at: "stopped", says: "That's as much as one message holds.", words: text.slice(0, WORDS_MAX) });
			}
		});
		const ended = voice.addListener("onEnd", ({ text, problem }) => {
			const { at } = live.current.now;
			if (at === "sending") return void send(text);
			if (at !== "listening") return;
			// It ended by itself: he decides about the words.
			if (text === "") return go({ at: "stopped", says: problem === "" ? "I heard nothing." : REFUSED.failed, words: "" });
			go({ at: "stopped", says: "The microphone stopped.", words: text });
		});
		const read = voice.addListener("onRead", () => {
			if (live.current.now.at === "reading") go({ at: "rest" });
		});
		return () => {
			heard.remove();
			ended.remove();
			read.remove();
		};
	}, [go, send]);

	const listen = useCallback(async (how: "hold" | "tap") => {
		waiting.current?.abort();
		setWords("");
		const own = turn.current;
		if (!voice.isAllowed()) {
			// iOS asks over the app, which ends a hold, and puts this button away: then the next tap starts it.
			const allowed = await voice.ask();
			if (own !== turn.current) return;
			if (allowed !== "yes") return go({ at: "stopped", says: REFUSED[allowed], words: "", settings: true });
			held.current = false;
			how = "tap";
		}
		go({ at: "listening", how });
		const started = await voice.start();
		if (own !== turn.current) return void voice.cancel();
		if (started !== "yes") go({ at: "stopped", says: REFUSED[started], words: "" });
	}, [go]);
	const finish = useCallback(() => {
		go({ at: "sending" });
		void voice.finish();
	}, [go]);

	const press = useRef(
		PanResponder.create({
			onStartShouldSetPanResponder: () => true,
			onPanResponderTerminationRequest: () => false,
			onPanResponderGrant: () => {
				held.current = true;
				pressedAt.current = Date.now();
				const { now } = live.current;
				if (now.at === "listening") return;
				if (now.at !== "sending") void listen("hold");
			},
			onPanResponderMove: (_event, { dy }) => setDrops(live.current.now.at === "listening" && held.current && dy < DROP_AT),
			onPanResponderRelease: (_event, { dy }) => {
				const { now } = live.current;
				if (!held.current || now.at !== "listening") return;
				held.current = false;
				setDrops(false);
				if (dy < DROP_AT) return rest();
				// A tap starts it, and the next one sends.
				if (now.how === "hold" && Date.now() - pressedAt.current < TAP_MS) return go({ at: "listening", how: "tap" });
				finish();
			},
			onPanResponderTerminate: () => {
				held.current = false;
				setDrops(false);
				if (live.current.now.at === "listening") rest();
			},
		}),
	).current;

	const listening = now.at === "listening";
	const switchAloud = () => {
		voice.setReadsAloud(!aloud);
		setAloud(!aloud);
	};
	if (!offered && now.at === "rest") return null;
	return (
		<View pointerEvents="box-none" style={[styles.place, { bottom }]}>
			{now.at !== "rest" && (
				<View style={styles.panel}>
					<Text accessibilityLiveRegion="polite" style={styles.says}>
						{listening
							? drops ? "Let go to drop it" : now.how === "hold" ? "Let go to send. Pull up to drop it." : "Listening. Tap the button to send."
							: now.at === "sending" ? "Sending…"
							: now.at === "waiting" ? "Sent. I read the answer to you when it's there."
							: now.at === "reading" ? "Reading the answer"
							: now.says}
					</Text>
					{(words !== "" || (now.at === "stopped" && now.words !== "")) && (
						<Text numberOfLines={8} ellipsizeMode="head" style={styles.words}>{now.at === "stopped" ? now.words : words}</Text>
					)}
					<View style={styles.row}>
						{!(now.at === "listening" && now.how === "hold") && now.at !== "sending" && (
							<Button onPress={rest}>{now.at === "reading" ? "Stop" : now.at === "listening" ? "Cancel" : "Close"}</Button>
						)}
						{now.at === "listening" && now.how === "tap" && (
							<Button onPress={switchAloud}>{aloud ? "Reads aloud: on" : "Reads aloud: off"}</Button>
						)}
						{now.at === "stopped" && now.words !== "" && <Button look="main" onPress={() => void send(now.words)}>Send</Button>}
						{now.at === "stopped" && now.settings && <Button look="main" onPress={() => void Linking.openSettings()}>Open iOS Settings</Button>}
					</View>
				</View>
			)}
			<View
				{...press.panHandlers}
				accessible
				accessibilityRole="button"
				accessibilityLabel={listening ? "Send what you said" : "Talk to this chat"}
				accessibilityHint={listening ? undefined : "Hold and let go to send, or tap, talk and tap again"}
				accessibilityActions={[{ name: "activate" }]}
				onAccessibilityAction={() => (live.current.now.at === "listening" ? finish() : void listen("tap"))}
				style={[styles.button, listening && styles.live, drops && styles.drop]}
			>
				<Microphone tint={listening ? color.ground : color.accent} />
			</View>
		</View>
	);
}

function Microphone({ tint }: { tint: string }) {
	return (
		<View pointerEvents="none" style={styles.glyph}>
			<View style={[styles.capsule, { backgroundColor: tint }]} />
			<View style={[styles.cup, { borderColor: tint }]} />
			<View style={[styles.stem, { backgroundColor: tint }]} />
		</View>
	);
}

const styles = StyleSheet.create({
	place: { position: "absolute", left: 12, right: 12, alignItems: "flex-end", gap: 10 },
	panel: { alignSelf: "stretch", backgroundColor: color.raised, borderColor: color.line, borderWidth: 1, borderRadius: 16, padding: 14, gap: 12 },
	says: { color: color.quiet, fontSize: 15, lineHeight: 21 },
	words: { color: color.text, fontSize: 19, lineHeight: 26, fontWeight: "600" },
	row: { flexDirection: "row", flexWrap: "wrap", gap: 10, justifyContent: "flex-end" },
	button: { width: 60, height: 60, borderRadius: 30, alignItems: "center", justifyContent: "center", backgroundColor: color.raised, borderWidth: 1, borderColor: color.line },
	live: { backgroundColor: color.accent, borderColor: color.accent, transform: [{ scale: 1.12 }] },
	drop: { backgroundColor: color.danger, borderColor: color.danger },
	glyph: { alignItems: "center", width: 24, height: 28 },
	capsule: { width: 10, height: 17, borderRadius: 5 },
	cup: { position: "absolute", top: 8, width: 18, height: 13, borderWidth: 2, borderTopWidth: 0, borderBottomLeftRadius: 9, borderBottomRightRadius: 9 },
	stem: { position: "absolute", top: 21, width: 2, height: 6 },
});
