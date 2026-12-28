import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatLiveUrlMarker, parseLiveUrl, withScheme } from "./address.ts";
import { framePage } from "./frame-page.ts";
import { boundsOf, dotStep, duplicateSpot, fitCamera, snap, snapSize, wheelFactor, zoomAt } from "./geometry.ts";
import { frameRefusal, injectBaseHref, unreachable } from "./import-validate.ts";
import { componentName, type JsxNode, styleObject, toJsx, usedTokens } from "./jsx.ts";
import { parseColor, recolor, tokenName, tokenProblem } from "./tokens.ts";

const text = (nodeValue: string): JsxNode => ({ nodeType: 3, nodeName: "#text", nodeValue, childNodes: [] });
const element = (nodeName: string, attributes: Record<string, string> = {}, ...childNodes: JsxNode[]): JsxNode => ({
	nodeType: 1,
	nodeName,
	nodeValue: null,
	childNodes,
	attributes: Object.entries(attributes).map(([name, value]) => ({ name, value })),
});

describe("geometry", () => {
	it("zooms around the pointer", () => {
		const before = { x: 30, y: -40, zoom: 0.5 };
		const after = zoomAt(before, 200, 120, 1.7);
		const world = (c: typeof before) => [(200 - c.x) / c.zoom, (120 - c.y) / c.zoom];
		const [a, b] = [world(before), world(after)];
		assert.ok(Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9);
	});

	it("keeps the pointer's spot at the zoom limits too", () => {
		assert.deepEqual(zoomAt({ x: 10, y: 10, zoom: 4 }, 300, 300, 2), { x: 10, y: 10, zoom: 4 });
	});

	it("caps a mouse notch and leaves a pinch fine", () => {
		assert.equal(wheelFactor(100), wheelFactor(500));
		assert.ok(wheelFactor(2) > 0.97 && wheelFactor(-2) < 1.03 && wheelFactor(-100) > 1);
	});

	it("fits everything inside what the insets leave", () => {
		const box = boundsOf([
			{ x: 80, y: 80, width: 1440, height: 900 },
			{ x: 1600, y: -200, width: 390, height: 844 },
		]);
		assert.deepEqual(box, { x: 80, y: -200, width: 1910, height: 1180 });
		const insets = { top: 100, right: 380, bottom: 70, left: 30 };
		const camera = fitCamera(box ?? assert.fail(), 1200, 800, insets);
		assert.ok(80 * camera.zoom + camera.x >= 30 - 1e-6);
		assert.ok(1990 * camera.zoom + camera.x <= 1200 - 380 + 1e-6);
		assert.ok(-200 * camera.zoom + camera.y >= 100 - 1e-6);
		assert.ok(980 * camera.zoom + camera.y <= 800 - 70 + 1e-6);
	});

	it("snaps places to 16 px and sizes to devices nearby", () => {
		assert.equal(snap(727), 720);
		assert.equal(snap(-23), -16);
		assert.ok(Object.is(snap(-3), 0));
		assert.equal(snapSize(1434.4, [1440, 390], 8), 1440);
		assert.equal(snapSize(1434.4, [1440, 390], 0), 1434);
	});

	it("puts a duplicate 60 px to the right, past what stands there", () => {
		const box = { x: 0, y: 0, width: 100, height: 100 };
		assert.deepEqual(duplicateSpot(box, [box]), { x: 160, y: 0 });
		assert.deepEqual(duplicateSpot(box, [box, { x: 180, y: 50, width: 200, height: 100 }]), { x: 440, y: 0 });
	});

	it("never draws the dots denser than 14 px", () => {
		for (const zoom of [0.05, 0.3, 1, 4]) assert.ok(dotStep(zoom) >= 14);
	});
});

describe("tokens", () => {
	it("reads and rewrites colours without losing their opacity", () => {
		assert.equal(recolor(parseColor("rgba(224, 109, 83, 0.14)") ?? assert.fail(), "#0055ff"), "rgba(0, 85, 255, 0.14)");
		assert.equal(recolor(parseColor("#abc") ?? assert.fail(), "#0055ff"), "#0055ff");
		assert.equal(recolor(parseColor("#11223380") ?? assert.fail(), "#0055ff"), "#0055ff80");
		assert.equal(parseColor("rgb(100% 0% 0% / 50%)")?.hex, "#ff0000");
		for (const none of ["14px", "var(--accent)", "Inter, sans-serif", "#12", "rgb(1, 2)"]) assert.equal(parseColor(none), undefined);
	});

	it("takes names with or without dashes, and refuses what would break the CSS", () => {
		assert.equal(tokenName("brand-2"), "--brand-2");
		assert.equal(tokenName("--brand"), "--brand");
		for (const bad of ["", "--", "a b", "x:y", "2x"]) assert.equal(tokenName(bad), undefined);
		for (const bad of ["", "red; }", "</style>"]) assert.notEqual(tokenProblem(bad), undefined);
		assert.equal(tokenProblem("0 1px 2px rgb(0 0 0 / 0.2)"), undefined);
	});
});

describe("jsx", () => {
	it("writes attributes, styles, void elements and text as React takes them", () => {
		const jsx = toJsx("Hero card 2", "p { color: `x` }", [
			element(
				"DIV",
				{ class: "hero", style: "background: url(data:image/png;base64,AA==); --x: 1; margin-top:4px", onclick: "go()", "data-id": "1" },
				element("IMG", { src: "a.png", alt: 'a "b"' }),
				element("INPUT", { value: "v", disabled: "", tabindex: "0" }),
				element("LABEL", { for: "a" }, text("if {a} < b &amp; c")),
				element("svg", { viewBox: "0 0 1 1", "stroke-width": "2" }),
				element("SCRIPT", {}, text("alert(1)")),
			),
		]);
		assert.match(jsx, /^export function HeroCard2\(\)/);
		assert.match(jsx, /<div className="hero" style=\{\{ background: "url\(data:image\/png;base64,AA==\)", "--x": "1", marginTop: "4px" \}\} data-id="1">/);
		assert.match(jsx, /<img src="a.png" alt=\{"a \\"b\\""\} \/>/);
		assert.match(jsx, /<input defaultValue="v" disabled tabIndex="0" \/>/);
		assert.match(jsx, /<label htmlFor="a">if \{"\{"\}a\{"\}"\} \{"<"\} b \{"&"\}amp; c<\/label>/);
		assert.match(jsx, /<svg viewBox="0 0 1 1" strokeWidth="2" \/>/);
		assert.doesNotMatch(jsx, /script|alert|onclick/i);
		assert.match(jsx, /color: \\`x\\`/);
	});

	it("keeps the space between words and tags", () => {
		const jsx = toJsx("T", "", [element("P", {}, text("Hello "), element("B", {}, text("you")), text(" there"))]);
		assert.match(jsx, /Hello\{" "\}\n\s*<b>you<\/b>\n\s*\{" "\}there/);
	});

	it("names components and finds the tokens used, also through other tokens", () => {
		assert.equal(componentName("404 page"), "Artboard404Page");
		assert.equal(componentName("é"), "E");
		assert.deepEqual(usedTokens("a { color: var(--a) }", { "--a": "var( --b, red)", "--b": "blue", "--c": "x" }), { "--a": "var( --b, red)", "--b": "blue" });
		assert.equal(styleObject("-webkit-box-shadow: none; color"), '{ WebkitBoxShadow: "none" }');
	});
});

describe("imports", () => {
	it("round-trips a live page's marker", () => {
		assert.equal(parseLiveUrl(formatLiveUrlMarker("https://example.com/?a=-->b")), "https://example.com/?a=--%3Eb");
		assert.equal(parseLiveUrl("<!-- blood-canvas-live-url: javascript:alert(1) -->"), null);
	});

	it("gives a typed address its scheme", () => {
		assert.equal(withScheme("example.com"), "https://example.com");
		assert.equal(withScheme("localhost:3000/a"), "http://localhost:3000/a");
		assert.equal(withScheme("127.0.0.1:8080"), "http://127.0.0.1:8080");
		assert.equal(withScheme("localhost.example.com"), "https://localhost.example.com");
		assert.equal(withScheme("http://a.com"), "http://a.com");
		assert.equal(withScheme("javascript:alert(1)"), "javascript:alert(1)");
	});

	it("tells the pages that refuse to be framed", () => {
		const refusal = (headers: Record<string, string>) => frameRefusal(new Headers(headers));
		assert.equal(refusal({ "X-Frame-Options": "SAMEORIGIN" }), "X-Frame-Options");
		assert.equal(refusal({ "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'" }), "frame-ancestors");
		assert.equal(refusal({ "Content-Security-Policy": "frame-ancestors *", "X-Frame-Options": "DENY" }), undefined);
		assert.equal(refusal({ "Content-Security-Policy": "default-src 'self'" }), undefined);
	});

	it("resolves a snapshot's relative links from its own folder", () => {
		assert.equal(injectBaseHref("<p>", "https://a.com/docs/x.html"), '<base href="https://a.com/docs/x.html">\n<p>');
	});

	it("says which address it couldn't reach", () => {
		assert.equal(unreachable("a.com", new TypeError("fetch failed")), "Couldn't reach a.com. Check the address.");
		assert.match(unreachable("a.com", new DOMException("x", "TimeoutError")), /took too long/);
	});

	it("serves a frame page that allows styles and no script, framed by Pi alone", () => {
		const page = framePage(undefined);
		const csp = String(page.headers?.["Content-Security-Policy"]);
		assert.match(csp, /default-src 'none'/);
		assert.match(csp, /style-src 'unsafe-inline'/);
		assert.match(csp, /frame-ancestors 'self'$/);
		assert.doesNotMatch(csp, /script-src/);
		assert.equal(page.headers?.["X-Frame-Options"], "SAMEORIGIN");
		assert.equal(framePage("https://shell.example").headers?.["X-Frame-Options"], undefined);
	});
});
