// Keeps you signed in. Pi ends a sign-in only after 400 days without use, but WebKit may wipe what a page stored after 7
// days of use without a touch on that page, and answers by voice or from the lock screen are none. So the iPhone's
// keychain holds a copy, put back when the page's own is gone.
import type { Reply } from "./page.ts";

/** Pi's own names for them, `SIGN_IN_STORAGE` and `PAGE_SIGN_IN_STORAGE`. */
export const STORED = "pi.sign-in";
export const PAGE = "pi-roam.page-sign-in";
/** Once per web view: a sign-in that Pi refuses, or that he ends, stays gone. */
const TRIED = "ruddir-pi.put-back";

/** Runs before the page reads its sign-in: puts back `kept`, only on Pi's own address and only where there is none. */
export function putBackScript(server: string, kept: string | null): string {
	if (kept === null || !/^[\w.~+/=-]+$/u.test(kept)) return "";
	return `(() => {
	if (location.origin !== ${JSON.stringify(server)} || window.top !== window || sessionStorage.getItem("${TRIED}") !== null) return;
	sessionStorage.setItem("${TRIED}", "1");
	if (localStorage.getItem("${STORED}") === null) localStorage.setItem("${STORED}", ${JSON.stringify(kept)});
})();`;
}

/** What the page answers for the sign-in it runs with, as an expression. */
export const READ_SIGN_IN = `{ status: 200, value: { signIn: sessionStorage.getItem("${PAGE}") } }`;

export const signInOf = ({ value }: Reply): string | undefined =>
	typeof value.signIn === "string" && value.signIn !== "" ? value.signIn : undefined;
