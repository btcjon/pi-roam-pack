export function hasHiddenAmountOrRecipient(
	summary: string,
	amountOrTarget: string | undefined,
	details: string | undefined,
): boolean {
	if (!details) return false;
	const visible = `${summary} ${amountOrTarget ?? ""}`.toLowerCase();
	const amounts = details.match(/\$[0-9][0-9,]*(?:\.[0-9]{1,2})?/g) ?? [];
	for (const a of amounts) {
		if (!visible.includes(a.toLowerCase())) return true;
	}
	const emails = details.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [];
	for (const e of emails) {
		if (!visible.includes(e.toLowerCase())) return true;
	}
	return false;
}

/** Starts the note of a "Discuss" answer, which is stored as not approved: agents read that Owner hasn't decided. */
const DISCUSS_PREFIX = "Not decided yet, Owner wants to discuss: ";

export function discussNote(text: string): string {
	return `${DISCUSS_PREFIX}${text.trim()}`;
}

/** The words of a "Discuss" answer; undefined for any other note. */
export function discussText(note: string | undefined): string | undefined {
	return note?.startsWith(DISCUSS_PREFIX) ? note.slice(DISCUSS_PREFIX.length) : undefined;
}

const COMMAND_START =
	/^(?:\$ |#!|\.{0,2}\/[\w.-]+(?:\/[\w.-]+)*(?:\s|$)|(?:[A-Z_][A-Z0-9_]*=\S+\s+)*(?:sudo|git|gh|npm|npx|pnpm|yarn|bun|bunx|node|python3?|pip3?|docker|kubectl|systemctl|curl|wget|ssh|scp|rsync|rm|mv|cp|chmod|chown|psql|sqlite3|terraform|wrangler|fly|vercel|pi-roam|bash|sh)\s+(?:-|[^\s]*[/.:@=-]|(?:push|pull|run|exec|install|deploy|delete|restart|stop|start|publish|release|pr|apply|rm|reset|status|commit|merge|checkout)\b))/;

/** Whether `details` starts like a shell command, so it is shown in the code font. */
export function looksLikeCommand(details: string): boolean {
	return COMMAND_START.test(details.trimStart());
}
