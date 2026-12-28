// Shared contract between the Zight HTTP staging route, the live remote feed, and the composer part.

import { int, lit, nul, num, obj, Server, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { ALLOWED_MIMES, type AllowedMime, SCREENSHOT_MAX_AGE_MS, SCREENSHOT_MAX_BYTES } from "./helpers.ts";
import { screenshotPlugin } from "./plugin.ts";

export { ALLOWED_MIMES, type AllowedMime, SCREENSHOT_MAX_AGE_MS, SCREENSHOT_MAX_BYTES };

/** Header carrying the shared secret generated at `~/.config/pi/zight-to-pi.token`. */
export const TOKEN_HEADER = "x-zight-token";

/** HTTP route accepting staged screenshots from the Mac LaunchAgent. */
export const STAGE_ROUTE = screenshotPlugin.route("stage");

export const StagedScreenshot = obj({
	seq: int({ min: 1 }),
	name: str(),
	mime: union([lit("image/jpeg"), lit("image/png"), lit("image/webp")]),
	base64: str(),
	stagedAt: num(),
});
export type StagedScreenshot = Static<typeof StagedScreenshot>;

/**
 * Latest staged screenshot packet, pushed live to signed-in Pi Roam web clients.
 * Only signed-in persons may read it.
 */
export const StagedFeed = screenshotPlugin.remote("staged", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		latest: union([nul(), StagedScreenshot]),
	},
	methods: {},
	ticks: { read: { gives: [] } },
});
