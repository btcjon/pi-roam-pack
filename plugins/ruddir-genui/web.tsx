// The plugin on the page: the blocks of every transcript's answers, for the page's life (`web/fences-hold.tsx`), the
// tools' cards, and the switches of the agents' tools in Settings.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, pageHold, ViewAgendaIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { GENUI_SWITCHES, GenuiToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { FencesHold } from "./web/fences-hold.tsx";
import { genuiToolCards } from "./web/tool-cards.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, FencesHold);
	genuiToolCards(self);
	switchesPage(self, GenuiToolsKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: ViewAgendaIcon,
		switches: GENUI_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			render_ui: { label: messages.message("toolRender"), line: messages.message("toolRenderLine") },
			update_ui: { label: messages.message("toolUpdate") },
			guide: { label: messages.message("toolGuide") },
		},
	});
});
