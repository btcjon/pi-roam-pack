// What a waiting request looks like on the phone, and what it takes to answer it there. Plain functions.

import type { JsonValue } from "@earendil-works/pi-roam/v1";

/** The request types the phone answers itself. Any other is shown in Pi's own page. */
export const ASK = "ruddir.inbox.ask";
export const RULE2 = "ruddir.approvals.rule2";
export const SEND = "ruddir.approvals.send";

/** `ask`: may be answered on the lock screen of an unlocked phone. `face`: only in the app, with the Face ID key. */
export type Level = "ask" | "face";

/** A request as this plugin reads it. */
export interface Waiting {
	readonly request: string;
	readonly type: string;
	readonly input: JsonValue;
	readonly description: string;
	readonly why: string;
	/** From a private place, or that can't be told: its words never go into an alert. */
	readonly secluded: boolean;
}

export interface Card {
	readonly level: Level;
	/** How it is answered: a choice and words, yes or no, or only in Pi's own page. */
	readonly kind: "question" | "approval" | "other";
	readonly title: string;
	readonly text: string;
	readonly facts: readonly { readonly label: string; readonly value: string }[];
	readonly choices: readonly string[];
}

/**
 * Words of Rule 2: sending, spending, deleting, publishing, access, restarts. An agent should use a Rule 2 card for
 * those; when it only asks a question about one, the question still takes Face ID. Too many matches cost the user a tap; a
 * missed one is a plain question, whose answer opens no gate by itself.
 */
const RULE2_WORDS =
	/\b(approv\w*|authori[sz]\w*|allow\w*|permi(?:t|ssion)\w*|grant\w*|send\w*|sent|e-?mail\w*|messag\w*|repl(?:y|ies)|post(?:s|ed|ing)?|publish\w*|deploy\w*|submit\w*|invit\w*|shar(?:e|es|ed|ing)|pay\w*|paid|buy\w*|bought|purchas\w*|order\w*|spend\w*|spent|charg\w*|refund\w*|transfer\w*|subscri\w*|cancel\w*|delet\w*|remov\w*|eras\w*|wip(?:e|es|ed|ing)|drop\w*|destroy\w*|overwrit\w*|reset\w*|revok\w*|access\w*|passwords?|passcodes?|credentials?|secrets?|tokens?|keys?|logins?|sign-?ins?|accounts?|restart\w*|reboot\w*|shut\w*|stop\w*|kill\w*|install\w*|merg\w*|releas\w*)\b|[$€£]\s?\d|\d\s?(?:[$€£]|dollars?|euros?|usd|eur)\b/iu;

export const soundsLikeRule2 = (text: string) => RULE2_WORDS.test(text);

const record = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const facts = (...rows: readonly (readonly [string, unknown])[]) =>
	rows.flatMap(([label, value]) => (text(value) === "" ? [] : [{ label, value: text(value) }]));

/** `waiting` as the phone shows it, whole: nothing is shortened here. */
export function cardOf({ type, input, description, why }: Waiting): Card {
	const fields = record(input);
	if (type === ASK) {
		const question = text(fields.question);
		const choices = list(fields.choices).map(text);
		return {
			level: soundsLikeRule2([question, why, ...choices].join("\n")) ? "face" : "ask",
			kind: "question",
			title: "Pi asks",
			text: question,
			facts: facts(["Why", why]),
			choices,
		};
	}
	if (type === RULE2)
		return {
			level: "face",
			kind: "approval",
			title: "Pi needs your approval",
			text: text(fields.summary),
			facts: facts(
				["Kind", fields.category],
				["Amount or recipient", fields.amountOrTarget],
				["Pi recommends", [text(fields.recommendation), text(fields.recommendationNote)].filter(Boolean).join(": ")],
				["Can be undone", fields.reversible === true ? "Yes" : "No"],
				["Details", fields.details],
				["Why", why],
			),
			choices: [],
		};
	if (type === SEND)
		return {
			level: "face",
			kind: "approval",
			title: "Pi wants to send this",
			text: description,
			facts: [
				...list(fields.sends).flatMap((send) => {
					const { service, action, to, text: words, cost, unsure } = record(send);
					return facts(
						["Service", service],
						["What", action],
						["To", list(to).map(text).join(", ")],
						["Cost", cost],
						["Text", words],
						["Pi isn't sure", unsure],
					);
				}),
				...facts(["Tool", fields.tool], ["The whole call", fields.call], ["Why", why]),
			],
			choices: [],
		};
	return { level: "face", kind: "other", title: "Something needs you", text: description, facts: [], choices: [] };
}

/** The most a sealed alert holds: Apple takes 4096 bytes in all, and sealing in base64 adds a third. */
const ALERT_BYTES = 2600;
const CHOICE_MAX = 60;
const CHOICES_MAX = 6;

/**
 * What the alert says, before it is sealed. Its buttons are there only when he can see the whole question and every
 * whole choice: otherwise it opens the app. An approval's words are never in it, and neither are a private place's.
 */
export type AlertWords =
	| { readonly level: "ask"; readonly text: string; readonly choices: readonly string[] }
	| { readonly level: "open"; readonly approval: boolean };

export function alertWords(waiting: Waiting): AlertWords {
	const card = cardOf(waiting);
	const open = { level: "open", approval: card.kind === "approval" } as const;
	if (card.level !== "ask" || waiting.secluded) return open;
	const words = { level: "ask", text: card.text, choices: card.choices } as const;
	const fits =
		card.choices.length <= CHOICES_MAX &&
		card.choices.every((choice) => choice.length <= CHOICE_MAX && !/[\r\n]/u.test(choice)) &&
		Buffer.byteLength(JSON.stringify(words)) <= ALERT_BYTES;
	return fits ? words : open;
}
