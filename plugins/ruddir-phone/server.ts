import { basename } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
	arr,
	checkValue,
	contribute,
	type Ctx,
	defineFacet,
	type FacetHost,
	type JsonValue,
	type PiRoamPrincipal,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { callerKey, Http, type HttpResponse, OwnerAccess, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { lookOnce } from "./alerts.ts";
import { appleKey, appleSender, folderSender, type Sender } from "./apple.ts";
import { isSealKey, isSigned, newId } from "./crypto.ts";
import { CLOCK_MS, type Hands, hear } from "./desk.ts";
import { phonePlugin } from "./plugin.ts";
import { PhoneStore, serveStore } from "./store.ts";
import { PATHS, RegisterBody, Registration, RevokeBody } from "./wire.ts";

const EVERY_MS = 3000;
/** More sign-ins than one Pi has. One past them doesn't count, so its phone is refused, never let in. */
const SIGN_INS_MAX = 1000;
const BODY_MAX = 32 * 1024;
/** The Pi whose Inbox is yours. Every Pi on this machine loads your plugins: a trial or a restored copy must not ring your phone. */
const PI = "big";

/** Which sign-ins there are now: a phone counts only as long as the one it registered with. */
const LiveSignIns = phonePlugin.local("live-sign-ins", { version: 1, params: {}, members: { ids: arr(str()) } });

type Person = Extract<PiRoamPrincipal, { kind: "person" }>;
const answer = (status: number, value: JsonValue): HttpResponse => ({
	kind: "json",
	status,
	value,
	headers: { "Cache-Control": "no-store" },
});
const refused = answer(403, { error: "refused" });

/** The owner behind a signed-in page, with the sign-in it uses; undefined for anyone else. */
async function ownerOf(ctx: Ctx): Promise<(Person & { readonly signIn: string }) | undefined> {
	const principal = ctx.principal as PiRoamPrincipal | undefined;
	if (principal?.kind !== "person" || principal.signIn === undefined) return undefined;
	const access = await ctx.get(OwnerAccess, { callerKey: callerKey(principal) });
	try {
		return access.owner.value ? { ...principal, signIn: principal.signIn } : undefined;
	} finally {
		access.release();
	}
}

/** Reads a registration both keys signed, for this Pi, now. */
function registrationIn(body: JsonValue, origin: string, now: number): Static<typeof Registration> | undefined {
	if (checkValue(RegisterBody, body) !== undefined) return undefined;
	const { payload, signature, faceSignature } = body as Static<typeof RegisterBody>;
	let value: JsonValue;
	try {
		value = JSON.parse(payload);
	} catch {
		return undefined;
	}
	if (checkValue(Registration, value) !== undefined) return undefined;
	const wanted = value as Static<typeof Registration>;
	const holds =
		wanted.answerKey !== wanted.faceKey &&
		isSigned(payload, signature, wanted.answerKey) &&
		isSigned(payload, faceSignature, wanted.faceKey) &&
		isSealKey(wanted.sealKey) &&
		wanted.origin === origin &&
		Math.abs(wanted.at - now) <= CLOCK_MS;
	return holds ? wanted : undefined;
}

function serveRoutes(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, phonePlugin.id("routes"), (self) => {
		const store = self.get(PhoneStore, {});
		const live = self.get(LiveSignIns, {});
		const runtime = self.registry(ServerRuntime);
		const hands: Hands = {
			store,
			signedIn: (signIn) => live.ids.value.includes(signIn),
			root: (...args: Parameters<Hands["root"]>) => runtime.value.host.root(...args),
			now: Date.now,
		} as Hands;
		self.contribute(Http, {
			routes: {
				[`POST ${phonePlugin.route(PATHS.register)}`]: {
					handler: async (request, ctx) => {
						const owner = await ownerOf(ctx);
						if (owner === undefined) return refused;
						const wanted = registrationIn(await request.json(BODY_MAX), request.origin, Date.now());
						if (wanted === undefined) return answer(400, { error: "malformed" });
						const { name, answerKey, faceKey, sealKey, pushToken, push, at } = wanted;
						const now = Date.now();
						const device = newId();
						await store.add(
							{ device, person: owner.person, signIn: owner.signIn as never, name, answerKey, faceKey, sealKey, pushToken, push, createdAt: now, lastAt: at },
							ctx,
						);
						return answer(200, { device });
					},
				},
				[`GET ${phonePlugin.route(PATHS.devices)}`]: {
					handler: async (_request, ctx) => {
						const owner = await ownerOf(ctx);
						if (owner === undefined) return refused;
						return answer(200, {
							devices: store.devices.value
								.filter(({ person }) => person === owner.person)
								.map(({ device, name, createdAt, lastAt, pushToken }) => ({ device, name, createdAt, lastAt, alerts: pushToken !== "" })),
						});
					},
				},
				[`POST ${phonePlugin.route(PATHS.revoke)}`]: {
					handler: async (request, ctx) => {
						const owner = await ownerOf(ctx);
						if (owner === undefined) return refused;
						const body = await request.json(BODY_MAX);
						if (checkValue(RevokeBody, body) !== undefined) return answer(400, { error: "malformed" });
						const { device } = body as Static<typeof RevokeBody>;
						return answer(200, { removed: await store.remove({ device }, ctx) });
					},
				},
				// Public, as a phone answers from its lock screen without a page: the signature is the sign-in.
				[`POST ${phonePlugin.route(PATHS.signed)}`]: {
					public: true,
					handler: async (request, ctx) => {
						const { status, value } = await hear(await request.json(BODY_MAX), hands, ctx as Ctx<PiRoamPrincipal>);
						return answer(status, value);
					},
				},
			},
		});
		self.onLive(async (ctx) => {
			const { dataDir } = runtime.value;
			let send: Sender | undefined;
			// A test's Pi writes its alerts to a folder, at once. the main instance never does, whatever its environment says.
			const folder = basename(dataDir) === PI ? undefined : process.env.RUDDIR_PHONE_TEST_FOLDER;
			if (folder !== undefined) send = folderSender(folder);
			let keyAt = 0;
			while (!ctx.abortSignal?.aborted) {
				try {
					if (store.devices.value.length > 0) {
						// You may add the key later: looked for again every ten minutes.
						if (send === undefined && basename(dataDir) === PI && Date.now() - keyAt > 600_000) {
							keyAt = Date.now();
							const key = await appleKey();
							if (key !== undefined) send = appleSender(key);
						}
						if (send !== undefined) await lookOnce(hands, send, ctx as Ctx<PiRoamPrincipal>, folder === undefined ? undefined : 0);
					}
				} catch (error) {
					// Only the kind of error: its text may name a request.
					if (!ctx.abortSignal?.aborted) console.error(`ruddir.phone: could not look for questions (${(error as Error)?.name})`);
				}
				await delay(EVERY_MS, undefined, { signal: ctx.abortSignal }).catch(() => {});
			}
		});
	});
}

export default defineFacet((host) => {
	serveStore(host);
	host.serve(LiveSignIns, (_params, self) => {
		const rows = self.liveQuery(self.get(SignIns, {}).rows.all, {}, { first: SIGN_INS_MAX });
		return { ids: self.derive([rows], ([{ rows }]) => rows.map(({ signIn }) => signIn as string)) };
	});
	serveRoutes(host);
});
