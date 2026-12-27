// What is read of an env file, and that nothing but Studio's own keys is ever answered.
import assert from "node:assert/strict";
import { it } from "node:test";
import { ServerKeys, valueIn } from "../keys.ts";

it("reads a key as an env file writes it", () => {
	const text = "# media\nOTHER=x\nexport CAPI_API_KEY=\"a=b\"\r\n";
	assert.equal(valueIn(text, "CAPI_API_KEY"), "a=b");
	assert.equal(valueIn("CAPI_API_KEY=", "CAPI_API_KEY"), undefined);
	assert.equal(valueIn("MY_CAPI_API_KEY=x", "CAPI_API_KEY"), undefined);
});

it("answers no other name of the server's environment", async () => {
	process.env.STUDIO_TEST_PASSWORD = "x";
	assert.equal(await new ServerKeys().value("STUDIO_TEST_PASSWORD"), undefined);
	assert.ok(!(await new ServerKeys().names()).includes("STUDIO_TEST_PASSWORD"));
	delete process.env.STUDIO_TEST_PASSWORD;
});
