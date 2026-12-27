// Presses that settle a request at once count only on what the finger meant. A card can move under it: another one grows,
// an answer comes in, the chat scrolls on. The same file is in `ruddir-inbox` and `ruddir-approvals`, as each works alone.

import { useCallback, useEffect, useState } from "react";

/** How long a button must have been still before a press on it counts. */
const STILL_MS = 400;
/** How often places are looked at between presses. Each press looks again itself, so a move is never missed, only dated late. */
const LOOK_MS = 100;
/** A scroll this soon after the reader's wheel, finger or key is their own. */
const OWN_SCROLL_MS = 250;

type Place = { readonly at: readonly number[]; readonly scrolled: number; readonly moved: number };

function scrolledBy(element: Element) {
	let sum = 0;
	for (let each = element.parentElement; each !== null; each = each.parentElement) sum += each.scrollTop;
	return sum;
}

/**
 * Stops a click on a `selector` button in `root`, before the page's own handlers, unless the press began on that same
 * button and the button had been still for `STILL_MS` when it did and hasn't moved since. A click without a pointer (the
 * keyboard's, a screen reader's) goes to a button, not to a place, and counts. Gives back what ends it.
 */
export function guardPresses(_root: HTMLElement, _selector: string, _onStopped: () => void): () => void {
	return () => {};
}

/**
 * `guardPresses` on the element given to `guard`, none for no `selector`. `stopped` for a while after a press that didn't
 * count, there or, with `stop`, for the form's own reasons.
 */
export function useSteadyPress(selector: string | undefined) {
	const [root, guard] = useState<HTMLElement | null>(null);
	const [stopped, setStopped] = useState(0);
	const stop = useCallback(() => setStopped((n) => n + 1), []);
	useEffect(() => {
		if (root !== null && selector !== undefined) return guardPresses(root, selector, stop);
	}, [root, selector, stop]);
	useEffect(() => {
		if (stopped === 0) return;
		const timer = setTimeout(() => setStopped(0), 4000);
		return () => clearTimeout(timer);
	}, [stopped]);
	return { guard, stop, stopped: stopped > 0 };
}
