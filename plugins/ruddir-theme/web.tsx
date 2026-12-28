// The Ruddir look: stylesheets, morphing chat composer (`composer-morph.ts`), machine-note folding (`quiet.ts`), and
// transcript scroll preservation across pane reparenting / hide-show (`keep-scroll.ts`). All of it leaves with the
// plugin when it is turned off.

import "./tokens.css";
import "./components.css";
import "./composer-morph.css";
import "./quiet.css";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect } from "react";
import { keepComposerMorphed } from "./composer-morph.ts";
import { keepTranscriptScroll } from "./keep-scroll.ts";
import { keepFolded } from "./quiet.ts";

export default defineFacet((_host, self) => {
	pageHold(self, TranscriptPolish);
});

function TranscriptPolish() {
	useLayoutEffect(() => {
		const stopMorph = keepComposerMorphed();
		const stopFold = keepFolded();
		const stopScroll = keepTranscriptScroll();
		return () => {
			stopScroll();
			stopFold();
			stopMorph();
		};
	}, []);
	return null;
}
