// Pure helpers for `ruddir.checkpoints`: side-effect-free git tree snapshotting via a temporary index file.

export type SnapshotExec = (
	cmd: string,
	opts: { cwd?: string; timeoutMs?: number },
) => Promise<{ readonly exitCode: number; readonly stdout: string }>;

/** Runs a side-effect-free `git write-tree` snapshot using a temporary index file. Returns null if not a git repo. */
export async function captureGitTreeSnapshot(
	exec: SnapshotExec,
	cwd: string,
): Promise<{ readonly treeHash: string; readonly headRef: string } | null> {
	// Capture current working tree + untracked (non-ignored) files into an isolated temporary index file,
	// write a git tree object, and immediately remove the temp index file — leaving HEAD, index, and stash untouched.
	const script = [
		"set -e",
		"git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 42",
		'head_ref=$(git symbolic-ref --short HEAD 2>/dev/null || git rev-parse --short HEAD 2>/dev/null || echo "unborn")',
		'tmp_dir="$TMPDIR"; [ -n "$tmp_dir" ] || tmp_dir=/tmp',
		'tmp_idx=$(mktemp "$tmp_dir/pi-ckpt-idx.XXXXXX")',
		"trap 'rm -f \"$tmp_idx\"' EXIT",
		'if git rev-parse --verify HEAD >/dev/null 2>&1; then GIT_INDEX_FILE="$tmp_idx" git read-tree HEAD; fi',
		'GIT_INDEX_FILE="$tmp_idx" git add -A',
		'tree=$(GIT_INDEX_FILE="$tmp_idx" git write-tree)',
		'printf "%s\\n%s\\n" "$tree" "$head_ref"',
	].join("; ");

	const res = await exec(script, { cwd, timeoutMs: 15_000 });
	if (res.exitCode !== 0) return null;
	const [treeHash = "", headRef = ""] = res.stdout.trim().split("\n");
	if (!/^[0-9a-f]{7,64}$/i.test(treeHash.trim())) return null;
	return { treeHash: treeHash.trim(), headRef: headRef.trim() };
}
