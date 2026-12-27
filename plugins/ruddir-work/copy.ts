// Copying, also where the page may not use the clipboard's own API (plain http, an embedded view that refuses it).

/** Copies a text; answers whether it did. */
export async function copyText(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return copyBySelection(text);
	}
}

function copyBySelection(text: string): boolean {
	const before = document.activeElement;
	const field = document.createElement("textarea");
	field.value = text;
	field.readOnly = true;
	// Smaller letters make an iPhone zoom in.
	field.style.cssText = "position:fixed;inset:0 auto auto 0;opacity:0;font-size:16px";
	document.body.append(field);
	try {
		field.focus({ preventScroll: true });
		field.setSelectionRange(0, text.length);
		return document.execCommand("copy");
	} catch {
		return false;
	} finally {
		field.remove();
		if (before instanceof HTMLElement) before.focus({ preventScroll: true });
	}
}
