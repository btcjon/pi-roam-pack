// Keeps what a page case drew as a page of its own, to look at: only with `GENUI_SNAPSHOTS=<folder>`.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export async function keepSnapshot(name: string, html: string): Promise<void> {
	const folder = process.env.GENUI_SNAPSHOTS;
	if (folder === undefined) return;
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, `${name}.html`), html);
}
