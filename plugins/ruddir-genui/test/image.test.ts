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
hero = Image("/home/dev/work/wake-xray/brand/logos-opus-free/yardfile-opus-sheet.png", "YardFile sheet", "Logo options")
pair = Grid([Image("/tmp/a.webp", "A"), Image("https://example.com/b.jpg", "B", "Remote")], 2)`;
		assert.equal(formatOf(lang), "openui");
		const { format, surface, errors } = readUi(lang);
		assert.deepEqual([format, errors], ["openui", []]);
		const byId = Object.fromEntries(surface!.components.map((c) => [c.id, c]));
		assert.deepEqual(byId.hero, {
			id: "hero",
			component: "Image",
			url: "/home/dev/work/wake-xray/brand/logos-opus-free/yardfile-opus-sheet.png",
			description: "YardFile sheet",
			caption: "Logo options",
		});
		assert.equal(byId.pair?.component, "Grid");
		assert.equal(byId.pair?.cols, 2);
		const gridChildren = byId.pair?.children as string[];
		assert.equal(gridChildren.length, 2);
		assert.equal(byId[gridChildren[0]!]?.url, "/tmp/a.webp");
		assert.equal(byId[gridChildren[1]!]?.url, "https://example.com/b.jpg");
		assert.equal(byId[gridChildren[1]!]?.caption, "Remote");
	});

	it("recognizes standalone root = Image(...) and validates required url", () => {
		const ok = `root = Image("/tmp/preview.png", "Preview")`;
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

	it("parses exact Opus Round 3 block with Text h3 and Image", () => {
		const lang = `root = Column([r3Title, r3Img])
r3Title = Text("### Opus Round 3", "h3")
r3Img = Image("/home/dev/work/wake-xray/brand/logos-opus-round3/yardfile-opus-r3-sheet.png", "Opus Round 3", "1. Dog-Ear")`;
		assert.equal(formatOf(lang), "openui");
		const { format, surface, errors } = readUi(lang);
		assert.deepEqual([format, errors], ["openui", []]);
		const byId = Object.fromEntries(surface!.components.map((c) => [c.id, c]));
		assert.deepEqual(byId.r3Img, {
			id: "r3Img",
			component: "Image",
			url: "/home/dev/work/wake-xray/brand/logos-opus-round3/yardfile-opus-r3-sheet.png",
			description: "Opus Round 3",
			caption: "1. Dog-Ear",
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
			"/home/dev/work/wake-xray/brand/logos-opus-free/yardfile-opus-sheet.png",
			"/tmp/screenshot.webp",
			"/tmp/photo.JPG",
			"/home/dev/.local/share/pi/studio/render.jpeg",
			"/home/dev/work/demo/anim.gif",
		];
		for (const p of allowed) {
			const res = checkLocalImagePath(p);
			assert.equal(res.ok, true, `expected allowed: ${p}`);
		}
	});

	it("rejects traversal, secret dirs, .env, .svg, non-images, and prefix bypasses", () => {
		const rejected = [
			"/home/dev/work/../.ssh/id_rsa.png",
			"/home/dev/work/a/../../etc/passwd.png",
			"/tmp/../home/dev/.config/secret.png",
			"/home/dev/.ssh/key.png",
			"/home/dev/.config/pi/keys.png",
			"/home/dev/work/.env",
			"/home/dev/work/.env.png",
			"/home/dev/work/.env.local/shot.png",
			"/home/dev/work/credentials.png",
			"/home/dev/work/logo.svg",
			"/tmp/xss.SVG",
			"/tmp/notes.txt",
			"/home/dev/work/index.html",
			"/home/dev/work/data.json",
			"/home/dev/work2/secret.png",
			"relative/path.png",
			"//evil.com/a.png",
			"/tmp/bad\0name.png",
			"/tmp/win\\path.png",
		];
		for (const p of rejected) {
			const res = checkLocalImagePath(p);
			assert.equal(res.ok, false, `expected rejected: ${p}`);
		}
	});

	it("validates realpath-resolved targets strictly against allowed roots", () => {
		const roots = ["/home/dev/work/", "/tmp/"];
		assert.equal(isAllowedRealPath("/home/dev/work/a.png", roots), true);
		assert.equal(isAllowedRealPath("/home/dev/work2/a.png", roots), false);
		assert.equal(isAllowedRealPath("/home/dev/.ssh/a.png", roots), false);
		assert.equal(isAllowedRealPath("/tmp/a.svg", roots), false);
		assert.equal(isAllowedRealPath("/etc/a.png", roots), false);
	});

	it("resolves browser <img src> safely and matches genuiPlugin.route('img')", () => {
		assert.equal(IMAGE_ROUTE, genuiPlugin.route("img"));
		assert.equal(IMAGE_ROUTE, "/x/ruddir.genui/img");

		assert.equal(
			resolveImageSrc("/home/dev/work/wake-xray/brand/logos-opus-free/yardfile-opus-sheet.png"),
			`${IMAGE_ROUTE}?path=${encodeURIComponent("/home/dev/work/wake-xray/brand/logos-opus-free/yardfile-opus-sheet.png")}`,
		);
		assert.equal(
			resolveImageSrc("/tmp/shot.webp"),
			`${IMAGE_ROUTE}?path=${encodeURIComponent("/tmp/shot.webp")}`,
		);
		assert.equal(
			resolveImageSrc("/tmp/shot.webp", `${IMAGE_ROUTE}?pi-roam-token=tok123`),
			`${IMAGE_ROUTE}?pi-roam-token=tok123&path=${encodeURIComponent("/tmp/shot.webp")}`,
		);
		assert.equal(
			resolveImageSrc(`${IMAGE_ROUTE}?path=%2Ftmp%2Fshot.webp`, `${IMAGE_ROUTE}?pi-roam-token=tok123`),
			`${IMAGE_ROUTE}?pi-roam-token=tok123&path=%2Ftmp%2Fshot.webp`,
		);
		assert.equal(
			resolveImageSrc(`${IMAGE_ROUTE}?pi-roam-token=already&path=%2Ftmp%2Fshot.webp`, `${IMAGE_ROUTE}?pi-roam-token=tok123`),
			`${IMAGE_ROUTE}?pi-roam-token=already&path=%2Ftmp%2Fshot.webp`,
		);
		assert.equal(needsSignedImageUrl("/tmp/shot.webp"), true);
		assert.equal(needsSignedImageUrl(`${IMAGE_ROUTE}?path=%2Ftmp%2Fshot.webp`), true);
		assert.equal(needsSignedImageUrl(`${IMAGE_ROUTE}?pi-roam-token=already&path=%2Ftmp%2Fshot.webp`), false);
		assert.equal(needsSignedImageUrl("https://example.com/pic.png"), false);
		assert.equal(needsSignedImageUrl("data:image/png;base64,iVBORw0KGgo="), false);
		assert.equal(needsSignedImageUrl("/home/dev/work/logo.svg"), false);

		assert.equal(resolveImageSrc("https://example.com/pic.png"), "https://example.com/pic.png");
		assert.equal(resolveImageSrc("data:image/png;base64,iVBORw0KGgo="), "data:image/png;base64,iVBORw0KGgo=");
		assert.equal(resolveImageSrc("/x/ruddir.genui/img?path=abc"), "/x/ruddir.genui/img?path=abc");

		// Rejected browser sources
		assert.equal(resolveImageSrc("/home/dev/work/logo.svg"), undefined);
		assert.equal(resolveImageSrc("/home/dev/.ssh/key.png"), undefined);
		assert.equal(resolveImageSrc("/etc/passwd"), undefined);
		assert.equal(resolveImageSrc("data:image/svg+xml,<svg></svg>"), undefined);
		assert.equal(resolveImageSrc("javascript:alert(1)"), undefined);
		assert.equal(resolveImageSrc("http://insecure.example/a.png"), undefined);
		assert.equal(resolveImageSrc("file:///tmp/a.png"), undefined);
	});
});
