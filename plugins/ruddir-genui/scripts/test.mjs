// Runs the test files given in a copy of the plugin that stands beside its `node_modules`, as an installed plugin does:
// Pi Roam (1.12) refuses to build a plugin's imports of its contracts when it lies in that plugin's own `node_modules`.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const from = resolve(import.meta.dirname, "..");
const folder = mkdtempSync(join(tmpdir(), "ruddir-genui-test-"));
const copy = join(folder, "ruddir-genui");
try {
	cpSync(from, copy, { recursive: true, filter: (path) => !/\/(node_modules|\.git)$/.test(path) });
	symlinkSync(join(from, "node_modules"), join(folder, "node_modules"));
	const { status } = spawnSync(
		process.execPath,
		[
			"--disable-warning=ExperimentalWarning",
			"--import",
			"@earendil-works/pi-roam/v1/testing/register",
			"--test",
			"--test-timeout=120000",
			"--test-force-exit",
			...process.argv.slice(2),
		],
		{ cwd: copy, stdio: "inherit" },
	);
	process.exitCode = status ?? 1;
} finally {
	rmSync(folder, { recursive: true, force: true });
}
