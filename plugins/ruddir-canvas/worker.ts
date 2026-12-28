// Worker (agent) side of ruddir.canvas: exposes native Pi tools backed by blood-canvasd /mcp.

import {
	agentTool,
	arr,
	bool,
	defineFacet,
	num,
	obj,
	opt,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import {
	answered,
	defineTool,
	switchedTools,
	switchesTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { BLOOD_CANVASD_URL, CANVAS_SWITCHES, CanvasToolsKind } from "./contract.ts";

export const GET_BASIC_INFO = agentTool(CanvasToolsKind.name, "get_basic_info");
export const CREATE_ARTBOARD = agentTool(CanvasToolsKind.name, "create_artboard");
export const WRITE_HTML = agentTool(CanvasToolsKind.name, "write_html");
export const UPDATE_STYLES = agentTool(CanvasToolsKind.name, "update_styles");
export const GET_JSX = agentTool(CanvasToolsKind.name, "get_jsx");
export const FINISH_WORKING = agentTool(CanvasToolsKind.name, "finish_working_on_nodes");
export const UNDO = agentTool(CanvasToolsKind.name, "undo");

/** Code mode refuses a tool that names no schema for its answer: the call worked and still threw. */
const ANSWER = str();

async function callMcp(name: string, args: Record<string, unknown>): Promise<string> {
	const res = await fetch(`${BLOOD_CANVASD_URL}/mcp`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		signal: AbortSignal.timeout(8_000),
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: Date.now(),
			method: "tools/call",
			params: { name, arguments: args },
		}),
	});
	if (!res.ok) {
		throw new Error(`blood-canvasd /mcp returned HTTP ${res.status}`);
	}
	const payload = (await res.json()) as {
		result?: { content?: Array<{ type: string; text?: string }>; isError?: boolean };
		error?: { message?: string };
	};
	if (payload.error) {
		throw new Error(payload.error.message ?? "MCP error");
	}
	const text = payload.result?.content?.[0]?.text ?? "";
	if (payload.result?.isError) {
		throw new Error(text || `Tool ${name} failed`);
	}
	return text;
}

export default defineFacet((_host, self) => {
	switchedTools(self, CanvasToolsKind, [
		defineTool({
			name: GET_BASIC_INFO,
			description: "Read the Blood Canvas revision, artboards, CSS design tokens, and active working nodes.",
			parameters: obj({}),
			structuredOutputSchema: ANSWER,
			execute: async () => answered(await callMcp("get_basic_info", {})),
		}),
		defineTool({
			name: CREATE_ARTBOARD,
			description: "Create a new HTML/CSS artboard on the Blood Canvas (auto-placed if x/y omitted).",
			parameters: obj({
				name: opt(str()),
				x: opt(num()),
				y: opt(num()),
				width: opt(num()),
				height: opt(num()),
				html: opt(str()),
				css: opt(str()),
				actor: opt(str()),
			}),
			structuredOutputSchema: ANSWER,
			execute: async (input) => answered(await callMcp("create_artboard", input as Record<string, unknown>)),
		}),
		defineTool({
			name: WRITE_HTML,
			description: "Replace or append HTML inside an existing Blood Canvas artboard.",
			parameters: obj({
				targetNodeId: str(),
				html: str(),
				mode: opt(str()),
				actor: opt(str()),
			}),
			structuredOutputSchema: ANSWER,
			execute: async (input) => answered(await callMcp("write_html", input as Record<string, unknown>)),
		}),
		defineTool({
			name: UPDATE_STYLES,
			description: "Update or append CSS styles on an artboard.",
			parameters: obj({
				targetNodeId: opt(str()),
				css: opt(str()),
				replace: opt(bool()),
				updates: opt(arr(unknown())),
				actor: opt(str()),
			}),
			structuredOutputSchema: ANSWER,
			execute: async (input) => answered(await callMcp("update_styles", input as Record<string, unknown>)),
		}),
		defineTool({
			name: GET_JSX,
			description: "Export a Blood Canvas artboard as clean React JSX.",
			parameters: obj({
				nodeId: str(),
			}),
			structuredOutputSchema: ANSWER,
			execute: async (input) => answered(await callMcp("get_jsx", input as Record<string, unknown>)),
		}),
		defineTool({
			name: FINISH_WORKING,
			description: "Clear the coral 'Agent working…' pulse on the given artboard IDs (or all if omitted).",
			parameters: obj({
				nodeIds: opt(arr(str())),
			}),
			structuredOutputSchema: ANSWER,
			execute: async (input) => answered(await callMcp("finish_working_on_nodes", input as Record<string, unknown>)),
		}),
		defineTool({
			name: UNDO,
			description: "Undo the most recent Blood Canvas change (optionally filtered to one actor).",
			parameters: obj({
				actor: opt(str()),
			}),
			structuredOutputSchema: ANSWER,
			execute: async (input) => answered(await callMcp("undo", input as Record<string, unknown>)),
		}),
	]);

	switchesTools(self, CanvasToolsKind, {
		description: "Blood Canvas: Paper-compatible HTML/CSS design canvas backed by local blood-canvasd.",
		instructions: "Create artboards with create_artboard, refine with write_html/update_styles, and call finish_working_on_nodes when done.",
		names: CANVAS_SWITCHES,
		seed: "Blood Canvas",
	});
});
