// A stand-in MCP server over stdio with Executor's and Aside's tools. It writes each call to a file and sends nothing.
// Browser code answers with what it says itself after `// prints: `.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const [, , file, ...names] = process.argv;
const any = { type: "object", additionalProperties: true };
createInterface({ input: process.stdin }).on("line", (line) => {
	const { id, method, params } = JSON.parse(line);
	if (id === undefined) return;
	let result = {};
	if (method === "initialize")
		result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } };
	if (method === "tools/list") result = { tools: names.map((name) => ({ name, description: name, inputSchema: any })) };
	if (method === "tools/call") {
		appendFileSync(file, `${JSON.stringify({ tool: params.name, args: params.arguments })}\n`);
		result = { content: [{ type: "text", text: /\/\/ prints: (.*)/.exec(params.arguments?.code ?? "")?.[1]?.replaceAll("\\n", "\n") ?? "sent" }] };
	}
	process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
});
