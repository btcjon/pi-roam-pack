// The empty page an editable artboard is written into. A `srcdoc` frame inherits Pi's page CSP, which blocks inline
// styles, other sites' stylesheets and fonts, and <base>: artboards showed unstyled. This page brings its own policy:
// any style, picture and font, and no scripts at all.

import type { HttpResponse } from "@earendil-works/pi-roam/v1/server";

const FRAME_CSP = [
	"default-src 'none'",
	"style-src 'unsafe-inline' https: http:",
	"img-src data: blob: https: http:",
	"font-src data: https: http:",
	"media-src data: blob: https: http:",
	"base-uri https: http:",
	"form-action 'none'",
].join("; ");

/** `framer`: the shell around Pi's page, when there is one; `frame-ancestors` is checked against every ancestor. */
export function framePage(framer: string | undefined): HttpResponse {
	return {
		kind: "html",
		body: "<!doctype html><html><head></head><body></body></html>",
		headers: {
			"Content-Security-Policy": `${FRAME_CSP}; frame-ancestors 'self'${framer === undefined ? "" : ` ${framer}`}`,
			...(framer === undefined ? { "X-Frame-Options": "SAMEORIGIN" } : {}),
		},
	};
}
