import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
	injectBaseHref,
	readValidatedImportFile,
	validateImportFilePath,
	validateImportUrl,
} from "./import-validate.ts";

describe("validateImportUrl", () => {
	it("allows valid http and https URLs", () => {
		assert.equal(validateImportUrl("https://example.com").href, "https://example.com/");
		assert.equal(validateImportUrl("https://example.com/pricing?plan=pro").href, "https://example.com/pricing?plan=pro");
		assert.equal(validateImportUrl("http://localhost:3000/demo").href, "http://localhost:3000/demo");
	});

	it("rejects non-http(s) protocols", () => {
		assert.throws(() => validateImportUrl("file:///etc/passwd"), /Blocked URL protocol/);
		assert.throws(() => validateImportUrl("javascript:alert(1)"), /Blocked URL protocol/);
		assert.throws(() => validateImportUrl("data:text/html,<h1>hi</h1>"), /Blocked URL protocol/);
		assert.throws(() => validateImportUrl("ftp://example.com/file.html"), /Blocked URL protocol/);
	});

	it("rejects cloud metadata and link-local hosts", () => {
		assert.throws(() => validateImportUrl("http://169.254.169.254/latest/meta-data/"), /Blocked host/);
		assert.throws(() => validateImportUrl("http://169.254.1.2/"), /Blocked host/);
		assert.throws(() => validateImportUrl("http://metadata.google.internal/computeMetadata/v1/"), /Blocked host/);
		assert.throws(() => validateImportUrl("http://[fe80::1]/"), /Blocked host/);
		assert.throws(() => validateImportUrl("http://[::ffff:169.254.169.254]/"), /Blocked host/);
	});

	it("rejects empty or malformed URLs", () => {
		assert.throws(() => validateImportUrl("   "), /required/);
		assert.throws(() => validateImportUrl("not a url"), /Invalid URL/);
	});
});

describe("injectBaseHref", () => {
	it("injects <base href> inside <head>", () => {
		const html = "<!doctype html><html><head><title>Example</title></head><body>Hi</body></html>";
		const result = injectBaseHref(html, "https://example.com");
		assert.match(result, /<head>\s*<base href="https:\/\/example\.com\/"><title>Example<\/title>/);
	});

	it("keeps existing <base> tag untouched", () => {
		const html = '<html><head><base href="https://cdn.example.com/"></head><body>Hi</body></html>';
		assert.equal(injectBaseHref(html, "https://example.com"), html);
	});

	it("handles HTML fragments without <head>", () => {
		const result = injectBaseHref("<div>Hello</div>", "https://example.com");
		assert.equal(result, '<base href="https://example.com/">\n<div>Hello</div>');
	});
});

describe("validateImportFilePath & readValidatedImportFile", () => {
	let tempDir = "";
	let htmlPath = "";
	let htmPath = "";
	let svgPath = "";
	let txtPath = "";
	let envHtmlPath = "";
	let workTestDir = "";
	let workHtmlPath = "";
	let symlinkEscapePath = "";
	const workRoot = join(homedir(), "work");

	before(async () => {
		tempDir = await mkdtemp(join(tmpdir(), "blood-canvas-test-"));
		htmlPath = join(tempDir, "sample.html");
		htmPath = join(tempDir, "legacy.htm");
		svgPath = join(tempDir, "icon.svg");
		txtPath = join(tempDir, "notes.txt");
		envHtmlPath = join(tempDir, ".env.html");
		symlinkEscapePath = join(tempDir, "escape.html");

		await writeFile(htmlPath, "<h1>Hello from temp dir</h1>", "utf8");
		await writeFile(htmPath, "<h1>HTM</h1>", "utf8");
		await writeFile(svgPath, '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>', "utf8");
		await writeFile(txtPath, "plain text", "utf8");
		await writeFile(envHtmlPath, "SECRET=1", "utf8");
		await symlink("/etc/hosts", symlinkEscapePath);

		workTestDir = await mkdtemp(join(workRoot, ".blood-canvas-unit-"));
		workHtmlPath = join(workTestDir, "page.html");
		await writeFile(workHtmlPath, "<h1>Hello from work</h1>", "utf8");
	});

	after(async () => {
		if (tempDir) await rm(tempDir, { recursive: true, force: true });
		if (workTestDir) await rm(workTestDir, { recursive: true, force: true });
	});

	it("allows .html, .htm, and .svg files under ~/work and OS temp dir", async () => {
		assert.equal(await validateImportFilePath(workHtmlPath), workHtmlPath);
		assert.equal(await validateImportFilePath(htmlPath), htmlPath);
		assert.equal(await validateImportFilePath(htmPath), htmPath);
		assert.equal(await validateImportFilePath(svgPath), svgPath);

		const loaded = await readValidatedImportFile(svgPath);
		assert.equal(loaded.title, "icon.svg");
		assert.equal(loaded.isSvg, true);
		assert.match(loaded.content, /<svg/);
	});

	it("rejects ~/.ssh, .env, .ssh, .config, and .. traversal", async () => {
		await assert.rejects(() => validateImportFilePath("~/.ssh/id_rsa.html"), /Home-relative/);
		await assert.rejects(() => validateImportFilePath(join(homedir(), ".ssh", "config.html")), /Blocked path segment/);
		await assert.rejects(() => validateImportFilePath(join(workRoot, ".env")), /Blocked path segment/);
		await assert.rejects(() => validateImportFilePath(envHtmlPath), /Blocked path segment/);
		await assert.rejects(() => validateImportFilePath(join(workRoot, "app", ".config", "index.html")), /Blocked path segment/);
		await assert.rejects(() => validateImportFilePath(join(workRoot, "..", ".ssh", "foo.html")), /Blocked path segment/);
	});

	it("rejects disallowed extensions and symlink escapes", async () => {
		await assert.rejects(() => validateImportFilePath(txtPath), /Unsupported file extension/);
		await assert.rejects(() => validateImportFilePath("/etc/passwd"), /Unsupported file extension/);
		await assert.rejects(() => validateImportFilePath(symlinkEscapePath), /outside allowed directories/);
	});
});
