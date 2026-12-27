// The panel's side of the routes: the page's sign-in in a header (never in an address), the stream, and input in order.

import { PAGE_SIGN_IN_STORAGE, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import {
	type ActionRequest,
	type ActionResponse,
	type AnnotateRequest,
	BROWSER_ROUTES,
	type BrowserAction,
	type BrowserFailure,
	type FrameEvent,
	type HelloEvent,
	MAX_ACTIONS,
	type NavEvent,
	type PopupEvent,
	type ResumeResponse,
	type SnapshotResponse,
	type TabsResponse,
	type VisibilityEvent,
} from "./contract.ts";
import { enqueue, sseParser } from "./helpers.ts";

function headers(): Record<string, string> {
	const token = sessionStorage.getItem(PAGE_SIGN_IN_STORAGE) ?? localStorage.getItem(SIGN_IN_STORAGE);
	return token === null ? {} : { Authorization: `Bearer ${token}` };
}

function failure(error: unknown): BrowserFailure {
	return { ok: false, offline: false, code: "failed", error: error instanceof Error ? error.message : String(error) };
}

/** The route's answer; one that isn't the plugin's own (signed out, a server restarting) as a failure. */
async function answerOf<T extends { readonly ok: boolean }>(response: Response): Promise<T | BrowserFailure> {
	const value = (await response.json().catch(() => undefined)) as T | undefined;
	return typeof value?.ok === "boolean" ? value : failure(`Pi answered ${response.status}.`);
}

export async function readTabs(signal?: AbortSignal): Promise<TabsResponse> {
	try {
		return await answerOf<TabsResponse>(
			await fetch(BROWSER_ROUTES.tabs, { headers: headers(), ...(signal === undefined ? {} : { signal }) }),
		);
	} catch (error) {
		return failure(error);
	}
}

export async function act(request: ActionRequest): Promise<ActionResponse> {
	try {
		return await answerOf<ActionResponse>(
			await fetch(BROWSER_ROUTES.action, {
				method: "POST",
				headers: { ...headers(), "Content-Type": "application/json" },
				body: JSON.stringify(request),
			}),
		);
	} catch (error) {
		return failure(error);
	}
}

/** Sends a tab's input one request at a time, so it lands in order; what comes meanwhile goes together next. */
export function inputSender(targetId: string, failed: (failure: BrowserFailure) => void): (action: BrowserAction) => void {
	const queue: BrowserAction[] = [];
	let sending = false;
	const flush = async () => {
		if (sending) return;
		sending = true;
		while (queue.length > 0) {
			const answer = await act({ targetId, actions: queue.splice(0, MAX_ACTIONS) });
			if (!answer.ok) {
				queue.length = 0;
				failed(answer);
			}
		}
		sending = false;
	};
	return (action) => {
		enqueue(queue, action);
		void flush();
	};
}

export async function takeSnapshot(request: AnnotateRequest, signal?: AbortSignal): Promise<SnapshotResponse> {
	try {
		return await answerOf<SnapshotResponse>(
			await fetch(BROWSER_ROUTES.annotate, {
				method: "POST",
				headers: { ...headers(), "Content-Type": "application/json" },
				body: JSON.stringify(request),
				...(signal === undefined ? {} : { signal }),
			}),
		);
	} catch (error) {
		return failure(error);
	}
}

export async function pauseStream(viewer: number): Promise<ResumeResponse> {
	try {
		return await answerOf<ResumeResponse>(
			await fetch(BROWSER_ROUTES.pause, {
				method: "POST",
				headers: { ...headers(), "Content-Type": "application/json" },
				body: JSON.stringify({ viewer }),
			}),
		);
	} catch (error) {
		return failure(error);
	}
}

export async function resumeStream(viewer: number): Promise<ResumeResponse> {
	try {
		return await answerOf<ResumeResponse>(
			await fetch(BROWSER_ROUTES.resume, {
				method: "POST",
				headers: { ...headers(), "Content-Type": "application/json" },
				body: JSON.stringify({ viewer }),
			}),
		);
	} catch (error) {
		return failure(error);
	}
}

export type StreamEvents = {
	hello?(event: HelloEvent): void;
	frame(frame: FrameEvent): void;
	nav(nav: NavEvent): void;
	visibility(event: VisibilityEvent): void;
	popup(event: PopupEvent): void;
};

/** Follows a tab's stream until it ends (`undefined`), fails, or `signal` aborts. */
export async function followStream(
	targetId: string,
	size: { readonly width: number; readonly height: number },
	events: StreamEvents,
	signal: AbortSignal,
): Promise<BrowserFailure | undefined> {
	try {
		const query = new URLSearchParams({ targetId, w: String(size.width), h: String(size.height) });
		const response = await fetch(`${BROWSER_ROUTES.stream}?${query}`, { headers: headers(), signal });
		if (!response.ok || response.body === null) {
			const answer = await answerOf<BrowserFailure>(response);
			return answer;
		}
		let ended = false;
		const parse = sseParser((event, data) => {
			if (signal.aborted) return;
			if (event === "hello") events.hello?.(data as HelloEvent);
			else if (event === "frame") events.frame(data as FrameEvent);
			else if (event === "nav") events.nav(data as NavEvent);
			else if (event === "visibility") events.visibility(data as VisibilityEvent);
			else if (event === "popup") events.popup(data as PopupEvent);
			else if (event === "ended") ended = true;
		});
		const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return ended ? undefined : failure("The stream stopped.");
			parse(value);
		}
	} catch (error) {
		return failure(error);
	}
}
