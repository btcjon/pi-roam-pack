// The one way in for a registered phone. Order matters: who signed, then whether it is new, then what the request itself
// allows, then the answer, once.

import {
	type Ctx,
	checkValue,
	isChordError,
	type JsonValue,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type RequestId,
	type RequestView,
	type Reference,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { cardOf, type Waiting } from "./cards.ts";
import { digest, isSigned } from "./crypto.ts";
import type { Alert, Device, PhoneStore } from "./store.ts";
import { type Answered, Message, Signed } from "./wire.ts";

/** How far the phone's clock may be off, and how long a message may be on its way. */
export const CLOCK_MS = 5 * 60_000;

/** What the desk needs of its host, so that it is the same in a test. */
export interface Hands {
	readonly store: Reference<typeof PhoneStore>;
	/** Whether sign-in `signIn` still counts. */
	readonly signedIn: (signIn: string) => boolean;
	readonly root: ServerRuntime["host"]["root"];
	readonly now: () => number;
}

export type Reply = { readonly status: number; readonly value: JsonValue };
/** Says nothing of why: to whoever holds no registered key, every refusal looks the same. */
const REFUSED: Reply = { status: 403, value: { error: "refused" } };
const no = (status: number, error: string): Reply => ({ status, value: { error } });

export const personOf = ({ person }: Device) => ({ kind: "person", person, name: "" }) as const;

/** The phone `body` is from and what it says; undefined when anything about it doesn't hold. */
async function opened(body: JsonValue, { store, signedIn, now }: Hands, ctx: Ctx<PiRoamPrincipal>) {
	if (checkValue(Signed, body) !== undefined) return undefined;
	const { payload, signature } = body as { payload: string; signature: string };
	let message: Message;
	try {
		const value: JsonValue = JSON.parse(payload);
		if (checkValue(Message, value) !== undefined) return undefined;
		message = value as Message;
	} catch {
		return undefined;
	}
	const device = store.devices.value.find((row) => row.device === message.device);
	if (device === undefined) return undefined;
	const face = isSigned(payload, signature, device.faceKey);
	if (!face && !isSigned(payload, signature, device.answerKey)) return undefined;
	if (!signedIn(device.signIn)) {
		await store.remove({ device: device.device }, ctx);
		return undefined;
	}
	if (Math.abs(message.at - now()) > CLOCK_MS) return "clock";
	if (!(await store.take({ device: device.device, at: message.at }, ctx))) return undefined;
	return { device, message, face };
}

/** Answers one message of a phone. */
export async function hear(body: JsonValue, hands: Hands, ctx: Ctx<PiRoamPrincipal>): Promise<Reply> {
	const heard = await opened(body, hands, ctx);
	if (heard === undefined) return REFUSED;
	if (heard === "clock") return no(409, "clock");
	const { device, message, face } = heard;
	const { store, root } = hands;
	const { device: id } = device;
	switch (message.do) {
		case "leave":
			await store.remove({ device: id }, ctx);
			return { status: 200, value: { ok: true } };
		case "token":
			if (message.pushToken === undefined || message.push === undefined) return no(400, "malformed");
			await store.setPush({ device: id, pushToken: message.pushToken, push: message.push }, ctx);
			return { status: 200, value: { ok: true } };
		case "waiting":
			return { status: 200, value: { alerts: store.alerts.value.filter((row) => row.device === id).map(({ alert }) => alert) } };
		case "read":
		case "answer": {
			const [alert] = message.alert === undefined ? [] : await store.find({ device: id, alert: message.alert }, ctx);
			if (alert === undefined) return no(410, "over");
			return root(
				(own) =>
					message.do === "read" ? readCard(alert, own) : give(alert, device, message, face, hands, own),
				ctx,
				{ principal: personOf(device) },
			);
		}
	}
}

async function viewOf(request: RequestId, ctx: Ctx<PiRoamPrincipal>): Promise<RequestView | undefined> {
	return withTicks(await ctx.get(Request, { request }), "view")?.read({}, ctx);
}
const isOpen = (view: RequestView) => view.available && view.outcome === null && view.canAnswer;
export const waitingOf = (view: Omit<Waiting, "secluded">, secluded: boolean): Waiting => ({
	request: view.request,
	type: view.type,
	input: view.input,
	description: view.description,
	why: view.why,
	secluded,
});

async function readCard({ request, alert }: Alert, ctx: Ctx<PiRoamPrincipal>): Promise<Reply> {
	const view = await viewOf(request, ctx);
	if (view === undefined || !isOpen(view)) return no(410, "over");
	const card = cardOf(waitingOf(view, true));
	return { status: 200, value: { alert, ...card, asker: view.asker, place: view.place } as unknown as JsonValue };
}

/** The answer in the request's own words; undefined when the message holds none that fits. */
function answerFor(kind: "question" | "approval" | "other", { choice, text, approved }: Message): JsonValue | undefined {
	const words = text?.trim() ? { text: text.trim() } : undefined;
	if (kind === "question")
		return approved !== undefined || (choice === undefined && words === undefined)
			? undefined
			: { ...(choice === undefined ? {} : { choice }), ...words };
	if (kind === "approval")
		return approved === undefined || choice !== undefined
			? undefined
			: { approved: approved === "yes", ...(words === undefined ? {} : { note: words.text.slice(0, 1000) }) };
	return undefined;
}

async function give(
	{ request }: Alert,
	{ device }: Device,
	message: Message,
	face: boolean,
	{ store }: Hands,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Reply> {
	const view = await viewOf(request, ctx);
	if (view === undefined) return no(410, "over");
	const card = cardOf(waitingOf(view, true));
	// What it takes is read from the request, never from what the phone says about it.
	if (card.level === "face" && !face) return no(403, "face");
	const answer = answerFor(card.kind, message);
	if (answer === undefined) return no(400, "malformed");
	const done = (how: Answered): Reply => ({ status: 200, value: { answered: how } });
	const mark = digest(JSON.stringify(answer));
	if (!isOpen(view)) return done(view.youAnswered && sameJson(view.yourAnswer, answer) ? "answered" : "elsewhere");
	if (!(await store.claim({ device, request, answer: mark }, ctx))) return done("used");
	const held = await ctx.get(Request, { request });
	if (held.answer === undefined) return done("elsewhere");
	try {
		await held.answer({ answer }, ctx);
	} catch (error) {
		// Someone was faster, or the answer didn't get there. The request itself knows; when even that fails, it may be tried again.
		const now = await viewOf(request, ctx).catch(() => undefined);
		if (now !== undefined && !isOpen(now)) return done(now.youAnswered && sameJson(now.yourAnswer, answer) ? "answered" : "elsewhere");
		await store.unclaim({ device, request, answer: mark }, ctx);
		return isChordError(error) && error.code === "invalid" ? no(400, "malformed") : no(503, "try again");
	}
	return done("answered");
}

const sameJson = (one: unknown, other: unknown) => {
	const sorted = (value: unknown) =>
		JSON.stringify(value, (_key, part) =>
			typeof part === "object" && part !== null && !Array.isArray(part)
				? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)))
				: part,
		);
	return sorted(one) === sorted(other);
};

/** The requests the owner can still answer, as `ctx` speaks for them. */
export async function readWaiting(ctx: Ctx<PiRoamPrincipal>): Promise<(Waiting & { readonly raisedAt: number })[]> {
	const inbox = await ctx.get(RequestInbox, {});
	const found: (Waiting & { readonly raisedAt: number })[] = [];
	for (let after: RequestId | undefined; ; ) {
		const { rows, next } = await inbox.actionablePage({ limit: 50, ...(after === undefined ? {} : { after }) }, ctx);
		for (const row of rows) {
			const from = row.conversation?.session;
			const secluded =
				from === undefined ||
				(await isSecluded(from, true, ctx).catch(() => true)) ||
				(await isSecluded(row.workspace, row.workspace === from, ctx).catch(() => true));
			found.push({ ...waitingOf(row, secluded), raisedAt: row.raisedAt });
		}
		if (next === undefined) return found;
		after = next;
	}
}

/** Whether `workspace` or a place above it is private. A chat's own flag doesn't count: Mia's is on. */
async function isSecluded(workspace: WorkspaceId, chat: boolean, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const infoOf = async (at: WorkspaceId) => {
		const held = await ctx.get(Workspace, { workspace: at });
		try {
			return held.info.value;
		} finally {
			held.release();
		}
	};
	const own = await infoOf(workspace);
	if (!own.present || (own.private && !chat)) return true;
	for (let at = own.parent; at !== null; ) {
		const info = await infoOf(at);
		if (!info.present || info.private) return true;
		at = info.parent;
	}
	return false;
}
