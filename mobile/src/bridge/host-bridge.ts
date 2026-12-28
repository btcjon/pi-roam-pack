/**
 * Typed Pi Roam `host-bridge` v1 adapter for React Native WebView.
 *
 * Implements the app-transport wire protocol from Pi Roam's `plugins/host-bridge/spec/README.md`:
 * - Page -> Host: `window.webkit.messageHandlers.piHost.postMessage(pageMessage)`
 *   bridged via `window.ReactNativeWebView.postMessage(JSON.stringify({ channel: "pi-host", message }))`
 * - Host -> Page: `window.dispatchEvent(new CustomEvent("pi-host", { detail: hostMessage }))`
 * - Handshake: monotonic `sequence` starting at 1, `hello` -> `ready` / `signedOut`, `values` updates,
 *   `route` / `navigate` sync, and `bye` on hidden/depart.
 */

export const HOST_BRIDGE_VERSION = 1 as const;
export const HOST_BRIDGE_CHANNEL = "pi-host" as const;
export const HOST_BRIDGE_EVENT = "pi-host" as const;
export const HOST_BRIDGE_HANDLER = "piHost" as const;

export const MAX_ROUTE_KEY_CODE_POINTS = 2_048;
export const MAX_TITLE_CODE_POINTS = 256;
export const MAX_LENGTH = 100_000;

export type HostBridgeAppearance = "system" | "light" | "dark";
export type HostBridgeRouteEntry = "push" | "replace";
export type HostBridgeCapability = "pointer" | "route" | "signIn" | "fileDrag";

export type HostBridgeInsets = {
	readonly top: number;
	readonly right: number;
	readonly bottom: number;
	readonly left: number;
};

export type HostBridgeRect = {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
};

export type HostBridgeRegion = HostBridgeRect & {
	readonly id: string;
};

export type HostBridgeValues = {
	readonly insets: HostBridgeInsets;
	readonly titlebarArea: HostBridgeRect;
	readonly titlebarAreaInsetRight?: number;
	readonly regions: readonly HostBridgeRegion[];
	readonly linkBase?: string;
};

export type HostHelloMessage = {
	readonly kind: "hello";
	readonly version: typeof HOST_BRIDGE_VERSION;
	readonly sequence: number;
	readonly values: HostBridgeValues;
	readonly capabilities: readonly HostBridgeCapability[];
};

export type HostValuesMessage = {
	readonly kind: "values";
	readonly version: typeof HOST_BRIDGE_VERSION;
	readonly sequence: number;
	readonly values: HostBridgeValues;
};

export type HostNavigateMessage = {
	readonly kind: "navigate";
	readonly version: typeof HOST_BRIDGE_VERSION;
	readonly key: string;
	readonly entry: HostBridgeRouteEntry;
};

export type HostMessage = HostHelloMessage | HostValuesMessage | HostNavigateMessage;

export type PageHelloMessage = {
	readonly kind: "hello";
	readonly version: typeof HOST_BRIDGE_VERSION;
	readonly appearance: HostBridgeAppearance;
};

export type PageReadyMessage = {
	readonly kind: "ready";
	readonly version: typeof HOST_BRIDGE_VERSION;
	readonly sequence: number;
};

export type PageAppearanceMessage = {
	readonly kind: "appearance";
	readonly version: typeof HOST_BRIDGE_VERSION;
	readonly preference: HostBridgeAppearance;
};

export type PageByeMessage = {
	readonly kind: "bye";
	readonly version: typeof HOST_BRIDGE_VERSION;
};

export type PageRouteMessage = {
	readonly kind: "route";
	readonly version: typeof HOST_BRIDGE_VERSION;
	readonly key: string;
	readonly title: string;
	readonly entry: HostBridgeRouteEntry;
};

export type PageSignedOutMessage = {
	readonly kind: "signedOut";
	readonly version: typeof HOST_BRIDGE_VERSION;
	readonly sequence: number;
};

export type PageMessage =
	| PageHelloMessage
	| PageReadyMessage
	| PageAppearanceMessage
	| PageByeMessage
	| PageRouteMessage
	| PageSignedOutMessage;

export type PageMessageReading =
	| { readonly kind: "take"; readonly message: PageMessage }
	| { readonly kind: "ignore" }
	| { readonly kind: "report"; readonly why: string }
	| { readonly kind: "foreign"; readonly version: number };

export type RouteState = {
	readonly key: string;
	readonly title: string;
	readonly entry: HostBridgeRouteEntry;
};

export type HostBridgeState = {
	readonly sequence: number;
	readonly latestHelloSequence: number;
	readonly covered: boolean;
	readonly signedOut: boolean;
	readonly appearance: HostBridgeAppearance;
	readonly route: RouteState | null;
	readonly foreignVersion: number | null;
};

const APPEARANCES = new Set<string>(["system", "light", "dark"]);
const ROUTE_ENTRIES = new Set<string>(["push", "replace"]);

function clampLength(value: number): number {
	if (!Number.isFinite(value) || value < 0) return 0;
	if (value > MAX_LENGTH) return MAX_LENGTH;
	return Math.round(value * 100) / 100;
}

function isSequence(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function isAppearance(value: unknown): value is HostBridgeAppearance {
	return typeof value === "string" && APPEARANCES.has(value);
}

function isRouteEntry(value: unknown): value is HostBridgeRouteEntry {
	return typeof value === "string" && ROUTE_ENTRIES.has(value);
}

/** Counts Unicode code points up to `max + 1`. */
function exceedsCodePoints(text: string, max: number): boolean {
	if (text.length <= max) return false;
	let count = 0;
	for (let i = 0; i < text.length; ) {
		const unit = text.charCodeAt(i);
		const low = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
		i += unit >= 0xd800 && unit <= 0xdbff && low >= 0xdc00 && low <= 0xdfff ? 2 : 1;
		count += 1;
		if (count > max) return true;
	}
	return false;
}

/**
 * Validates a Pi Roam route key per `host-bridge/spec/schemas.ts`:
 * plain absolute path with optional query, <= 2048 code points, no `//` prefix,
 * no backslash, fragment, or control chars, and no `.` / `..` segments.
 */
export function isValidRouteKey(key: string): boolean {
	if (!key || exceedsCodePoints(key, MAX_ROUTE_KEY_CODE_POINTS)) return false;
	if (!key.startsWith("/") || key.startsWith("//")) return false;
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are explicitly forbidden.
	if (/[\\#\u0000-\u001f\u007f]/u.test(key)) return false;
	const [path = ""] = key.split("?", 1);
	return path.split("/").every((segment) => {
		try {
			const decoded = decodeURIComponent(segment);
			return decoded !== "." && decoded !== ".." && !decoded.includes("\\");
		} catch {
			return false;
		}
	});
}

/** The page's own top bar on a phone, as the bridge's guide gives it. */
const BAR_HEIGHT = 48;

/** The values for a window `width` wide: the page draws its bar right under the status bar. */
export function buildMobileHostValues(insets: HostBridgeInsets, width: number): HostBridgeValues {
	return {
		insets: {
			top: clampLength(insets.top),
			right: clampLength(insets.right),
			bottom: clampLength(insets.bottom),
			left: clampLength(insets.left),
		},
		titlebarArea: {
			x: clampLength(insets.left),
			y: clampLength(insets.top),
			width: clampLength(width - insets.left - insets.right),
			height: BAR_HEIGHT,
		},
		regions: [],
	};
}

/**
 * Script injected via `injectedJavaScriptBeforeContentLoaded` so Pi Roam's
 * `host-bridge` detects the native app channel (`window.webkit.messageHandlers.piHost`)
 * before the document runs its bootstrap scripts.
 */
export function buildBeforeContentLoadedScript(): string {
	return `
(function() {
  try {
    var CHANNEL = ${JSON.stringify(HOST_BRIDGE_CHANNEL)};
    var HANDLER = ${JSON.stringify(HOST_BRIDGE_HANDLER)};
    var webkitObj = window.webkit || {};
    var handlers = webkitObj.messageHandlers || {};
    handlers[HANDLER] = {
      postMessage: function(message) {
        if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === "function") {
          window.ReactNativeWebView.postMessage(JSON.stringify({ channel: CHANNEL, message: message }));
        }
      }
    };
    webkitObj.messageHandlers = handlers;
    window.webkit = webkitObj;
    // WebKit makes these objects anew once nothing holds them, without the handler: the page looks only after it loaded.
    window.__piHostKept = [webkitObj, handlers];
  } catch (err) {
    // Ignore bridge shim errors; WebView remains functional as a standard browser tab.
  }
})();
true;
`.trim();
}

/**
 * Script injected via `webViewRef.current.injectJavaScript(...)` to deliver
 * a `HostMessage` as a `CustomEvent("pi-host", { detail })` on `window`.
 */
export function buildHostDispatchScript(message: HostMessage): string {
	const serialized = JSON.stringify(message)
		.replace(/</g, "\\u003c")
		.replace(/\u2028/g, "\\u2028")
		.replace(/\u2029/g, "\\u2029");
	return `
(function() {
  try {
    window.dispatchEvent(new CustomEvent(${JSON.stringify(HOST_BRIDGE_EVENT)}, { detail: ${serialized} }));
  } catch (err) {}
})();
true;
`.trim();
}

/** Parses and validates a raw message posted from `ReactNativeWebView.postMessage`. */
export function parsePageMessage(raw: string | unknown): PageMessageReading {
	let payload: unknown = raw;
	if (typeof raw === "string") {
		try {
			payload = JSON.parse(raw);
		} catch {
			return { kind: "ignore" };
		}
	}

	if (typeof payload !== "object" || payload === null) {
		return { kind: "ignore" };
	}

	const maybeEnvelope = payload as Record<string, unknown>;
	const candidate =
		maybeEnvelope.channel === HOST_BRIDGE_CHANNEL && "message" in maybeEnvelope
			? maybeEnvelope.message
			: payload;

	if (typeof candidate !== "object" || candidate === null) {
		return { kind: "ignore" };
	}

	const msg = candidate as Record<string, unknown>;
	if (msg.version !== HOST_BRIDGE_VERSION) {
		if (msg.kind === "hello" && typeof msg.version === "number" && Number.isSafeInteger(msg.version)) {
			return { kind: "foreign", version: msg.version };
		}
		return { kind: "ignore" };
	}

	switch (msg.kind) {
		case "hello":
			if (!isAppearance(msg.appearance)) {
				return { kind: "report", why: "hello.appearance must be system | light | dark" };
			}
			return {
				kind: "take",
				message: { kind: "hello", version: HOST_BRIDGE_VERSION, appearance: msg.appearance },
			};

		case "ready":
			if (!isSequence(msg.sequence)) {
				return { kind: "report", why: "ready.sequence must be a positive safe integer" };
			}
			return {
				kind: "take",
				message: { kind: "ready", version: HOST_BRIDGE_VERSION, sequence: msg.sequence },
			};

		case "appearance":
			if (!isAppearance(msg.preference)) {
				return { kind: "report", why: "appearance.preference must be system | light | dark" };
			}
			return {
				kind: "take",
				message: { kind: "appearance", version: HOST_BRIDGE_VERSION, preference: msg.preference },
			};

		case "bye":
			return {
				kind: "take",
				message: { kind: "bye", version: HOST_BRIDGE_VERSION },
			};

		case "route":
			if (typeof msg.key !== "string" || !isValidRouteKey(msg.key)) {
				return { kind: "report", why: "route.key is not a valid Pi Roam route key" };
			}
			if (typeof msg.title !== "string" || exceedsCodePoints(msg.title, MAX_TITLE_CODE_POINTS)) {
				return { kind: "report", why: "route.title exceeds 256 code points" };
			}
			if (!isRouteEntry(msg.entry)) {
				return { kind: "report", why: "route.entry must be push | replace" };
			}
			return {
				kind: "take",
				message: {
					kind: "route",
					version: HOST_BRIDGE_VERSION,
					key: msg.key,
					title: msg.title,
					entry: msg.entry,
				},
			};

		case "signedOut":
			if (!isSequence(msg.sequence)) {
				return { kind: "report", why: "signedOut.sequence must be a positive safe integer" };
			}
			return {
				kind: "take",
				message: { kind: "signedOut", version: HOST_BRIDGE_VERSION, sequence: msg.sequence },
			};

		default:
			// Unknown kinds (e.g., pointer / drag / download for desktop capabilities) are ignored quietly.
			return { kind: "ignore" };
	}
}

export type HostBridgeCallbacks = {
	readonly sendToPage: (message: HostMessage) => void;
	readonly onStateChange?: (state: HostBridgeState) => void;
	readonly onRoute?: (route: RouteState) => void;
	readonly onSignedOut?: (sequence: number) => void;
	readonly onAppearance?: (appearance: HostBridgeAppearance) => void;
	readonly onReport?: (why: string) => void;
};

/**
 * Stateful host-side `host-bridge` v1 controller.
 * Keeps `sequence` strictly increasing across document visits and manages cover/ready/signedOut transitions.
 */
export class HostBridgeController {
	private state: HostBridgeState = {
		sequence: 0,
		latestHelloSequence: 0,
		covered: true,
		signedOut: false,
		appearance: "dark",
		route: null,
		foreignVersion: null,
	};

	private readonly capabilities: readonly HostBridgeCapability[];
	private readonly callbacks: HostBridgeCallbacks;
	private currentValues: HostBridgeValues;

	constructor(
		initialValues: HostBridgeValues,
		callbacks: HostBridgeCallbacks,
		capabilities: readonly HostBridgeCapability[] = ["route", "signIn"],
	) {
		this.currentValues = initialValues;
		this.callbacks = callbacks;
		this.capabilities = capabilities;
	}

	getState(): HostBridgeState {
		return this.state;
	}

	/** Called when the WebView commits a new navigation or receives a page `hello`. */
	sendHello(values: HostBridgeValues = this.currentValues): HostHelloMessage {
		this.currentValues = values;
		const sequence = this.state.sequence + 1;
		this.updateState({
			sequence,
			latestHelloSequence: sequence,
			covered: true,
			foreignVersion: null,
		});
		const message: HostHelloMessage = {
			kind: "hello",
			version: HOST_BRIDGE_VERSION,
			sequence,
			values,
			capabilities: this.capabilities,
		};
		this.callbacks.sendToPage(message);
		return message;
	}

	/** Called when safe-area insets change during an active visit. */
	sendValues(values: HostBridgeValues): HostValuesMessage | null {
		this.currentValues = values;
		if (this.state.latestHelloSequence === 0 || this.state.foreignVersion !== null) {
			return null;
		}
		const sequence = this.state.sequence + 1;
		this.updateState({ sequence });
		const message: HostValuesMessage = {
			kind: "values",
			version: HOST_BRIDGE_VERSION,
			sequence,
			values,
		};
		this.callbacks.sendToPage(message);
		return message;
	}

	/** Asks the Pi Roam page to navigate in-place without a full reload (capability: `route`). */
	navigate(key: string, entry: HostBridgeRouteEntry = "push"): boolean {
		if (!isValidRouteKey(key)) {
			this.callbacks.onReport?.(`Refused invalid navigate route key: ${key}`);
			return false;
		}
		if (this.state.latestHelloSequence === 0 || this.state.foreignVersion !== null) {
			return false;
		}
		const message: HostNavigateMessage = {
			kind: "navigate",
			version: HOST_BRIDGE_VERSION,
			key,
			entry,
		};
		this.callbacks.sendToPage(message);
		return true;
	}

	/** Handles a raw string/object posted from the WebView `onMessage` handler. */
	handleRawMessage(raw: string | unknown): void {
		const reading = parsePageMessage(raw);
		switch (reading.kind) {
			case "ignore":
				return;

			case "report":
				this.callbacks.onReport?.(reading.why);
				return;

			case "foreign":
				this.updateState({ covered: true, foreignVersion: reading.version });
				return;

			case "take":
				this.handlePageMessage(reading.message);
		}
	}

	private handlePageMessage(message: PageMessage): void {
		switch (message.kind) {
			case "hello":
				this.updateState({ appearance: message.appearance, signedOut: false });
				this.callbacks.onAppearance?.(message.appearance);
				this.sendHello(this.currentValues);
				return;

			case "ready":
				if (message.sequence >= this.state.latestHelloSequence && this.state.latestHelloSequence > 0) {
					this.updateState({ covered: false });
				}
				return;

			case "appearance":
				this.updateState({ appearance: message.preference });
				this.callbacks.onAppearance?.(message.preference);
				return;

			case "bye":
				this.updateState({ covered: true });
				return;

			case "route": {
				const route: RouteState = {
					key: message.key,
					title: message.title,
					entry: message.entry,
				};
				this.updateState({ route });
				this.callbacks.onRoute?.(route);
				return;
			}

			case "signedOut":
				if (message.sequence >= this.state.latestHelloSequence && this.state.latestHelloSequence > 0) {
					this.updateState({ signedOut: true, covered: false });
					this.callbacks.onSignedOut?.(message.sequence);
				}
				return;
		}
	}

	private updateState(patch: Partial<HostBridgeState>): void {
		this.state = { ...this.state, ...patch };
		this.callbacks.onStateChange?.(this.state);
	}
}
