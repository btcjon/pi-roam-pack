// Which chat messages are machine notes, and the attribute that lets quiet.css fold them to one line. The transcript's
// DOM says who sent a message (`data-transcript-user`) but not what kind it is, so its first words decide.

/** Agents of this session and plugins. People's messages ("own", "person") are never looked at. */
const SENT_BY_MACHINE = ':is([data-transcript-user="subagent"], [data-transcript-user="plugin"])';
const NOTE = /^\s*\[(?:offload\]|scratchpad\]|Routine: )/;

export const isNote = (text: string): boolean => NOTE.test(text);

const REPORT = /^\s*\[offload\] Task \S+ ".*" (\w+) after ((?:\d+[a-z]+)+) \(/;

/** How a task ended, from "[offload] Task t1 "Title" done after 37s (7 turns…"; nothing to say for any other note. */
export function endOf(text: string): { readonly took: string; readonly trouble: boolean } {
	const [, status, took = ""] = REPORT.exec(text) ?? [];
	return { took, trouble: status !== undefined && status !== "done" };
}

const senderOf = (message: Element) => message.querySelector<HTMLElement>(":scope > * > [data-transcript-sender]");
/** What takes the press and the focus: the agent's name, else the line itself (a plugin's has no button). */
const pressOf = (sender: HTMLElement) => sender.querySelector<HTMLElement>("button") ?? sender;

function fold(message: Element, sender: HTMLElement, closed: boolean): void {
	message.setAttribute("data-ruddir-note", closed ? "closed" : "open");
	const press = pressOf(sender);
	press.setAttribute("aria-expanded", String(!closed));
	if (press !== sender) return;
	sender.setAttribute("role", "button");
	sender.tabIndex = 0;
}

function checkMessage(message: Element): void {
	if (message.hasAttribute("data-ruddir-note")) return;
	const sender = senderOf(message);
	if (sender === null) return;
	const text = sender.nextElementSibling?.textContent ?? "";
	if (!isNote(text)) {
		message.setAttribute("data-ruddir-note", "none");
		return;
	}
	const { took, trouble } = endOf(text);
	sender.setAttribute("data-ruddir-took", took);
	sender.toggleAttribute("data-ruddir-trouble", trouble);
	fold(message, sender, true);
}

/** Folds the notes drawn since the last call. Anything it doesn't recognise is marked "none" so it isn't re-scanned. */
export function foldNew(root: ParentNode): void {
	if (root instanceof Element && root.matches(`${SENT_BY_MACHINE}:not([data-ruddir-note])`)) checkMessage(root);
	for (const message of root.querySelectorAll(`${SENT_BY_MACHINE}:not([data-ruddir-note])`)) checkMessage(message);
}

/** A press on a folded note opens it; on an open one's sender line, beside the agent's name, it folds it again. */
function onPress(event: Event): void {
	if (!(event.target instanceof Element)) return;
	const message = event.target.closest("[data-ruddir-note]");
	const sender = message && senderOf(message);
	// A note a search leads to is shown whole (quiet.css).
	if (!message || !sender || message.closest("[data-reveal-entry]")) return;
	const closed = message.getAttribute("data-ruddir-note") === "closed";
	if (!closed && (!sender.contains(event.target) || event.target.closest("button"))) return;
	event.preventDefault();
	event.stopPropagation();
	fold(message, sender, !closed);
}

function onKey(event: KeyboardEvent): void {
	if (event.key !== "Enter" && event.key !== " ") return;
	// A real button turns the key into a press by itself.
	if (event.target instanceof Element && event.target.matches("[data-ruddir-note] [data-transcript-sender]"))
		onPress(event);
}

/** Keeps `document`'s notes folded until the answer is called, which shows them whole again. */
export function keepFolded(): () => void {
	// Before the next paint, so a note never flashes up whole.
	const observer = new MutationObserver((records) => {
		for (const record of records) {
			for (const node of record.addedNodes) {
				if (node instanceof Element) foldNew(node);
			}
		}
	});
	observer.observe(document.body, { childList: true, subtree: true });
	document.addEventListener("click", onPress, true);
	document.addEventListener("keydown", onKey, true);
	foldNew(document);
	return () => {
		observer.disconnect();
		document.removeEventListener("click", onPress, true);
		document.removeEventListener("keydown", onKey, true);
		for (const message of document.querySelectorAll("[data-ruddir-note]")) {
			message.removeAttribute("data-ruddir-note");
			const sender = senderOf(message);
			if (sender === null) continue;
			pressOf(sender).removeAttribute("aria-expanded");
			sender.removeAttribute("data-ruddir-took");
			sender.removeAttribute("data-ruddir-trouble");
			sender.removeAttribute("role");
			sender.removeAttribute("tabindex");
		}
	};
}
