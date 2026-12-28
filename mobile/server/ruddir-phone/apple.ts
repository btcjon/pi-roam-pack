// Apple's push service: the one way an alert reaches a locked iPhone. Without your APNs key it stays off.

import { execFile } from "node:child_process";
import { createPrivateKey, type KeyObject, randomUUID, sign } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { type ClientHttp2Session, connect } from "node:http2";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

export const BUNDLE_ID = "com.example.pi-roam";

export interface Push {
	readonly token: string;
	readonly push: "sandbox" | "production";
	/** An alert he sees, or a silent note that one is over. */
	readonly kind: "alert" | "background";
	/** Alerts of one id replace each other. */
	readonly id: string;
	readonly body: object;
}
/** `gone`: the token is none any more, so the phone needs a new one. */
export type Sent = "sent" | "gone" | "failed";
export type Sender = (push: Push) => Promise<Sent>;

export interface AppleKey {
	readonly key: KeyObject;
	readonly keyId: string;
	readonly team: string;
}

const run = promisify(execFile);
const NAMES = ["RUDDIR_APNS_PRIVATE_KEY", "RUDDIR_APNS_KEY_ID", "RUDDIR_APNS_TEAM_ID"] as const;

/** Apple's key file as it stands in a line of an env file: its line ends written as `\\n`. */
export const privateKeyIn = (text: string): KeyObject => createPrivateKey(text.replaceAll("\\n", "\n"));

/** The key from its own fnox file, which Pi's Secrets don't show to other agents; undefined while it isn't there. */
export async function appleKey(): Promise<AppleKey | undefined> {
	const config = join(homedir(), ".config/fnox/ruddir-phone.toml");
	const names = await readFile(config, "utf8").catch(() => "");
	if (!NAMES.every((name) => names.includes(name))) return undefined;
	const args = "--non-interactive --no-daemon --no-color --no-defaults --if-missing error -c".split(" ");
	const options = { cwd: join(homedir(), ".config/fnox"), env: { HOME: homedir() }, timeout: 10_000 };
	const get = async (name: string) =>
		(await run(join(homedir(), ".local/bin/fnox"), [...args, config, "get", name], options)).stdout.trim();
	try {
		const [pem = "", keyId = "", team = ""] = await Promise.all(NAMES.map(get));
		return { key: privateKeyIn(pem), keyId, team };
	} catch {
		// The error may name what it read, so it isn't passed on.
		console.error("ruddir.phone: the Apple push key could not be read");
		return undefined;
	}
}

/** Apple takes one signed token for 20 to 60 minutes. */
const TOKEN_MS = 45 * 60_000;

export function appleToken({ key, keyId, team }: AppleKey, now: number): string {
	const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
	const text = `${part({ alg: "ES256", kid: keyId })}.${part({ iss: team, iat: Math.floor(now / 1000) })}`;
	return `${text}.${sign("sha256", Buffer.from(text), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

const HOSTS = { sandbox: "https://api.sandbox.push.apple.com", production: "https://api.push.apple.com" };

/** Sends over HTTP/2, one connection for each push so none is left open. `hosts` is a test's stand-in. */
export function appleSender(key: AppleKey, hosts = HOSTS): Sender {
	let bearer = { token: "", at: 0 };
	return async ({ token, push, kind, id, body }) => {
		// The token goes into the path: never anything but hex.
		if (!/^[0-9a-f]{32,400}$/iu.test(token)) return "gone";
		const now = Date.now();
		if (now - bearer.at > TOKEN_MS) bearer = { token: appleToken(key, now), at: now };
		let session: ClientHttp2Session | undefined;
		try {
			const { status, reason } = await new Promise<{ status: number; reason: string }>((resolve, reject) => {
				session = connect(hosts[push]);
				session.on("error", reject);
				session.setTimeout(15_000, () => reject(new Error("timeout")));
				const request = session.request({
					":method": "POST",
					":path": `/3/device/${token}`,
					authorization: `bearer ${bearer.token}`,
					"apns-topic": BUNDLE_ID,
					"apns-push-type": kind,
					"apns-priority": kind === "alert" ? "10" : "5",
					"apns-expiration": String(Math.floor(now / 1000) + 24 * 60 * 60),
					"apns-id": randomUUID(),
					...(kind === "alert" ? { "apns-collapse-id": id } : {}),
				});
				let status = 0;
				let text = "";
				request.on("response", (headers) => {
					status = Number(headers[":status"]);
				});
				request.setEncoding("utf8");
				request.on("data", (chunk: string) => {
					text += chunk.slice(0, 1000);
				});
				request.on("error", reject);
				request.on("end", () => resolve({ status, reason: /"reason"\s*:\s*"(\w+)"/u.exec(text)?.[1] ?? "" }));
				request.end(JSON.stringify(body));
			});
			if (status === 200) return "sent";
			if (status === 410 || reason === "BadDeviceToken" || reason === "DeviceTokenNotForTopic") return "gone";
			// A refused key: the next try signs a new token.
			if (status === 403) bearer = { token: "", at: 0 };
			console.error(`ruddir.phone: Apple refused an alert (${status} ${reason})`);
			return "failed";
		} catch {
			console.error("ruddir.phone: Apple's push service didn't answer");
			return "failed";
		} finally {
			session?.destroy();
		}
	};
}

/** For tests: writes each push as a file in `folder`, which a script hands to a simulator. */
export function folderSender(folder: string): Sender {
	let count = 0;
	return async ({ token, kind, id, body }) => {
		await mkdir(folder, { recursive: true });
		count += 1;
		await writeFile(join(folder, `${Date.now()}-${count}.json`), JSON.stringify({ token, kind, id, body }), { mode: 0o600 });
		return "sent";
	};
}
