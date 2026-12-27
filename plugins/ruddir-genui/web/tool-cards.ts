// The transcript's words for the three tools' calls.

import { agentTool, type FacetSelf } from "@earendil-works/pi-roam/v1";
import { type ToolCard, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { GenuiToolsKind } from "../contract.ts";
import { messages } from "../messages.ts";

const WORDS = {
	render_ui: ["cardRendered", "cardRendering"],
	update_ui: ["cardUpdated", "cardUpdating"],
	guide: ["cardGuide", "cardReading"],
} as const;

export function genuiToolCards(self: FacetSelf): void {
	for (const [tool, [done, running]] of Object.entries(WORDS)) {
		const card: ToolCard = {
			describe: () => ({ kind: "tool", verb: messages.message(done) }),
			running: () => ({ kind: "tool", verb: messages.message(running) }),
			summary: (count) => ({ message: messages.message("cardSteps", count), count }),
		};
		toolCard(self, agentTool(GenuiToolsKind.name, tool), card);
	}
}
