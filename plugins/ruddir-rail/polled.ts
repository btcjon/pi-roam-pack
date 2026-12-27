import { BACKGROUND_CONTEXT, type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { useEffect, useRef, useState } from "react";

const TIMEOUT_MS = 20_000;

/** The last answer, kept when a later read fails (`failed`). */
export type Polled<T> = { readonly value: T | undefined; readonly failed: boolean };

/**
 * `load`'s answer, read at once, every `everyMs` and as the tab shows again; nothing while the tab is hidden or `load` is
 * `undefined` (what it reads isn't held yet).
 */
export function usePolled<T>(load: ((ctx: Context) => Promise<T>) | undefined, everyMs: number): Polled<T> {
	const [state, setState] = useState<Polled<T>>({ value: undefined, failed: false });
	const latest = useRef(load);
	useEffect(() => {
		latest.current = load;
	});
	const ready = load !== undefined;
	useEffect(() => {
		if (!ready) return;
		let out: AbortController | undefined;
		let ended = false;
		const read = () => {
			const call = latest.current;
			if (call === undefined || out !== undefined || document.visibilityState === "hidden") return;
			const controller = new AbortController();
			out = controller;
			const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
			call(withAbortSignal(controller.signal, BACKGROUND_CONTEXT))
				.then(
					(value) => {
						if (!ended) setState({ value, failed: false });
					},
					() => {
						if (!ended) setState((before) => ({ value: before.value, failed: true }));
					},
				)
				.finally(() => {
					clearTimeout(timeout);
					out = undefined;
				});
		};
		read();
		const timer = setInterval(read, everyMs);
		document.addEventListener("visibilitychange", read);
		return () => {
			ended = true;
			clearInterval(timer);
			document.removeEventListener("visibilitychange", read);
			out?.abort();
		};
	}, [ready, everyMs]);
	return state;
}
