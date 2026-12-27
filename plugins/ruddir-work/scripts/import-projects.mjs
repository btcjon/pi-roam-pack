#!/usr/bin/env node
// Offline import script for ~/.config/pi/projects/*.md -> WorkProject JSON.
// Never touches the live Pi server. Running it twice with the same cards changes nothing.
//
// Usage:
//   node scripts/import-projects.mjs [--dir ~/.config/pi/projects] [--existing <file.json>] [--out <file.json>] [--dry-run]

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseProjectCard, planProjectImport } from "../projects.ts";

function parseArgs(argv) {
	const args = {
		dir: join(homedir(), ".config/pi/projects"),
		existing: undefined,
		out: undefined,
		dryRun: false,
	};
	for (let i = 0; i < argv.length; i += 1) {
		const a = argv[i];
		if (a === "--dir") args.dir = argv[++i];
		else if (a === "--existing") args.existing = argv[++i];
		else if (a === "--out") args.out = argv[++i];
		else if (a === "--dry-run") args.dryRun = true;
		else if (a === "--help" || a === "-h") {
			console.log(
				"Usage: node scripts/import-projects.mjs [--dir <path>] [--existing <file.json>] [--out <file.json>] [--dry-run]",
			);
			process.exit(0);
		} else {
			throw new Error(`Unknown argument: ${a}`);
		}
	}
	return args;
}

export function loadCardsFromDir(dir) {
	const files = readdirSync(dir)
		.filter((name) => name.endsWith(".md"))
		.sort((a, b) => a.localeCompare(b));
	return files.map((file) => {
		const full = join(dir, file);
		const slug = basename(file, ".md");
		const markdown = readFileSync(full, "utf8");
		const fallbackUpdatedAt = statSync(full).mtime.toISOString();
		return parseProjectCard(slug, markdown, fallbackUpdatedAt);
	});
}

function readExistingProjects(file) {
	if (!file || !existsSync(file)) return [];
	const parsed = JSON.parse(readFileSync(file, "utf8"));
	if (Array.isArray(parsed)) return parsed;
	if (parsed && Array.isArray(parsed.projects)) return parsed.projects;
	throw new Error(`Expected a project array or { projects: [...] } in ${file}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	const args = parseArgs(process.argv.slice(2));
	const existingPath = args.existing ?? (args.out && existsSync(args.out) ? args.out : undefined);
	const existing = readExistingProjects(existingPath);
	const incoming = loadCardsFromDir(args.dir);
	const nowIso = new Date().toISOString();
	const plan = planProjectImport(existing, incoming, nowIso);

	const payload = JSON.stringify({ projects: plan.projects }, null, 2) + "\n";

	if (args.dryRun || !args.out) {
		process.stdout.write(payload);
	} else {
		const prev = existsSync(args.out) ? readFileSync(args.out, "utf8") : undefined;
		if (prev !== payload) {
			mkdirSync(dirname(args.out), { recursive: true });
			writeFileSync(args.out, payload, "utf8");
		}
	}

	console.error(
		`import-projects: ${plan.added.length} added, ${plan.updated.length} updated, ${plan.unchanged.length} unchanged (${plan.projects.length} total)`,
	);
}
