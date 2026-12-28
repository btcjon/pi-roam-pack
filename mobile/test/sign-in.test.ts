import assert from "node:assert/strict";
import { it } from "node:test";
import vm from "node:vm";
import { PAGE, putBackScript, READ_SIGN_IN, signInOf, STORED } from "../src/sign-in.ts";

const PI = "https://pi.example.com";
class Kept extends Map<string, string> {
	getItem(key: string) {
		return this.get(key) ?? null;
	}
	setItem(key: string, value: string) {
		this.set(key, value);
	}
}
/** A web view: `load` runs the app's script in a page at `origin`, as WebKit does before the page's own. */
function webView(kept: string | null) {
	const localStorage = new Kept();
	const sessionStorage = new Kept();
	const load = (origin = PI, inFrame = false) => {
		const window: { top?: object } = {};
		window.top = inFrame ? {} : window;
		vm.runInNewContext(putBackScript(PI, kept), { location: { origin }, window, localStorage, sessionStorage });
		return localStorage.getItem(STORED);
	};
	return { load, localStorage, sessionStorage };
}

it("puts the sign-in back when WebKit wiped it", () => assert.equal(webView("sin.secret").load(), "sin.secret"));

it("leaves the page's own alone", () => {
	const view = webView("old.secret");
	view.localStorage.setItem(STORED, "new.secret");
	assert.equal(view.load(), "new.secret");
});

it("gives it to nobody else: another address, a frame", () => {
	assert.equal(webView("sin.secret").load("https://elsewhere.example.com"), null);
	assert.equal(webView("sin.secret").load(PI, true), null);
});

it("doesn't bring back one that was refused or ended", () => {
	const view = webView("sin.secret");
	view.load();
	view.localStorage.delete(STORED);
	assert.equal(view.load(), null);
	const signedInBefore = webView("sin.secret");
	signedInBefore.localStorage.setItem(STORED, "sin.secret");
	signedInBefore.load();
	signedInBefore.localStorage.delete(STORED);
	assert.equal(signedInBefore.load(), null);
});

it("runs nothing without one, or with one that isn't a token", () => {
	assert.equal(putBackScript(PI, null), "");
	assert.equal(putBackScript(PI, 'x"); alert("'), "");
});

it("reads the page's own", () => {
	const { sessionStorage } = webView(null);
	const read = () => signInOf(vm.runInNewContext(`(${READ_SIGN_IN})`, { sessionStorage }));
	assert.equal(read(), undefined);
	sessionStorage.setItem(PAGE, "sin.secret");
	assert.equal(read(), "sin.secret");
});
