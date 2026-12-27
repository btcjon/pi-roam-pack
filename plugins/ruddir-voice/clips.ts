// The voices' recorded samples as HTTP answers. Only names of offered voices reach the disk.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { HttpResponse } from "@earendil-works/pi-roam/v1/server";
import { voiceOfClip } from "./contract.ts";

const NOT_FOUND: HttpResponse = { kind: "error", status: 404 };

/** The sample `file` names (`cedar.mp3`) from the folder `dir`; 404 for any other name and for one not recorded. */
export async function clipResponse(file: string | undefined, dir: string): Promise<HttpResponse> {
	const voice = voiceOfClip(file);
	if (voice === undefined) return NOT_FOUND;
	let bytes: Buffer;
	try {
		bytes = await readFile(join(dir, `${voice}.mp3`));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return NOT_FOUND;
		throw error;
	}
	return {
		kind: "bytes",
		mime: "audio/mpeg",
		size: bytes.length,
		// WebKit reads media in ranges, and plays none without them.
		ranges: true,
		inline: true,
		read: async (offset, length) => bytes.subarray(offset, offset + length),
		headers: { "Cache-Control": "private, max-age=3600" },
	};
}
