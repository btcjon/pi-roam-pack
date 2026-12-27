// Tells Owner's phone (Pushover) that an approval or a question waits in his Inbox. Outages are the watchdog's
// (`~/.config/pi/proactivity/phone.mjs`), which reads the same key; neither sends what the other does.
//
// It doesn't use the plugin's session triggers: their text is the chat's, and this one is read on a locked screen.

import { execFile } from "node:child_process";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import {
	type Ctx,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	RequestInbox,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import type { NotifyQuietHours } from "./contract.ts";
import { checkMacActivity, type MacActivityCheck } from "./mac-activity.ts";
import { notifyPlugin } from "./plugin.ts";
import { isQuietNow } from "./policy.ts";

const CONFIG = join(homedir(), ".config");
const NAMES = ["PUSHOVER_APP_TOKEN", "PUSHOVER_USER_KEY"] as const;
const run = promisify(execFile);
/** The watchdog's settings: one pair of quiet hours for the phone. */
const WATCHDOG = join(CONFIG, "pi/proactivity/proactivity.json");
/** The Pi whose Inbox is Owner's. Every Pi on this machine loads this plugin: tests and trials must not reach his phone. */
const PI = "big";
const EVERY_MS = 30_000;
/** How long a request waits before the phone says so: one he answers at his desk doesn't. */
const GRACE_MS = 60_000;
/** The least time between two messages; what comes meanwhile goes into the next. */
const GAP_MS = 5 * 60_000;

/** A request waiting for the owner. `secluded`: it comes from a private place, or that can't be told. */
export interface Waiting {
	readonly request: string;
	readonly raisedAt: number;
	readonly secluded: boolean;
}
/** The waiting requests he knows of, and when the last message went. */
export interface Told {
	readonly requests: readonly string[];
	readonly at: number;
}
export interface PushoverKey {
	readonly token: string;
	readonly user: string;
}

/**
 * What to say about `waiting`, "" for nothing, and what is told once it is said. `told` undefined is the first look:
 * what waits then is no news. Each request is told once.
 */
export function planAttention(told: Told | undefined, waiting: readonly Waiting[], now: number, quiet: boolean) {
	if (told === undefined) return { message: "", next: { requests: waiting.map(({ request }) => request), at: 0 } };
	const known = waiting.filter(({ request }) => told.requests.includes(request)).map(({ request }) => request);
	const fresh = waiting.filter(({ request, raisedAt }) => !known.includes(request) && now - raisedAt >= GRACE_MS);
	if (fresh.length === 0 || quiet || now - told.at < GAP_MS)
		return { message: "", next: { requests: known, at: told.at } };
	return {
		message: fresh.some(({ secluded }) => secluded)
			? "Something needs you."
			: "An approval or question is waiting for you in Pi Roam.",
		next: { requests: [...known, ...fresh.map(({ request }) => request)], at: now },
	};
}

/** Whether `workspace` or a place above it is private. The chat's own flag doesn't count: Mia's is on. */
async function isSecluded(workspace: WorkspaceId, chat: boolean, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	let own = chat;
	for (let at: WorkspaceId | null = workspace; at !== null; own = false) {
		const held = await ctx.get(Workspace, { workspace: at });
		try {
			const info = held.info.value;
			if (!info.present || (info.private && !own)) return true;
			at = info.parent;
		} finally {
			held.release();
		}
	}
	return false;
}

/** The requests the owner, whom `ctx` speaks for, can still answer. */
export async function readWaiting(ctx: Ctx<PiRoamPrincipal>): Promise<Waiting[]> {
	const inbox = await ctx.get(RequestInbox, {});
	try {
		const { rows } = await inbox.actionablePage({ limit: 100 }, ctx);
		return await Promise.all(
			rows.map(async ({ request, raisedAt, workspace, conversation }) => ({
				request,
				raisedAt,
				secluded:
					conversation === undefined ||
					(await isSecluded(conversation.session, true, ctx).catch(() => true)) ||
					(await isSecluded(workspace, workspace === conversation.session, ctx).catch(() => true)),
			})),
		);
	} finally {
		inbox.release();
	}
}

async function readJson<T>(file: string): Promise<T | undefined> {
	try {
		return JSON.parse(await readFile(file, "utf8")) as T;
	} catch {
		return undefined;
	}
}

const textOf = (file: string) => readFile(file, "utf8").catch(() => undefined);

/** Where the key may be: Pi's Secrets (fnox, encrypted), else a file only this user can read. */
export const PLACES = {
	config: join(CONFIG, "fnox/config.toml"),
	fnox: join(homedir(), ".local/bin/fnox"),
	file: join(CONFIG, "rig/secrets/pushover.env"),
};

/** The key's places as they are now: whether there seems to be a key, which decrypts nothing, and the key itself. */
export function pushoverKey({ config, fnox, file } = PLACES) {
	const inStore = async () => {
		const text = await textOf(config);
		return text !== undefined && NAMES.every((name) => text.includes(name));
	};
	return {
		there: async () => (await inStore()) || (await textOf(file)) !== undefined,
		read: async (): Promise<PushoverKey | undefined> => {
			if (await inStore()) {
				const args = `--non-interactive --no-daemon --no-color -P pi-roam --no-defaults --if-missing error -c`.split(" ");
				const options = { cwd: dirname(config), env: { HOME: homedir() }, timeout: 10_000 };
				const get = async (name: string) => (await run(fnox, [...args, config, "get", name], options)).stdout.trim();
				// fnox's error isn't passed on; the file may still have the key.
				const [token, user] = await Promise.all(NAMES.map(get)).catch(() => []);
				if (isKey(token) && isKey(user)) return { token, user };
			}
			const text = await textOf(file);
			if (text === undefined || ((await stat(file)).mode & 0o077) !== 0) return undefined;
			const [token, user] = NAMES.map(
				(name) => new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*["']?([^"'\\s]*)["']?\\s*$`, "m").exec(text)?.[1],
			);
			return isKey(token) && isKey(user) ? { token, user } : undefined;
		},
	};
}

/** Whether `value` looks like a token or user key of Pushover's. */
const isKey = (value: string | undefined): value is string => /^[A-Za-z0-9]{30}$/.test(value ?? "");

/** Whether Pushover accepted `message`. */
async function push({ token, user }: PushoverKey, message: string): Promise<boolean> {
	try {
		const response = await fetch("https://api.pushover.net/1/messages.json", {
			method: "POST",
			body: new URLSearchParams({ token, user, title: "Pi Roam", message }),
			signal: AbortSignal.timeout(10_000),
		});
		return response.ok && ((await response.json()) as { status?: number }).status === 1;
	} catch {
		return false;
	}
}

/** Looks once: tells what is new and keeps what was told in `file`. Without a key nothing is told or kept. */
export async function lookOnce(
	file: string,
	read: () => Promise<Waiting[]>,
	{ now = Date.now(), key = pushoverKey(), send = push, quiet, checkMac = checkMacActivity }: {
		now?: number;
		key?: ReturnType<typeof pushoverKey>;
		send?: typeof push;
		quiet?: boolean;
		checkMac?: MacActivityCheck;
	} = {},
): Promise<void> {
	if (!(await key.there())) return;
	const hours = (await readJson<{ quietHours?: NotifyQuietHours }>(WATCHDOG))?.quietHours;
	const told = await readJson<Told>(file);
	const { message, next } = planAttention(
		told,
		await read(),
		now,
		quiet ?? (hours !== undefined && isQuietNow(now, hours)),
	);
	// Not accepted or operator active at Mac: nothing is kept, so the next look tries again.
	if (message !== "") {
		const mac = await checkMac();
		if (mac.suppressed) {
			console.info(
				"rcarmo.notify:",
				JSON.stringify({ suppressed: true, reason: mac.reason ?? "active_at_mac", idleSeconds: mac.idleSeconds }),
			);
			return;
		}
		const pushover = await key.read();
		if (pushover === undefined || !(await send(pushover, message))) return;
	}
	if (JSON.stringify(next) === JSON.stringify(told)) return;
	await mkdir(dirname(file), { recursive: true });
	await writeFile(`${file}.tmp`, JSON.stringify(next), { mode: 0o600 });
	await rename(`${file}.tmp`, file);
}

export function serveAttention(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, notifyPlugin.id("attention"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const things = self.get(Things, {});
		self.onLive(async (ctx) => {
			const { dataDir, host: server } = runtime.value;
			if (basename(dataDir) !== PI) return;
			while (!ctx.abortSignal?.aborted) {
				try {
					const principal = { kind: "person", person: await things.owner({}, ctx), name: "" } as const;
					await lookOnce(join(dataDir, "notify", "attention.json"), () => server.root(readWaiting, ctx, { principal }));
				} catch (error) {
					if (!ctx.abortSignal?.aborted) console.error("rcarmo.notify: could not look for waiting requests", error);
				}
				await delay(EVERY_MS, undefined, { signal: ctx.abortSignal }).catch(() => {});
			}
		});
	});
}
