// What the phone and the server say to each other. The phone signs the exact text of `payload`; the server reads it only
// after the signature held.

import { arr, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";

export const PATHS = {
	register: "register",
	devices: "devices",
	revoke: "revoke",
	signed: "signed",
} as const;

export const TEXT_MAX = 4000;
const Key = str({ min: 40, max: 100 });
const Id = str({ min: 16, max: 80 });
/** Apple's device token, in hex. */
const PushToken = str({ max: 400 });

export const Signed = obj({ payload: str({ min: 2, max: 24_000 }), signature: str({ min: 60, max: 120 }) });

export const Registration = obj({
	do: oneOf("register"),
	/** The server's origin the phone means, so a registration for one Pi is none for another. */
	origin: str({ min: 8, max: 200 }),
	name: str({ min: 1, max: 80 }),
	/** Signs what an unlocked phone may do. */
	answerKey: Key,
	/** Signs approvals; the phone's hardware uses it only after Face ID. */
	faceKey: Key,
	/** Alerts are sealed to this. */
	sealKey: Key,
	pushToken: PushToken,
	/** Which of Apple's two push services made the token. */
	push: oneOf("sandbox", "production"),
	at: int(),
});
export const RegisterBody = obj({ payload: str({ min: 2, max: 4000 }), signature: str({ max: 120 }), faceSignature: str({ max: 120 }) });

/** Everything a registered phone says. `at` rises with each message, so none counts twice. */
export const Message = obj({
	do: oneOf("read", "answer", "waiting", "token", "leave"),
	device: Id,
	at: int(),
	/** The alert it is about (`read`, `answer`): it names one request, for this phone alone. */
	alert: opt(Id),
	/** `answer` to a question. */
	choice: opt(str({ min: 1, max: 400 })),
	text: opt(str({ min: 1, max: TEXT_MAX })),
	/** `answer` to an approval. */
	approved: opt(oneOf("yes", "no")),
	pushToken: opt(PushToken),
	push: opt(oneOf("sandbox", "production")),
});
export type Message = Static<typeof Message>;

export const RevokeBody = obj({ device: Id });

export const Answered = oneOf("answered", "elsewhere", "used");
/** `answered`: his answer counts. `elsewhere`: it was settled before. `used`: this alert already took another answer. */
export type Answered = Static<typeof Answered>;
export const Ids = arr(Id);
