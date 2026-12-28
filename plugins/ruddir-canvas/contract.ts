// Shared contract for ruddir.canvas: types, routes, tool switches, and authenticated RPC handle.

import {
	arr,
	bool,
	type IdOf,
	int,
	type JsonValue,
	method,
	num,
	obj,
	oneOf,
	opt,
	type Schema,
	Server,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { canvasPlugin } from "./plugin.ts";

export * from "./address.ts";

export const CANVAS_SWITCHES = [
	"get_basic_info",
	"create_artboard",
	"write_html",
	"update_styles",
	"get_jsx",
	"finish_working_on_nodes",
	"undo",
] as const;

export const CanvasToolsKind = canvasPlugin.thing("tools", toolSwitches(CANVAS_SWITCHES, "Blood Canvas"));
export type CanvasToolsId = IdOf<typeof CanvasToolsKind>;

export const CANVAS_API_PREFIX = "/x/ruddir.canvas/api";
/** The empty page every editable artboard is written into; it has its own CSP (`frame-page.ts`). */
export const CANVAS_FRAME_PATH = "/x/ruddir.canvas/frame";
export const BLOOD_CANVASD_PORT = 29985;
export const BLOOD_CANVASD_URL = `http://127.0.0.1:${BLOOD_CANVASD_PORT}`;

export const VIEWPORT_PRESETS = [
	{ id: "desktop", label: "Desktop", dims: "1440×900", width: 1440, height: 900 },
	{ id: "tablet", label: "Tablet", dims: "820×1180", width: 820, height: 1180 },
	{ id: "iphone", label: "iPhone", dims: "390×844", width: 390, height: 844 },
	{ id: "card", label: "Card", dims: "640×480", width: 640, height: 480 },
] as const;

export type ViewportPresetId = (typeof VIEWPORT_PRESETS)[number]["id"];
export type ImportUrlMode = "live" | "snapshot";

export interface Artboard {
	readonly id: string;
	readonly title: string;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly html: string;
	readonly css: string;
	readonly updatedBy: string;
	readonly updatedAt: string;
}

export interface CanvasState {
	readonly revision: number;
	readonly artboards: readonly Artboard[];
	readonly tokens: Readonly<Record<string, string>>;
	readonly activeNodes: readonly string[];
	readonly canUndo: boolean;
	readonly canRedo: boolean;
	readonly undoDepth?: number;
	readonly redoDepth?: number;
}

const AnyJson = unknown() as Schema<JsonValue>;
const TokenMap = unknown() as Schema<Record<string, string>>;

export const ArtboardSchema = obj({
	id: str(),
	title: str(),
	x: num(),
	y: num(),
	width: num(),
	height: num(),
	html: str(),
	css: str(),
	updatedBy: str(),
	updatedAt: str(),
}) as Schema<Artboard>;

export const CanvasStateSchema = obj({
	revision: int(),
	artboards: arr(ArtboardSchema),
	tokens: TokenMap,
	activeNodes: arr(str()),
	canUndo: bool(),
	canRedo: bool(),
	undoDepth: opt(int()),
	redoDepth: opt(int()),
}) as Schema<CanvasState>;

/**
 * Authenticated Chord remote service for Blood Canvas.
 * Proxies calls from signed-in browser sessions to loopback blood-canvasd (127.0.0.1:29985)
 * without unauthenticated fetch() or EventSource cookie failures.
 */
export const CanvasService = canvasPlugin.remote("service", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		getCanvas: method(obj({}), CanvasStateSchema),
		createArtboard: method(
			obj({
				title: opt(str()),
				x: opt(num()),
				y: opt(num()),
				width: opt(num()),
				height: opt(num()),
				html: opt(str()),
				css: opt(str()),
				actor: opt(str()),
			}),
			AnyJson,
		),
		updateArtboard: method(
			obj({
				id: str({ min: 1, max: 120 }),
				title: opt(str()),
				x: opt(num()),
				y: opt(num()),
				width: opt(num()),
				height: opt(num()),
				html: opt(str()),
				css: opt(str()),
				actor: opt(str()),
			}),
			AnyJson,
		),
		deleteArtboard: method(obj({ id: str({ min: 1, max: 120 }) }), AnyJson),
		updateTokens: method(obj({ tokens: TokenMap, actor: opt(str()) }), AnyJson),
		undo: method(obj({ actor: opt(str()) }), AnyJson),
		redo: method(obj({ actor: opt(str()) }), AnyJson),
		finish: method(obj({ nodeIds: opt(arr(str())) }), AnyJson),
		importUrl: method(
			obj({
				url: str({ min: 1, max: 2048 }),
				title: opt(str({ max: 200 })),
				width: opt(num()),
				height: opt(num()),
				mode: opt(oneOf("live", "snapshot")),
				actor: opt(str()),
			}),
			AnyJson,
		),
		importFile: method(
			obj({
				path: str({ min: 1, max: 1024 }),
				title: opt(str({ max: 200 })),
				width: opt(num()),
				height: opt(num()),
				actor: opt(str()),
			}),
			AnyJson,
		),
	},
	ticks: {
		use: {
			gives: [
				"getCanvas",
				"createArtboard",
				"updateArtboard",
				"deleteArtboard",
				"updateTokens",
				"undo",
				"redo",
				"finish",
				"importUrl",
				"importFile",
			],
		},
	},
});
