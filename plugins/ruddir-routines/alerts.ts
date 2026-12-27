import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type AlertConfig =
	| { kind: "pushover"; token: string; user: string }
	| { kind: "webhook"; url: string; headers?: Record<string, string> };

export function parseAlertConfig(raw: string): AlertConfig | null {
	try {
		const data = JSON.parse(raw) as Record<string, unknown>;
		if (
			data.kind === "pushover" &&
			typeof data.token === "string" &&
			data.token.trim().length > 0 &&
			typeof data.user === "string" &&
			data.user.trim().length > 0
		) {
			return { kind: "pushover", token: data.token.trim(), user: data.user.trim() };
		}
		if (data.kind === "webhook" && typeof data.url === "string" && /^https?:\/\//i.test(data.url.trim())) {
			const headers =
				data.headers && typeof data.headers === "object"
					? Object.fromEntries(
							Object.entries(data.headers as Record<string, unknown>)
								.filter(([, v]) => typeof v === "string")
								.map(([k, v]) => [k, String(v)]),
						)
					: undefined;
			return { kind: "webhook", url: data.url.trim(), ...(headers ? { headers } : {}) };
		}
		return null;
	} catch {
		return null;
	}
}

export function loadAlertConfig(filePath = join(homedir(), ".config", "pi", "ruddir-alert-webhook.json")): AlertConfig | null {
	try {
		if (!existsSync(filePath)) return null;
		return parseAlertConfig(readFileSync(filePath, "utf8"));
	} catch {
		return null;
	}
}

export async function sendRuddirAlert(title: string, message: string, priority: "normal" | "high" = "normal"): Promise<boolean> {
	const cfg = loadAlertConfig();
	if (!cfg) return false;
	try {
		if (cfg.kind === "pushover") {
			const body = new URLSearchParams({
				token: cfg.token,
				user: cfg.user,
				title: title.slice(0, 120),
				message: message.slice(0, 900),
				priority: priority === "high" ? "1" : "0",
			});
			const res = await fetch("https://api.pushover.net/1/messages.json", {
				method: "POST",
				body,
				signal: AbortSignal.timeout(8000),
			});
			return res.ok;
		}
		const res = await fetch(cfg.url, {
			method: "POST",
			headers: { "content-type": "application/json", ...(cfg.headers ?? {}) },
			body: JSON.stringify({ title, message, priority, at: new Date().toISOString() }),
			signal: AbortSignal.timeout(8000),
		});
		return res.ok;
	} catch {
		return false;
	}
}
