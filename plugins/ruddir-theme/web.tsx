// The Ruddir look: stylesheets, machine-note folding (`quiet.ts`), and transcript scroll preservation across pane
// reparenting / hide-show (`keep-scroll.ts`). All of it leaves with the plugin when it is turned off.

import "./tokens.css";
import "./components.css";
import "./quiet.css";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect } from "react";
import { keepTranscriptScroll } from "./keep-scroll.ts";
import { keepFolded } from "./quiet.ts";

export default defineFacet((_host, self) => {
	pageHold(self, TranscriptPolish);
});

function TranscriptPolish() {
	useLayoutEffect(() => {
		const stopFold = keepFolded();
		const stopScroll = keepTranscriptScroll();
		return () => {
			stopScroll();
			stopFold();
		};
	}, []);
	return null;
}
