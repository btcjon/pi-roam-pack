// The agents' side: a short prompt section, and the three tools, each while its switch is on.

import {
	agentTool,
	arr,
	bool,
	type Ctx,
	contribute,
	defineFacet,
	described,
	int,
	obj,
	opt,
	type PiRoamPrincipal,
	str,
	union,
	unknown,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { CODEMODE_TOOL_NAME, chord, defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	HarnessPlugins,
	switchedTools,
	switchesTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { GENUI_SWITCHES, GenuiToolsKind, Patches, RenderedUi, SurfaceId } from "./contract.ts";
import type { Json } from "./core/model.ts";
import { readUi } from "./core/read.ts";
import { GUIDE } from "./guide.ts";
import { genuiPlugin } from "./plugin.ts";

export const RENDER = agentTool(GenuiToolsKind.name, "render_ui");
export const UPDATE = agentTool(GenuiToolsKind.name, "update_ui");
export const GUIDE_TOOL = agentTool(GenuiToolsKind.name, "guide");

export default defineFacet((host, self) => {
	contribute(host, genuiPlugin.id("prompt"), (part) => {
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: genuiPlugin.id("prompt"),
				sections: [
					section("ruddir-genui", ({ agent }) => {
						const has = (tool: string) => agent.callable.some(({ name }) => name === tool);
						return agent.tools.some(({ name }) => name === CODEMODE_TOOL_NAME) && has(GUIDE_TOOL)
							? sectionText(has(RENDER) && has(UPDATE))
							: undefined;
					}),
				],
			}),
		]);
	});
	switchedTools(self, GenuiToolsKind, [renderTool(), updateTool(), guideTool()]);
	switchesTools(self, GenuiToolsKind, {
		description: "Live UI in your answers: render one, change it in place, and the guide to its components.",
		instructions: "Read guide({}) once before your first UI.",
		names: GENUI_SWITCHES,
		seed: "Ruddir GenUI",
	});
});

export function sectionText(renders: boolean): string {
	return `Your answers can hold live UI: a fenced block with the language \`openui\` (OpenUI Lang, shortest), \`a2ui\` (A2UI v1.0 JSON) or \`dsh-ui\` draws in place.
- Before your first one in a conversation, read \`${GUIDE_TOOL}({})\`.${
		renders
			? `
- For a UI that will change (progress, results coming in), call \`${RENDER}\`, put the \`block\` it answers in your answer, and change it with \`${UPDATE}\`.`
			: ""
	}
- Use one where the core of the answer is a comparison, figures, a decision, a form or steps; plain prose for everything else.
- A message starting with \`[genui-action]\` is the person pressing something in it: act on it as on their words.`;
}

const Problems = opt(arr(str()));

function renderTool() {
	return defineTool({
		name: RENDER,
		description:
			"Renders a UI kept on the server: OpenUI Lang as text, or A2UI v1.0 (a message, a list of them, or JSON text). " +
			"Answers `{ ok: true, surface, block }`: put `block` in your answer exactly as it is, that is where it shows. " +
			"`{ ok: false, errors }`: nothing was rendered; fix and call again. Pass `surface` to replace one you rendered.",
		parameters: obj({
			ui: described(union([str(), unknown()]), "OpenUI Lang, or A2UI v1.0 as JSON or its text."),
			surface: opt(described(SurfaceId, "A UI of this session to replace.")),
		}),
		structuredOutputSchema: obj({
			ok: bool(),
			surface: opt(str()),
			block: opt(str()),
			format: opt(str()),
			errors: Problems,
		}),
		// The id is the call's own, so a call run again after a restart renders the same UI.
		replay: "safe",
		execute: async ({ ui, surface: given }, api, context) => {
			const { format, surface: content, errors } = readUi(ui);
			if (content === undefined || errors.length > 0) return answered({ ok: false, errors: [...errors] });
			const surface =
				given ??
				`ui_${String(api.taskId)
					.replace(/[^A-Za-z0-9_-]/g, "")
					.slice(-60)
					.padStart(4, "0")}`;
			await chord(
				async (ctx) => (await writing(surface, ctx)).render({ surface: content as unknown as Json }, ctx),
				context,
			);
			return answered({ ok: true, surface, block: blockOf(surface), format });
		},
	});
}

export const blockOf = (surface: string): string => `\`\`\`a2ui\n{"surface":"${surface}"}\n\`\`\``;

function updateTool() {
	return defineTool({
		name: UPDATE,
		description:
			"Changes a rendered UI's data in place, on every screen showing it. `patches` run in order, all or none: " +
			'`{ op: "set" | "append" | "remove", path, value }`, `path` as the UI binds it, such as `/rows/0/2` ' +
			"(`$rows` in OpenUI Lang is `/rows`). `append` adds to a list, or text to a text. Answers `{ ok, revision }`.",
		parameters: obj({ surface: described(SurfaceId, "From render_ui."), patches: Patches }),
		structuredOutputSchema: obj({ ok: bool(), revision: int() }),
		// Not replay safe: an append run twice would add twice.
		execute: async ({ surface, patches }, _api, context) => {
			const { revision } = await chord(
				async (ctx) => (await writing(surface, ctx)).change({ patches }, ctx),
				context,
			);
			return answered({ ok: true, revision });
		},
	});
}

async function writing(surface: string, ctx: Ctx<PiRoamPrincipal>) {
	if (ctx.principal?.kind !== "worker") throw new Error("genui: only a session's agents render");
	const ui = withTicks(await ctx.get(RenderedUi, { session: ctx.principal.session, surface }), "write");
	if (ui === undefined) throw new Error("genui: this session's agents may not render here");
	return ui;
}

function guideTool() {
	return defineTool({
		name: GUIDE_TOOL,
		description: "How to write a UI, and every component with its fields. Read it once, before your first one.",
		parameters: obj({}),
		structuredOutputSchema: obj({ text: str() }),
		replay: "safe",
		execute: async () => answered({ text: GUIDE }),
	});
}
