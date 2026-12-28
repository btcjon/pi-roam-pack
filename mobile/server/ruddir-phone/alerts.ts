// Which phone is told what, and when. Looks at what waits every few seconds, as nothing calls a server when a request is
// raised; with no phone registered it reads nothing.

import type { Ctx, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import type { Sender } from "./apple.ts";
import { alertWords, type Waiting } from "./cards.ts";
import { newId, seal } from "./crypto.ts";
import { type Hands, personOf, readWaiting } from "./desk.ts";
import type { Device } from "./store.ts";

/** How long a question waits before the phone rings: one he answers at his desk doesn't. */
export const GRACE_MS = 15_000;
/** How often a failing alert is tried. */
const TRIES_MAX = 5;

/** What goes to Apple for `waiting`: its words are sealed to the phone, and what isn't sealed says nothing. */
export function alertBody(waiting: Waiting, alert: string, device: Pick<Device, "device" | "sealKey">): object {
	const words = alertWords(waiting);
	return {
		aps: {
			// What shows if the phone can't open the seal.
			alert: { title: "Pi", body: "Something needs you." },
			sound: "default",
			"mutable-content": 1,
		},
		v: 1,
		alert,
		sealed: seal(JSON.stringify({ alert, device: device.device, ...words }), device.sealKey),
	};
}

export const overBody = (alert: string): object => ({ aps: { "content-available": 1 }, v: 1, over: alert });

/** Looks once: tells each phone what is new to it, and what is over. */
export async function lookOnce(hands: Hands, send: Sender, ctx: Ctx<PiRoamPrincipal>, grace = GRACE_MS): Promise<void> {
	const { store, signedIn, root, now } = hands;
	for (const device of store.devices.value) {
		const { device: id, push } = device;
		if (!signedIn(device.signIn)) {
			await store.remove({ device: id }, ctx);
			continue;
		}
		const waiting = await root(readWaiting, ctx, { principal: personOf(device) });
		const known = store.alerts.value.filter((row) => row.device === id);
		let token = device.pushToken;
		const tell = async (kind: "alert" | "background", alert: string, body: object) => {
			if (token === "") return "failed";
			const sent = await send({ token, push, kind, id: alert, body });
			if (sent === "gone") {
				token = "";
				await store.setPush({ device: id, pushToken: "", push }, ctx);
			}
			return sent;
		};
		for (const { alert, request, tries } of known) {
			if (waiting.some((row) => row.request === request)) continue;
			await store.over({ device: id, request }, ctx);
			if (tries === -1) await tell("background", alert, overBody(alert));
		}
		for (const one of waiting) {
			// What waited before the phone was connected is no news.
			if (one.raisedAt < device.createdAt || now() - one.raisedAt < grace) continue;
			const request = one.request as Parameters<typeof store.plan>[0]["request"];
			const row =
				known.find((old) => old.request === request) ??
				(await store.plan({ device: id, request, alert: newId(), at: now() }, ctx));
			if (row.tries === -1 || row.tries >= TRIES_MAX) continue;
			const sent = await tell("alert", row.alert, alertBody(one, row.alert, device));
			await store.sent({ device: id, request, tries: sent === "sent" ? -1 : row.tries + 1 }, ctx);
		}
	}
}
