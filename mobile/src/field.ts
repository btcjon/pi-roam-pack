// Where the page's message field is, or that it isn't to be seen: the microphone button stands over it, and only then.
// The page says nothing of a menu lying over a chat, so the app looks at the field itself.

/** Runs with the page. Reports the top of the field, in points, whenever it changes; null while it is covered or gone. */
export const WATCH_FIELD = `(() => {
	if (window.top !== window) return;
	let last;
	setInterval(() => {
		const field = document.querySelector("[data-composer-field]");
		const { left, top, width, height } = field?.getBoundingClientRect() ?? { width: 0 };
		const over = width > 0 ? document.elementFromPoint(left + width / 2, top + height / 2) : null;
		const now = over !== null && field.contains(over) ? Math.round(top) : null;
		if (now === last) return;
		last = now;
		window.ReactNativeWebView?.postMessage(JSON.stringify({ field: now }));
	}, 300);
})();`;

/** What the page reported; undefined when `raw` is something else. */
export function fieldIn(raw: string): number | null | undefined {
	try {
		const { field } = JSON.parse(raw) as { field?: unknown };
		return field === null || typeof field === "number" ? field : undefined;
	} catch {
		return undefined;
	}
}
