// Where a word lies on disk below a folder: no key and no token may.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** The files below `folder` that have `word` in them. */
export async function tracesOf(word: string, folder: string): Promise<readonly string[]> {
	const found: string[] = [];
	for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile()) continue;
		const path = join(entry.parentPath, entry.name);
		const bytes = await readFile(path).catch(() => undefined); // gone since it was listed
		if (bytes?.includes(word) === true) found.push(path);
	}
	return found;
}
