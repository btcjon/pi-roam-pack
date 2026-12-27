// A real server with the studio, its keys in this process's environment and a media.env of the tests' own, a fake provider
// beside it, and what the tests ask of them.
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	until,
} from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import {
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { type StudioConfig, type StudioId, StudioKind } from "../contract.ts";
import { API_PATH, CAPI_KEY, PROVIDER_KEYS } from "../own.ts";
import { type FakeProvider, fakeProvider } from "./fake-provider.ts";

export const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The name of the fake service's key. */
export const FAKE_KEY = "STUDIO_OPENAI_COMPAT_KEY_FAKE";

/** The key the tests store; nothing but the fake provider may ever see it. */
export const KEY = "sk-test-5f0c9d2ab7";

export type Studio = {
	readonly t: TestServer;
	readonly fake: FakeProvider;
	readonly owner: PagePerson;
	readonly studio: StudioId;
	/** Puts key `name` into the server's environment (CAPI's into media.env), or takes it out, and has Studio look. */
	setKey(name: string, value: string | undefined): Promise<void>;
	/** Holds the studio as `person` for `use`. */
	as<T>(
		person: PagePerson,
		use: (studio: Reference<typeof StudioKind.contract>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	): Promise<T>;
	/** A request of the API as `person`. */
	api(
		person: PagePerson | undefined,
		method: string,
		path: string,
		body?: unknown,
		headers?: object,
	): Promise<Response>;
	/** The engine's process id now, `undefined` for none. */
	engine(): Promise<number | undefined>;
	close(): Promise<void>;
};

type Keys = { set(name: string, value: string | undefined): Promise<void> };

/** Starts one whose compatible service `fake` is the fake provider, its key stored unless `key` is `null`. */
export async function studioServer({
	key = KEY,
	video,
	prepare,
	plugins = [],
}: {
	readonly key?: string | null;
	readonly video?: Buffer;
	readonly prepare?: (t: TestServer) => Promise<void>;
	readonly plugins?: readonly string[];
} = {}): Promise<Studio> {
	const fake = await fakeProvider(0, video);
	const folder = await mkdtemp(join(tmpdir(), "studio-keys-"));
	const file = join(folder, "media.env");
	const before = new Map<string, string | undefined>();
	const setEnv = (name: string, value: string | undefined) => {
		if (!before.has(name)) before.set(name, process.env[name]);
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	};
	// Nothing of the machine's own reaches a test.
	for (const name of PROVIDER_KEYS) setEnv(name, undefined);
	setEnv("RUDDIR_STUDIO_SECRETS_FILE", file);
	setEnv("STUDIO_SUBSCRIPTIONS_AT", new URL(fake.base).origin);
	setEnv(FAKE_KEY, key ?? undefined);
	const keys: Keys = {
		set: async (name, value) => {
			if (name !== CAPI_KEY) return setEnv(name, value);
			await writeFile(file, value === undefined ? "" : `OTHER=1\nexport ${name}="${value}"\n`);
		},
	};
	const restore = () => {
		for (const [name, value] of before) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	};
	let t: TestServer;
	try {
		t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER, ...plugins] }, context);
	} catch (error) {
		restore();
		await Promise.all([fake.close(), rm(folder, { recursive: true, force: true })]);
		throw error;
	}
	// Whatever fails from here on, both servers close: one left open keeps the test's process alive for good.
	let closed: Promise<void> | undefined;
	const close = () => {
		closed ??= ended();
		return closed;
	};
	const ended = async () => {
		try {
			await t.close(context);
		} finally {
			restore();
			await Promise.all([fake.close(), rm(folder, { recursive: true, force: true })]);
		}
	};
	try {
		return await setUp(t, fake, keys, prepare, close);
	} catch (error) {
		await close();
		throw error;
	}
}

async function setUp(
	t: TestServer,
	fake: FakeProvider,
	keys: Keys,
	prepare: ((t: TestServer) => Promise<void>) | undefined,
	close: () => Promise<void>,
): Promise<Studio> {
	await prepare?.(t);
	const owner = await machineOwner(t, context);
	const studio = await t.host.root(async (ctx) => {
		const one = await ctx.get(OneThing, { kind: StudioKind.name });
		return (await until(one.thing, (id) => id !== "", within("the studio", ctx))) as StudioId;
	}, context);
	const as: Studio["as"] = async (person, use) => {
		const client = await t.client(person, context);
		try {
			return await client.root(
				async (ctx) => use(await ctx.get(StudioKind.contract, { workspace: PI_WORKSPACE, thing: studio }), ctx),
				context,
			);
		} finally {
			await client.close(context);
		}
	};
	const config: StudioConfig = {
		openrouterBaseURL: fake.base,
		channels: [{ id: "fake", label: "Fake", baseURL: fake.base, models: ["paint-1"] }],
	};
	await as(owner, async (ref, ctx) => {
		await ref.configure!({ patch: config }, ctx);
		await ref.lookAgain!({}, ctx);
	});
	return {
		t,
		fake,
		owner,
		studio,
		setKey: async (name, value) => {
			await keys.set(name, value);
			await as(owner, (ref, ctx) => ref.lookAgain!({}, ctx));
		},
		as,
		api: (person, method, path, body, headers = {}) =>
			fetch(`http://127.0.0.1:${t.port}${API_PATH}${path}`, {
				method,
				headers: {
					...(person === undefined ? {} : { authorization: `Bearer ${t.token(person)}` }),
					...(body === undefined || body instanceof Uint8Array ? {} : { "content-type": "application/json" }),
					...headers,
				},
				...(body === undefined ? {} : { body: body instanceof Uint8Array ? body : JSON.stringify(body) }),
			} as RequestInit),
		engine: () => engineOf(t.dataDir),
		close,
	};
}

/** The engine whose library is below `dataDir`, by its environment. */
export async function engineOf(dataDir: string): Promise<number | undefined> {
	for (const pid of await readdir("/proc")) {
		if (!/^\d+$/.test(pid)) continue;
		const environment = await readFile(`/proc/${pid}/environ`, "utf8").catch(() => "");
		if (!environment.includes(`STUDIO_ROOT=${dataDir}`)) continue;
		// A process it started inherits its environment: the engine is the one running the bundle.
		if ((await readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "")).includes("engine.generated.mjs"))
			return Number(pid);
	}
	return undefined;
}

/** `read` again until `good`, for what only the engine knows. */
export async function eventually<T>(read: () => Promise<T>, good: (value: T) => boolean, ms = 20_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const value = await read();
		if (good(value)) return value;
		if (Date.now() > end) throw new Error(`still ${JSON.stringify(value)} after ${ms} ms`);
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}
