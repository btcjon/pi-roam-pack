// A real Pi with this plugin beside `ruddir-inbox` and `ruddir-approvals`, and a phone made of plain node keys.

import {
	createDecipheriv,
	createPublicKey,
	diffieHellman,
	generateKeyPairSync,
	hkdfSync,
	type KeyObject,
	sign,
} from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type JsonValue,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type RequestId,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { SIGNED_PREFIX } from "../crypto.ts";

/** Where your live plugins are; read only, and found before a test moves HOME. */
export const LIVE = process.env.RUDDIR_PLUGINS ?? join(homedir(), ".config/pi/plugins");
const PHONE = fileURLToPath(new URL("..", import.meta.url));

export type Pi = Awaited<ReturnType<typeof startPi>>;

/** `more`: folders of other plugins to run beside them. */
export async function startPi(...more: string[]) {
	for (const name of ["ruddir-inbox", "ruddir-approvals"])
		if (!existsSync(join(LIVE, name))) throw new Error(`no ${name} in ${LIVE}`);
	const folder = await mkdtemp(join(tmpdir(), "ruddir-phone-"));
	const outbox = join(folder, "outbox");
	process.env.HOME = folder;
	process.env.XDG_CONFIG_HOME = join(folder, "config");
	process.env.RUDDIR_PHONE_TEST_FOLDER = outbox;
	const t: TestServer = await testServer(
		{ plugins: [PHONE, join(LIVE, "ruddir-inbox"), join(LIVE, "ruddir-approvals"), ...more, TEST_MODEL_PROVIDER] },
		context,
	);
	const owner: PagePerson = await machineOwner(t, context);
	const by = { kind: "person", person: owner.person } as const;
	const asServer = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => t.host.root(fn, context);
	const asOwner = async <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => {
		const client = await t.client(owner, context);
		try {
			return await client.root(fn, context);
		} finally {
			await client.close(context);
		}
	};
	const home: WorkspaceId = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const workspace = await things.pi({}, ctx);
		return (await makeWorkspace(things, Project, { workspace, name: "Home", input: { folder: ids.folder(folder) }, by }, ctx)).workspace;
	});
	async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		return ctx.get(AgentConversation, { session, conversation: main });
	}
	const origin = `http://127.0.0.1:${t.port}`;
	return {
		t,
		owner,
		folder,
		outbox,
		origin,
		asOwner,
		asServer,
		/** A session whose model gives `script`, one answer for each request, already started. */
		async running(...script: string[]): Promise<SessionId> {
			const provider = await testModelProvider(t, { workspace: home, by: owner, script }, context);
			const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
			const session = await asServer(async (ctx) => {
				const things = await ctx.get(Things, {});
				return sessionOf((await makeWorkspace(things, SessionWorkspace, { workspace: home, name: "S", input: { model }, by }, ctx)).workspace);
			});
			await asOwner(async (ctx) =>
				withTicks(await mainOf(session, ctx), "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx),
			);
			return session;
		},
		/** What the model has read once it said `words`, as text. */
		said: (session: SessionId, words: string) =>
			asOwner(async (ctx) => {
				const view = await until(
					withTicks(await mainOf(session, ctx), "read")!.view,
					(now) =>
						(now as ConversationView | null)?.entries.some(
							(entry) => entry.kind === "pi.assistant" && JSON.stringify(entry.model).includes(words),
						) ?? false,
					within(words, ctx),
				);
				return JSON.stringify((view as ConversationView).entries.map(({ model }) => model));
			}),
		waiting: () =>
			asOwner(async (ctx) => (await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 50 }, ctx)).rows),
		read: (request: RequestId) =>
			asOwner(async (ctx) => withTicks(await ctx.get(Request, { request }), "view")!.read({}, ctx)),
		/** Answers on Pi's own page. */
		answer: (request: RequestId, answer: JsonValue) =>
			asOwner(async (ctx) => (await ctx.get(Request, { request })).answer!({ answer }, ctx)),
		/** A real sign-in, as a device link makes one. */
		signIn: (person: PagePerson = owner) =>
			asServer(async (ctx) =>
				(await ctx.get(SignIns, {})).issue(
					{ person: person.person, name: person.name, provider: "link", subject: person.person, label: "iPhone", kind: "browser" },
					ctx,
				),
			),
		signOut: (signIn: string) =>
			asServer(async (ctx) => (await ctx.get(SignIns, {})).revoke({ person: owner.person, signIn: signIn as never }, ctx)),
		post: async (path: string, body: unknown, token?: string) => {
			const response = await fetch(`${origin}/x/ruddir.phone/${path}`, {
				method: "POST",
				headers: { "content-type": "application/json", ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) },
				body: JSON.stringify(body),
			});
			const text = await response.text();
			let value: Record<string, unknown> = {};
			try {
				value = JSON.parse(text);
			} catch {}
			return { status: response.status, value, text };
		},
		/** Everything sent to a phone so far, oldest first. */
		pushes: async () => {
			const names = await readdir(outbox).catch(() => []);
			return Promise.all(names.sort().map(async (name) => JSON.parse(await readFile(join(outbox, name), "utf8")) as Pushed));
		},
		stop: async () => {
			await t.close(context);
			await rm(folder, { recursive: true, force: true });
		},
	};
}

export interface Pushed {
	readonly token: string;
	readonly kind: "alert" | "background";
	readonly id: string;
	readonly body: { readonly aps: Record<string, unknown>; readonly sealed?: string; readonly over?: string };
}

const call = (tool: string, args: JsonValue) =>
	callAnswer("codemode", { code: `text(await tools.${tool}(${JSON.stringify(args)}))` });
export const ask = (question: string, choices?: string[], why = "") =>
	call("ruddir__inbox__feed__ask", { question, ...(choices ? { choices } : {}), ...(why ? { why } : {}) });
export const rule2 = (summary: string) =>
	call("ruddir__approvals__gate__ask", {
		category: "delete",
		summary,
		amountOrTarget: "old-backups",
		recommendation: "decline",
		recommendationNote: "Can't be undone",
		reversible: false,
	});

const raw = (key: KeyObject) => {
	const { x = "", y } = key.export({ format: "jwk" }) as { x?: string; y?: string };
	const parts = [x, ...(y === undefined ? [] : [y])].map((part) => Buffer.from(part, "base64url"));
	return Buffer.concat([...(y === undefined ? [] : [Buffer.from([4])]), ...parts]).toString("base64url");
};
export const signed = (payload: string, key: KeyObject) => sign("sha256", Buffer.from(SIGNED_PREFIX + payload), key).toString("base64url");

/** What the app's native part does, in node. */
export class Phone {
	readonly answerKey = generateKeyPairSync("ec", { namedCurve: "P-256" });
	readonly faceKey = generateKeyPairSync("ec", { namedCurve: "P-256" });
	readonly sealKey = generateKeyPairSync("x25519");
	readonly pushToken = Buffer.from(raw(this.sealKey.publicKey), "base64url").toString("hex");
	readonly pi: Pi;
	device = "";
	last = 0;
	constructor(pi: Pi) {
		this.pi = pi;
	}
	registration(change: Record<string, unknown> = {}, faceKey = this.faceKey.privateKey) {
		const payload = JSON.stringify({
			do: "register",
			origin: this.pi.origin,
			name: "Test iPhone",
			answerKey: raw(this.answerKey.publicKey),
			faceKey: raw(this.faceKey.publicKey),
			sealKey: raw(this.sealKey.publicKey),
			pushToken: this.pushToken,
			push: "sandbox",
			at: Date.now(),
			...change,
		});
		return { payload, signature: signed(payload, this.answerKey.privateKey), faceSignature: signed(payload, faceKey) };
	}
	async register(token: string) {
		const reply = await this.pi.post("register", this.registration(), token);
		this.device = String(reply.value.device ?? "");
		return reply;
	}
	message(fields: Record<string, unknown>, key: KeyObject = this.answerKey.privateKey) {
		this.last = Math.max(this.last + 1, Date.now());
		const payload = JSON.stringify({ device: this.device, at: this.last, ...fields });
		return { payload, signature: signed(payload, key) };
	}
	say(fields: Record<string, unknown>, key?: KeyObject) {
		return this.pi.post("signed", this.message(fields, key));
	}
	open(sealed: string) {
		const bytes = Buffer.from(sealed, "base64url");
		const from = createPublicKey({ format: "jwk", key: { kty: "OKP", crv: "X25519", x: bytes.subarray(0, 32).toString("base64url") } });
		const shared = diffieHellman({ privateKey: this.sealKey.privateKey, publicKey: from });
		const salt = Buffer.concat([bytes.subarray(0, 32), Buffer.from(raw(this.sealKey.publicKey), "base64url")]);
		const secret = Buffer.from(hkdfSync("sha256", shared, salt, "ruddir-phone/seal/1", 32));
		const decipher = createDecipheriv("chacha20-poly1305", secret, bytes.subarray(32, 44), { authTagLength: 16 });
		decipher.setAuthTag(bytes.subarray(-16));
		return JSON.parse(decipher.update(bytes.subarray(44, -16), undefined, "utf8") + decipher.final("utf8")) as Record<string, unknown>;
	}
	/** The alerts this phone got whose sealed words match, once there are `count`. */
	async alerts(count = 1): Promise<(Record<string, unknown> & { alert: string })[]> {
		for (let tries = 0; tries < 300; tries += 1) {
			const mine = (await this.pi.pushes()).filter(({ token, kind }) => token === this.pushToken && kind === "alert");
			if (mine.length >= count) return mine.map(({ body }) => this.open(body.sealed!) as Record<string, unknown> & { alert: string });
			await new Promise((wake) => setTimeout(wake, 100));
		}
		throw new Error("never: the phone's alert");
	}
}
