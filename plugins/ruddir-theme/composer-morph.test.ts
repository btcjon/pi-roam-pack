import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { shouldDelegateComposerFocus, shouldExpandComposer, shortenPlanLabel } from "./composer-morph.ts";

it("stays a compact 1-line pill when empty with no chips", () => {
	assert.equal(
		shouldExpandComposer({
			empty: true,
			hasChips: false,
			text: "",
			currentlyExpanded: false,
			lineCount: 1,
		}),
		false,
	);
	assert.equal(
		shouldExpandComposer({
			empty: true,
			hasChips: false,
			text: "",
			currentlyExpanded: true,
			lineCount: 1,
		}),
		false,
	);
});

it("stays a compact 1-line pill for short single-line text", () => {
	assert.equal(
		shouldExpandComposer({
			empty: false,
			hasChips: false,
			text: "Message Mia",
			currentlyExpanded: false,
			lineCount: 1,
		}),
		false,
	);
});

it("expands when text contains an explicit newline", () => {
	assert.equal(
		shouldExpandComposer({
			empty: false,
			hasChips: false,
			text: "Line one\nLine two",
			currentlyExpanded: false,
			lineCount: 1,
		}),
		true,
	);
	assert.equal(
		shouldExpandComposer({
			empty: false,
			hasChips: false,
			text: "Line one\n",
			currentlyExpanded: false,
			lineCount: 1,
		}),
		true,
	);
});

it("expands when single-line text wraps past 1 visual line", () => {
	assert.equal(
		shouldExpandComposer({
			empty: false,
			hasChips: false,
			text: "Lorem ipsum dolor sit amet consectetur adipiscing elit",
			currentlyExpanded: false,
			lineCount: 2,
		}),
		true,
	);
});

it("expands whenever attachment or mention chips are present, even with no text", () => {
	assert.equal(
		shouldExpandComposer({
			empty: false,
			hasChips: true,
			text: "",
			currentlyExpanded: false,
			lineCount: 1,
		}),
		true,
	);
	assert.equal(
		shouldExpandComposer({
			empty: true,
			hasChips: true,
			text: "",
			currentlyExpanded: false,
			lineCount: 1,
		}),
		true,
	);
});

it("avoids collapse/expand flicker when expanded text still exceeds the pill width", () => {
	// Text is 1 line in the wide expanded card (lineCount: 1), but wider than availablePillWidth (320 - 12 = 308px).
	assert.equal(
		shouldExpandComposer({
			empty: false,
			hasChips: false,
			text: "A long sentence that unwrapped once the composer expanded",
			currentlyExpanded: true,
			lineCount: 1,
			textWidth: 315,
			availablePillWidth: 320,
		}),
		true,
	);

	// Once deleted short enough to comfortably fit inside the pill (<= 308px), it collapses back to the pill.
	assert.equal(
		shouldExpandComposer({
			empty: false,
			hasChips: false,
			text: "Short sentence now",
			currentlyExpanded: true,
			lineCount: 1,
			textWidth: 220,
			availablePillWidth: 320,
		}),
		false,
	);
});

it("leaves clicks inside the prompt native and only delegates outer pill padding clicks", () => {
	const prompt = {
		contains: (node: unknown) => node === prompt || node === childInPrompt,
	};
	const childInPrompt = { closest: () => null };
	const button = { closest: (sel: string) => (sel.includes("button") ? ({} as Element) : null) };
	const chip = { closest: (sel: string) => (sel.includes("[data-chip-id]") ? ({} as Element) : null) };
	const pillPadding = { closest: () => null };

	assert.equal(shouldDelegateComposerFocus({ closest: () => null }, prompt), true);
	assert.equal(shouldDelegateComposerFocus(pillPadding, prompt), true);
	assert.equal(shouldDelegateComposerFocus(childInPrompt, prompt), false);
	assert.equal(shouldDelegateComposerFocus(button, prompt), false);
	assert.equal(shouldDelegateComposerFocus(chip, prompt), false);
});

it("keeps native typography spacing and block layout for the pill prompt placeholder", () => {
	const css = readFileSync(new URL("./composer-morph.css", import.meta.url), "utf8");
	assert.match(css, /scroll-area-module_viewport[\s\S]*?composer-module_scrollContent[\s\S]*?display:\s*block;/);
	assert.match(css, /letter-spacing:\s*normal;/);
	assert.match(css, /word-spacing:\s*normal;/);
	assert.match(css, /min-block-size:\s*var\(--ruddir-pill-inner-size\);/);
	assert.doesNotMatch(css, /document\.addEventListener\("pointerdown"/);
	assert.match(css, /\[data-composer-footer\]\s*\{[\s\S]*?opacity:\s*0\.68;/);
	assert.match(css, /\[data-composer-footer\]:hover,[\s\S]*?\[data-composer-footer\]:focus-within\s*\{[\s\S]*?opacity:\s*1;/);
});

it("shortens verbose provider plan labels without touching unrelated text", () => {
	assert.equal(shortenPlanLabel("Gemini 3.1 Pro (Google AI Ultra plan)"), "Gemini 3.1 Pro (Ultra)");
	assert.equal(shortenPlanLabel("Claude Opus 4.6 (Anthropic Claude plan)"), "Claude Opus 4.6 (Claude)");
	assert.equal(shortenPlanLabel("GPT-5.4 (OpenAI Codex plan)"), "GPT-5.4 (Codex)");
	assert.equal(shortenPlanLabel("Custom Model (Acme Pro plan)"), "Custom Model (Acme Pro)");
	assert.equal(shortenPlanLabel("Claude Opus 4.6"), "Claude Opus 4.6");
	assert.equal(shortenPlanLabel("⚡ 96%"), "⚡ 96%");
});
