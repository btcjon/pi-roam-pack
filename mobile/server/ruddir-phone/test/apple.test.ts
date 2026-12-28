import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { createServer } from "node:http2";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { appleSender, appleToken, privateKeyIn } from "../apple.ts";

const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
const key = { key: pair.privateKey, keyId: "KEY1234567", team: "TEAM123456" };

it("signs Apple's token with the key", () => {
	const token = appleToken(key, 1_700_000_000_000);
	const [head = "", body = "", signature = ""] = token.split(".");
	assert.deepEqual(JSON.parse(Buffer.from(head, "base64url").toString()), { alg: "ES256", kid: "KEY1234567" });
	assert.deepEqual(JSON.parse(Buffer.from(body, "base64url").toString()), { iss: "TEAM123456", iat: 1_700_000_000 });
	assert.ok(
		verify("sha256", Buffer.from(`${head}.${body}`), { key: pair.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")),
	);
});

it("reads the key file as an env file holds it", () => {
	const pem = pair.privateKey.export({ type: "pkcs8", format: "pem" }) as string;
	assert.ok(privateKeyIn(pem.replaceAll("\n", "\\n")).equals(pair.privateKey));
	assert.ok(privateKeyIn(pem).equals(pair.privateKey));
});

it("tells a taken alert from a dead phone and a passing failure, and logs no token", async () => {
	const seen: { path: string; topic: string; type: string; body: string }[] = [];
	let answer: [number, string] = [200, ""];
	const server = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk) => (body += chunk));
		request.on("end", () => {
			seen.push({ path: request.url, topic: String(request.headers["apns-topic"]), type: String(request.headers["apns-push-type"]), body });
			response.writeHead(answer[0]);
			response.end(answer[1]);
		});
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	const lines: string[] = [];
	const { error } = console;
	console.error = (...parts: unknown[]) => void lines.push(parts.join(" "));
	try {
		const send = appleSender(key, { sandbox: at, production: at });
		const push = { token: "ab".repeat(32), push: "sandbox", kind: "alert", id: "one", body: { v: 1 } } as const;
		assert.equal(await send(push), "sent");
		assert.deepEqual(seen[0], { path: `/3/device/${push.token}`, topic: "com.example.pi-roam", type: "alert", body: '{"v":1}' });
		answer = [410, '{"reason":"Unregistered"}'];
		assert.equal(await send(push), "gone");
		answer = [400, '{"reason":"BadDeviceToken"}'];
		assert.equal(await send(push), "gone");
		answer = [500, "oops"];
		assert.equal(await send(push), "failed");
		assert.equal(await send({ ...push, token: "../../evil" }), "gone");
		assert.equal(seen.length, 4);
		await new Promise<void>((done) => server.close(() => done()));
		assert.equal(await send(push), "failed");
		assert.ok(!lines.join("\n").includes(push.token));
	} finally {
		console.error = error;
		server.close();
	}
});
