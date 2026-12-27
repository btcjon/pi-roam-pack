// The agents' tools (`ruddir.genui.tools`, one switch each), and a rendered UI as the page and the agents reach it.

import {
	arr,
	bool,
	type IdOf,
	int,
	type JsonValue,
	lit,
	method,
	nul,
	obj,
	type Schema,
	Server,
	SessionId,
	type Static,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { genuiPlugin } from "./plugin.ts";

export const GENUI_SWITCHES = ["render_ui", "update_ui", "guide"] as const;
export const GenuiToolsKind = genuiPlugin.thing("tools", toolSwitches(GENUI_SWITCHES, "Ruddir GenUI"));
export type GenuiToolsId = IdOf<typeof GenuiToolsKind>;

/** Any JSON; what it must hold is checked where it is read. */
const AnyJson = unknown() as Schema<JsonValue>;
export const SurfaceId = str({ min: 4, max: 80, pattern: "^ui_[A-Za-z0-9_-]+$" });
export const PATCHES_MAX = 100;
export const PatchInput = union([
	obj({ op: lit("set"), path: str({ min: 1, max: 500 }), value: AnyJson }),
	obj({ op: lit("append"), path: str({ min: 1, max: 500 }), value: AnyJson }),
	obj({ op: lit("remove"), path: str({ min: 1, max: 500 }) }),
]);
export const Patches = arr(PatchInput, { min: 1, max: PATCHES_MAX });

/** A rendered UI: its A2UI surface (`core/model.ts`) and how often it changed. */
export const Shown = obj({ surface: AnyJson, revision: int({ min: 1 }) });
export type Shown = Static<typeof Shown>;

/**
 * UI `surface` of session `session`: read by everyone in the session, live; written by that session's own agents
 * (`write`); filled in by people who may send to them (`act`).
 */
export const RenderedUi = genuiPlugin.remote("ui", {
	version: 1,
	params: { session: SessionId, surface: SurfaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { shown: union([nul(), Shown]) },
	methods: {
		render: method(obj({ surface: AnyJson }), obj({ revision: int() })),
		change: method(obj({ patches: Patches }), obj({ revision: int() })),
		fill: method(obj({ patches: Patches }), obj({ revision: int() })),
	},
	ticks: { write: { gives: ["render", "change"] }, act: { gives: ["fill"] } },
});

/**
 * Signed media address for local inline images (`GET /x/ruddir.genui/img`): an `<img>` carries no Authorization
 * header, so the browser asks once per sign-in for a day-long URL token bound to `genuiPlugin.route("img")`.
 */
export const ImageAccess = genuiPlugin.remote("image-access", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		media: method(obj({ again: bool() }), obj({ url: str() })),
	},
	ticks: { use: { gives: ["media"] } },
});
