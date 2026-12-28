// The registered phones and the alerts each was sent. The server's own: nothing here checks a caller.

import {
	and,
	arr,
	bool,
	eq,
	type FacetHost,
	int,
	lt,
	method,
	nul,
	obj,
	oneOf,
	PersonId,
	type PiRoamPrincipal,
	query,
	type RequestId,
	SignInId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { phonePlugin } from "./plugin.ts";

const RequestKey = str<RequestId>();
const Push = oneOf("sandbox", "production");

const deviceColumns = {
	device: str(),
	person: PersonId,
	/** The sign-in the phone registered with. The phone counts only as long as it: signing the phone out ends both. */
	signIn: SignInId,
	name: str(),
	answerKey: str(),
	faceKey: str(),
	sealKey: str(),
	/** "" when Apple says it is no longer one. */
	pushToken: str(),
	push: str<Static<typeof Push>>(),
	createdAt: int(),
	/** The time of the phone's latest message: only a later one counts. */
	lastAt: int(),
};
const Devices = phonePlugin.table("devices", { version: 1, columns: deviceColumns, key: ["device"] });
export const Device = obj(deviceColumns);
export type Device = Static<typeof Device>;

const alertColumns = {
	device: str(),
	request: RequestKey,
	/** Its random name, which only this phone gets. */
	alert: str(),
	/** How often sending it failed; -1 once Apple took it. */
	tries: int(),
	/** The hash of the one answer it took, "" before. */
	answer: str(),
	/** Whether the phone was told that it is over. */
	over: bool(),
	at: int(),
};
const Alerts = phonePlugin.table("alerts", { version: 1, columns: alertColumns, key: ["device", "request"] });
export const Alert = obj(alertColumns);
export type Alert = Static<typeof Alert>;

/** How long an alert is kept after it was sent. A request lives at most that long. */
const KEEP_MS = 180 * 24 * 60 * 60 * 1000;

export const PhoneStore = phonePlugin.local("store", {
	version: 1,
	params: {},
	members: {
		devices: arr(Device),
		alerts: arr(Alert),
		add: method(Device, nul()),
		/** Forgets a phone, its keys and its alerts. */
		remove: method(obj({ device: str() }), bool()),
		setPush: method(obj({ device: str(), pushToken: str(), push: Push }), nul()),
		/** Takes the phone's message of time `at`: false when it took one of that time or later before. */
		take: method(obj({ device: str(), at: int() }), bool()),
		/** Notes a new alert; the one there already when there is one. */
		plan: method(obj({ device: str(), request: RequestKey, alert: str(), at: int() }), Alert),
		/** The phone's alert of that name, also one that is over; none when it isn't this phone's. */
		find: method(obj({ device: str(), alert: str() }), arr(Alert)),
		sent: method(obj({ device: str(), request: RequestKey, tries: int() }), nul()),
		over: method(obj({ device: str(), request: RequestKey }), nul()),
		/** Gives the alert's one answer: false when it took another. The same answer again is true. */
		claim: method(obj({ device: str(), request: RequestKey, answer: str() }), bool()),
		/** The answer didn't get through to the request, so another may be given. */
		unclaim: method(obj({ device: str(), request: RequestKey, answer: str() }), nul()),
	},
});

/** More phones than one person has; more open alerts than a Pi holds. */
const DEVICES_MAX = 50;
const ALERTS_MAX = 5000;

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(PhoneStore, (_params, self) => {
		const devices = self.table(Devices);
		const alerts = self.table(Alerts);
		return {
			devices: self.derive([self.query(devices, query(Devices), DEVICES_MAX)], ([rows]) => [...rows]),
			alerts: self.derive(
				[self.query(alerts, query(Alerts).where((row) => eq(row.over, false)), ALERTS_MAX)],
				([rows]) => [...rows],
			),
			add: (row, ctx) =>
				self.tx(async (tx) => {
					// One registration for each sign-in: connecting the same phone again replaces the old one and its alerts.
					const old = await tx.page(devices, query(Devices).where((kept) => eq(kept.signIn, row.signIn)), DEVICES_MAX);
					for (const { device } of old.items) {
						tx.delete(devices, { device });
						tx.deleteWhere(alerts, (sent) => eq(sent.device, device));
					}
					tx.put(devices, row);
					return null;
				}, ctx),
			remove: ({ device }, ctx) =>
				self.tx(async (tx) => {
					const found = (await tx.get(devices, { device })) !== undefined;
					tx.delete(devices, { device });
					tx.deleteWhere(alerts, (row) => eq(row.device, device));
					return found;
				}, ctx),
			setPush: ({ device, pushToken, push }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(devices, { device })) !== undefined) tx.update(devices, { device }, { pushToken, push });
					return null;
				}, ctx),
			take: ({ device, at }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(devices, { device });
					if (row === undefined || at <= row.lastAt) return false;
					tx.update(devices, { device }, { lastAt: at });
					return true;
				}, ctx),
			plan: ({ device, request, alert, at }, ctx) =>
				self.tx(async (tx) => {
					const old = await tx.get(alerts, { device, request });
					if (old !== undefined) return old;
					const row = { device, request, alert, tries: 0, answer: "", over: false, at };
					tx.deleteWhere(alerts, (kept) => and(eq(kept.over, true), lt(kept.at, at - KEEP_MS)));
					tx.put(alerts, row);
					return row;
				}, ctx),
			find: ({ device, alert }, ctx) =>
				alerts
					.page(query(Alerts).where((row) => and(eq(row.device, device), eq(row.alert, alert))), 1, ctx)
					.then(({ items }) => items),
			sent: ({ device, request, tries }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(alerts, { device, request })) !== undefined) tx.update(alerts, { device, request }, { tries });
					return null;
				}, ctx),
			over: ({ device, request }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(alerts, { device, request })) !== undefined)
						tx.update(alerts, { device, request }, { over: true });
					return null;
				}, ctx),
			claim: ({ device, request, answer }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(alerts, { device, request });
					if (row === undefined) return false;
					if (row.answer !== "") return row.answer === answer;
					tx.update(alerts, { device, request }, { answer });
					return true;
				}, ctx),
			unclaim: ({ device, request, answer }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(alerts, { device, request });
					if (row?.answer === answer) tx.update(alerts, { device, request }, { answer: "" });
					return null;
				}, ctx),
		};
	});
}
