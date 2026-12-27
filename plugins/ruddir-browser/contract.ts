// What the server's routes and the panel share. No Node or browser imports.

export const BROWSER_ROUTES = {
	tabs: "/x/ruddir-browser/tabs",
	stream: "/x/ruddir-browser/stream",
	action: "/x/ruddir-browser/action",
	annotate: "/x/ruddir-browser/annotate",
	pause: "/x/ruddir-browser/pause",
	resume: "/x/ruddir-browser/resume",
} as const;

export const MAX_ACTIONS = 64;
export const MAX_TEXT = 20_000;
export const MAX_URL = 8_192;
export const MAX_NOTES = 8;

/** `own`: opened in the panel, so the panel may close it. Tabs the person opened on the Mac are closed there. */
export type BrowserTab = { readonly id: string; readonly title: string; readonly url: string; readonly own?: boolean };

/** `offline`: the Mac or Aside can't be reached; `approval`: Aside didn't let the connection in. */
export type BrowserFailure = {
	readonly ok: false;
	readonly offline: boolean;
	readonly code: "offline" | "approval" | "failed";
	readonly error: string;
};
export type TabsResponse = { readonly ok: true; readonly tabs: readonly BrowserTab[] } | BrowserFailure;
export type ActionResponse = { readonly ok: true; readonly targetId?: string } | BrowserFailure;

export type FrameMeta = {
	readonly deviceWidth: number;
	readonly deviceHeight: number;
	readonly scrollOffsetX: number;
	readonly scrollOffsetY: number;
};
/** `editing`: a text field has the page's focus. */
export type FrameEvent = FrameMeta & { readonly data: string; readonly editing?: boolean };
export type NavEvent = { readonly url: string; readonly title: string };
/** Whether the tab is the one in front in a window on the Mac: it keeps its size there instead of the panel's. */
export type VisibilityEvent = { readonly visible: boolean };

/** A click in the panel opened this tab. */
export type PopupEvent = { readonly targetId: string };

/** Sent once when a stream opens so the panel can pause and resume that exact viewer. */
export type HelloEvent = { readonly viewer: number };

export type MouseButton = "none" | "left" | "middle" | "right" | "back" | "forward";

/** Positions are in the page's own viewport pixels (`FrameMeta`'s device size). */
export type BrowserAction =
	| {
			readonly kind: "mouse";
			readonly type: "mousePressed" | "mouseReleased" | "mouseMoved" | "mouseWheel";
			readonly x: number;
			readonly y: number;
			readonly button?: MouseButton;
			readonly buttons?: number;
			readonly clickCount?: number;
			readonly modifiers?: number;
			readonly deltaX?: number;
			readonly deltaY?: number;
	  }
	| {
			readonly kind: "key";
			readonly type: "keyDown" | "keyUp";
			readonly key: string;
			readonly code: string;
			readonly modifiers?: number;
			readonly repeat?: boolean;
	  }
	| { readonly kind: "text"; readonly text: string }
	| { readonly kind: "navigate"; readonly url: string }
	/** Opens in the background on the Mac, at `url` or blank. */
	| { readonly kind: "newTab"; readonly url?: string }
	| { readonly kind: "back" | "forward" | "reload" | "closeTab" | "activateTab" };

/** Run in order; `targetId` may be left out for `newTab` alone. */
export type ActionRequest = { readonly targetId?: string; readonly actions: readonly BrowserAction[] };

/** One visible element mapped from the page, in viewport CSS pixels at the snapshot's scroll offset. */
export type MapNode = {
	readonly rect: readonly [number, number, number, number];
	readonly tag: string;
	readonly role: string;
	readonly label: string;
	readonly text: string;
	/** One selector part per shadow root or same-site frame boundary. */
	readonly selector: readonly string[];
	readonly attrs: Readonly<Record<string, string>>;
};

export type AnnotateRequest = {
	readonly targetId: string;
	readonly viewer: number;
	readonly scroll?: { readonly x: number; readonly y: number };
};

export type ResumeRequest = { readonly viewer: number };

export type Snapshot = {
	readonly ok: true;
	readonly picture: string;
	readonly viewport: readonly [number, number];
	readonly scroll: readonly [number, number];
	readonly url: string;
	readonly title: string;
	readonly takenAt: number;
	readonly nodes: readonly MapNode[];
	readonly partial: boolean;
};

export type SnapshotResponse = Snapshot | BrowserFailure;
export type ResumeResponse = { readonly ok: true } | BrowserFailure;

export type PacketFile = {
	readonly name: string;
	readonly mime: string;
	readonly base64: string;
};

export type OutboxPacket = {
	readonly id: string;
	readonly text: string;
	readonly files: readonly PacketFile[];
};

export type OutboxFeedback = {
	readonly id: string;
	readonly status: "sent" | "staged" | "failed";
	readonly error?: string;
};

export type AnnotateCoveredNode = {
	readonly selector: readonly string[];
	readonly tag: string;
	readonly text: string;
};

export type AnnotateNote = {
	readonly id: string;
	readonly n: number;
	readonly kind: "element" | "box";
	/** Document coordinates `[x, y, w, h]`. */
	readonly docRect: readonly [number, number, number, number];
	/** Scroll offset `[x, y]` when this mark was placed. */
	readonly scroll: readonly [number, number];
	/** Viewport coordinates `[x, y, w, h]` at `scroll`. */
	readonly rect: readonly [number, number, number, number];
	readonly text: string;
	readonly snapshotId: string;
	readonly node?: MapNode;
	readonly covers?: readonly AnnotateCoveredNode[];
};

export type StoredShot = {
	readonly id: string;
	readonly picture: string;
	readonly viewport: readonly [number, number];
	readonly scroll: readonly [number, number];
};

export type AnnotateDraft = {
	readonly targetId: string;
	readonly url: string;
	readonly title: string;
	readonly takenAt: number;
	readonly shots: readonly StoredShot[];
	readonly activeShotId: string;
	readonly nodes: readonly MapNode[];
	readonly partial: boolean;
	readonly notes: readonly AnnotateNote[];
};
