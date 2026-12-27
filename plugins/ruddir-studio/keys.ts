// Studio's keys, on the server only: CAPI's from the machine's media secrets, the services' own from the server's
// environment. A value leaves this module for the engine's request at hand and nowhere else; the page sees names.
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { CAPI_KEY, CHANNEL_KEY_PREFIX, PROVIDER_KEYS } from "./own.ts";

/** Where the machine keeps CAPI's key; `RUDDIR_STUDIO_SECRETS_FILE` names another file (tests). */
const secretsFile = (): string =>
	process.env.RUDDIR_STUDIO_SECRETS_FILE ?? join(homedir(), ".config", "rig", "secrets", "media.env");

/** The value of `name` in an env file's text: the last one said, its quotes off. */
export function valueIn(text: string, name: string): string | undefined {
	let found: string | undefined;
	for (const line of text.split(/\r?\n/)) {
		const said = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
		if (said?.[1] !== name) continue;
		const value = said[2]!.replace(/^(["'])(.*)\1$/, "$2");
		found = value === "" ? undefined : value;
	}
	return found;
}

/** Whether Studio may ask for `name` at all: a provider's key or one of an OpenAI-compatible service. */
const isStudios = (name: string): boolean =>
	(PROVIDER_KEYS as readonly string[]).includes(name) || name.startsWith(CHANNEL_KEY_PREFIX);

/** The keys there are, read once and again when asked to look. */
export class ServerKeys {
	#capi: Promise<string | undefined> | undefined;

	/** Forgets what was read: the next question reads the file again. */
	lookAgain(): void {
		this.#capi = undefined;
	}

	/** The value of `name`, `undefined` for none. */
	async value(name: string): Promise<string | undefined> {
		if (!isStudios(name)) return undefined;
		const own = process.env[name]?.trim() || undefined;
		if (name !== CAPI_KEY) return own;
		this.#capi ??= readFile(secretsFile(), "utf8").then(
			(text) => valueIn(text, CAPI_KEY),
			() => undefined,
		);
		return (await this.#capi) ?? own;
	}

	/** The names of the keys there are. */
	async names(): Promise<readonly string[]> {
		const asked = [
			...PROVIDER_KEYS,
			...Object.keys(process.env).filter((name) => name.startsWith(CHANNEL_KEY_PREFIX)),
		];
		const found = await Promise.all(asked.map(async (name) => ((await this.value(name)) === undefined ? [] : [name])));
		return found.flat();
	}
}
