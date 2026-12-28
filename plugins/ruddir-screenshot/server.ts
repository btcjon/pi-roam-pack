// Server facet for `ruddir.screenshot`:
// - Ensures `~/.config/pi/zight-to-pi.token` exists (0600, 32-byte hex, never printed).
// - Accepts `POST /x/ruddir.screenshot/stage` authenticated by `X-Zight-Token` (timingSafeEqual).
// - Broadcasts the latest staged screenshot packet live to signed-in Pi Roam web clients.

import { homedir } from "node:os";
import { join } from "node:path";
import {
	allow,
	constant,
	contribute,
	defineFacet,
	deny,
	type FacetHost,
	isChordError,
	type JsonValue,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { Http, type HttpRequest, type HttpResponse } from "@earendil-works/pi-roam/v1/server";
import { ensureTokenFile, verifyZightToken } from "./auth.ts";
import {
	SCREENSHOT_MAX_BYTES,
	STAGE_ROUTE,
	StagedFeed,
	type StagedScreenshot,
	TOKEN_HEADER,
} from "./contract.ts";

const TOKEN_FILE = join(homedir(), ".config", "pi", "zight-to-pi.token");
import { parseStagePayload } from "./helpers.ts";
import { screenshotPlugin } from "./plugin.ts";

const NO_STORE = { "Cache-Control": "no-store" };

function json(status: number, value: JsonValue): HttpResponse {
	return { kind: "json", status, value, headers: NO_STORE };
}

function headerValue(headers: HttpRequest["headers"], name: string): string | undefined {
	if (typeof (headers as Headers).get === "function") {
		return (headers as Headers).get(name) ?? undefined;
	}
	const rec = headers as unknown as Record<string, string | readonly string[] | undefined>;
	const target = name.toLowerCase();
	for (const [k, v] of Object.entries(rec)) {
		if (k.toLowerCase() !== target) continue;
		if (Array.isArray(v)) return v[0];
		return typeof v === "string" ? v : undefined;
	}
	return undefined;
}

/** Read raw request body with a strict byte limit. Returns `undefined` if it exceeds `maxBytes`. */
async function readBodyCapped(request: HttpRequest, maxBytes: number): Promise<Buffer | undefined> {
	const chunks: Uint8Array[] = [];
	let total = 0;
	for await (const chunk of request.body(maxBytes)) {
		total += chunk.byteLength;
		if (total > maxBytes) return undefined;
		chunks.push(chunk);
	}
	return Buffer.concat(chunks, total);
}

export default defineFacet((host: FacetHost<PiRoamPrincipal>) => {
	const token = ensureTokenFile(TOKEN_FILE);
	let seq = 0;
	let latest: StagedScreenshot | null = null;
	const hearers = new Set<(next: StagedScreenshot | null) => void>();

	const publish = (next: StagedScreenshot) => {
		latest = next;
		for (const tell of hearers) {
			try {
				tell(next);
			} catch (error) {
				if (!isChordError(error, "released")) throw error;
			}
		}
	};

	host.serve(
		StagedFeed,
		(_params, _principal, _admitted, self) => {
			const cell = self.writable<StagedScreenshot | null>(latest);
			self.open(
				async () => {
					cell.set(latest);
					const hearer = (next: StagedScreenshot | null) => {
						try {
							cell.set(next);
						} catch (error) {
							if (!isChordError(error, "released")) throw error;
						}
					};
					hearers.add(hearer);
					return hearer;
				},
				(hearer) => {
					hearers.delete(hearer);
				},
			);
			return {
				latest: cell,
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "person"
						? allow({ granted: ["read"] })
						: deny("ruddir.screenshot: signed-in persons only"),
				),
		},
	);

	contribute(host, screenshotPlugin.id("http"), (self) => {
		self.contribute(Http, {
			routes: {
				[`POST ${STAGE_ROUTE}`]: {
					// Public only to bypass Pi session cookies; strictly gated by X-Zight-Token (timingSafeEqual).
					public: true,
					crossSite: false,
					handler: async (request: HttpRequest): Promise<HttpResponse> => {
						const provided = headerValue(request.headers, TOKEN_HEADER);
						if (!verifyZightToken(token, provided)) {
							return json(401, { ok: false, error: "unauthorized" });
						}

						const declaredLength = headerValue(request.headers, "content-length");
						if (declaredLength !== undefined) {
							const parsedLen = Number(declaredLength);
							if (Number.isFinite(parsedLen) && parsedLen > SCREENSHOT_MAX_BYTES) {
								return json(413, { ok: false, error: "payload_too_large" });
							}
						}

						let body: Buffer | undefined;
						try {
							body = await readBodyCapped(request, SCREENSHOT_MAX_BYTES);
						} catch {
							return json(400, { ok: false, error: "read_failed" });
						}
						if (body === undefined) {
							return json(413, { ok: false, error: "payload_too_large" });
						}

						let parsedJson: unknown;
						try {
							parsedJson = JSON.parse(body.toString("utf8"));
						} catch {
							return json(400, { ok: false, error: "invalid_json" });
						}

						const checked = parseStagePayload(parsedJson, SCREENSHOT_MAX_BYTES);
						if (!checked.ok) {
							return json(checked.status, { ok: false, error: checked.error });
						}

						seq += 1;
						const packet: StagedScreenshot = {
							seq,
							name: checked.value.name,
							mime: checked.value.mime,
							base64: checked.value.base64,
							stagedAt: Date.now(),
						};
						publish(packet);
						return json(200, { ok: true, seq: packet.seq });
					},
				},
			},
		});
	});
});
