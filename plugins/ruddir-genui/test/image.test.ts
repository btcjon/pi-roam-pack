import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
	checkLocalImagePath,
	IMAGE_ROUTE,
	isAllowedRealPath,
	needsSignedImageUrl,
	resolveImageSrc,
} from "../core/image.ts";
import { formatOf, readUi } from "../core/read.ts";
import { GUIDE } from "../guide.ts";
import { genuiPlugin } from "../plugin.ts";

describe("Image in OpenUI Lang", () => {
	it("parses Image(src, alt, caption) inside Column and Grid", () => {
		const lang = `root = Column([hero, pair])
hero = Image("/home/user/work/demo/brand/logo-sheet.png", "Logo sheet", "Logo options")
pair = Grid([Image("/home/user/work/demo/a.webp", "A"), Image("https://example.com/b.jpg", "B", "Remote")], 2)`;
		assert.equal(formatOf(lang), "openui");
		const { format, surface, errors } = readUi(lang);
		assert.deepEqual([format, errors], ["openui", []]);
		const byId = Object.fromEntries(surface!.components.map((c) => [c.id, c]));
		assert.deepEqual(byId.hero, {
			id: "hero",
			component: "Image",
			url: "/home/user/work/demo/brand/logo-sheet.png",
			description: "Logo sheet",
			caption: "Logo options",
		});
		assert.equal(byId.pair?.component, "Grid");
		assert.equal(byId.pair?.cols, 2);
		const gridChildren = byId.pair?.children as string[];
		assert.equal(gridChildren.length, 2);
		assert.equal(byId[gridChildren[0]!]?.url, "/home/user/work/demo/a.webp");
		assert.equal(byId[gridChildren[1]!]?.url, "https://example.com/b.jpg");
		assert.equal(byId[gridChildren[1]!]?.caption, "Remote");
	});

	it("recognizes standalone root = Image(...) and validates required url", () => {
		const ok = `root = Image("/home/user/work/demo/preview.png", "Preview")`;
		assert.equal(formatOf(ok), "openui");
		assert.deepEqual(readUi(ok).errors, []);

		const missing = readUi({
			version: "1.0",
			createSurface: { surfaceId: "main", components: [{ id: "root", component: "Image" }] },
		});
		assert.match(missing.errors.join("\n"), /url is missing/);
	});

	it("documents Image in GUIDE", () => {
		assert.match(GUIDE, /Image\(url\*, description, caption\)/);
	});

	it("parses sample block with Text h3 and Image", () => {
		const lang = `root = Column([r3Title, r3Img])
r3Title = Text("### Round 3", "h3")
r3Img = Image("/home/user/work/demo/brand/round3-sheet.png", "Round 3", "1. Option A")`;
		assert.equal(formatOf(lang), "openui");
		const { format, surface, errors } = readUi(lang);
		assert.deepEqual([format, errors], ["openui", []]);
		const byId = Object.fromEntries(surface!.components.map((c) => [c.id, c]));
		assert.deepEqual(byId.r3Img, {
			id: "r3Img",
			component: "Image",
			url: "/home/user/work/demo/brand/round3-sheet.png",
			description: "Round 3",
			caption: "1. Option A",
		});
	});

	it("does not call nonexistent self.derived in server.ts admit", () => {
		const server = readFileSync(resolve(import.meta.dirname, "../server.ts"), "utf8");
		assert.doesNotMatch(server, /\bself\.derived\s*\(/);
		assert.match(server, /\bconstant\s*\(/);
	});
});

describe("Image path security allowlist", () => {
	it("allows valid raster images inside safe roots", () => {
		const allowed = [
			"/home/user/work/demo/brand/logo-sheet.png",
			"/home/user/work/demo/screenshot.webp",
			"/home/user/work/demo/photo.JPG",
			"/home/user/.local/share/pi/studio/render.jpeg",
			"/home/user/work/demo/anim.gif",
		];
		for (const p of allowed) {
			const res = checkLocalImagePath(p);
			assert.equal(res.ok, true, `expected allowed: ${p}`);
		}
	});

	it("rejects traversal, secret dirs, .env, .svg, non-images, and prefix bypasses", () => {
		const rejected = [
			"/home/user/work/../.ssh/id_rsa.png",
			"/home/user/work/a/../../etc/passwd.png",
			"/home/user/work/../.config/secret.png",
			"/home/user/.ssh/key.png",
			"/home/user/.config/pi/keys.png",
			"/home/user/work/.env",
			"/home/user/work/.env.png",
			"/home/user/work/.env.local/shot.png",
			"/home/user/work/credentials.png",
			"/home/user/work/logo.svg",
			"/home/user/work/xss.SVG",
			"/home/user/work/notes.txt",
			"/home/user/work/index.html",
			"/home/user/work/data.json",
			"/home/user/work2/secret.png",
			"relative/path.png",
			"//evil.com/a.png",
			"/home/user/work/bad\0name.png",
			"/home/user/work/win\\path.png",
		];
		for (const p of rejected) {
			const res = checkLocalImagePath(p);
			assert.equal(res.ok, false, `expected rejected: ${p}`);
		}
	});

	it("validates realpath-resolved targets strictly against allowed roots", () => {
		const roots = ["/home/user/work/", "/home/user/.local/share/pi/"];
		assert.equal(isAllowedRealPath("/home/user/work/a.png", roots), true);
		assert.equal(isAllowedRealPath("/home/user/work2/a.png", roots), false);
		assert.equal(isAllowedRealPath("/home/user/.ssh/a.png", roots), false);
		assert.equal(isAllowedRealPath("/home/user/work/a.svg", roots), false);
		assert.equal(isAllowedRealPath("/etc/a.png", roots), false);
	});

	it("resolves browser <img src> safely and matches genuiPlugin.route('img')", () => {
		assert.equal(IMAGE_ROUTE, genuiPlugin.route("img"));
		assert.equal(IMAGE_ROUTE, "/x/ruddir.genui/img");

		assert.equal(
			resolveImageSrc("/home/user/work/demo/brand/logo-sheet.png"),
			`${IMAGE_ROUTE}?path=${encodeURIComponent("/home/user/work/demo/brand/logo-sheet.png")}`,
		);
		assert.equal(
			resolveImageSrc("/home/user/work/demo/shot.webp"),
			`${IMAGE_ROUTE}?path=${encodeURIComponent("/home/user/work/demo/shot.webp")}`,
		);
		assert.equal(
			resolveImageSrc("/home/user/work/demo/shot.webp", `${IMAGE_ROUTE}?pi-roam-token=tok123`),
			`${IMAGE_ROUTE}?pi-roam-token=tok123&path=${encodeURIComponent("/home/user/work/demo/shot.webp")}`,
		);
		assert.equal(
			resolveImageSrc(`${IMAGE_ROUTE}?path=%2Fhome%2Fuser%2Fwork%2Fshot.webp`, `${IMAGE_ROUTE}?pi-roam-token=tok123`),
			`${IMAGE_ROUTE}?pi-roam-token=tok123&path=%2Fhome%2Fuser%2Fwork%2Fshot.webp`,
		);
		assert.equal(
			resolveImageSrc(
				`${IMAGE_ROUTE}?pi-roam-token=already&path=%2Fhome%2Fuser%2Fwork%2Fshot.webp`,
				`${IMAGE_ROUTE}?pi-roam-token=tok123`,
			),
			`${IMAGE_ROUTE}?pi-roam-token=already&path=%2Fhome%2Fuser%2Fwork%2Fshot.webp`,
		);
		assert.equal(needsSignedImageUrl("/home/user/work/demo/shot.webp"), true);
		assert.equal(needsSignedImageUrl(`${IMAGE_ROUTE}?path=%2Fhome%2Fuser%2Fwork%2Fshot.webp`), true);
		assert.equal(needsSignedImageUrl(`${IMAGE_ROUTE}?pi-roam-token=already&path=%2Fhome%2Fuser%2Fwork%2Fshot.webp`), false);
		assert.equal(needsSignedImageUrl("https://example.com/pic.png"), false);
		assert.equal(needsSignedImageUrl("data:image/png;base64,iVBORw0KGgo="), false);
		assert.equal(needsSignedImageUrl("/home/user/work/logo.svg"), false);

		assert.equal(resolveImageSrc("https://example.com/pic.png"), "https://example.com/pic.png");
		assert.equal(resolveImageSrc("data:image/png;base64,iVBORw0KGgo="), "data:image/png;base64,iVBORw0KGgo=");
		assert.equal(resolveImageSrc("/x/ruddir.genui/img?path=abc"), "/x/ruddir.genui/img?path=abc");

		// Rejected browser sources
		assert.equal(resolveImageSrc("/home/user/work/logo.svg"), undefined);
		assert.equal(resolveImageSrc("/home/user/.ssh/key.png"), undefined);
		assert.equal(resolveImageSrc("/etc/passwd"), undefined);
		assert.equal(resolveImageSrc("data:image/svg+xml,<svg></svg>"), undefined);
		assert.equal(resolveImageSrc("javascript:alert(1)"), undefined);
		assert.equal(resolveImageSrc("http://insecure.example/a.png"), undefined);
		assert.equal(resolveImageSrc("file:///home/user/a.png"), undefined);
	});
});
