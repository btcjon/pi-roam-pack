// The lines that changed between two texts, each run with a few lines around it.

export type Line = { readonly kind: "add" | "cut" | "same" | "gap"; readonly text: string };

const AROUND = 3;
/** Above this many line pairs the exact answer costs too much: the middle shows as cut, then added. */
const EXACT_MAX = 1_000_000;

export function changesOf(before: string, after: string): Line[] {
	if (before === after) return [];
	const old = before === "" ? [] : before.split("\n");
	const now = after === "" ? [] : after.split("\n");
	let start = 0;
	while (start < old.length && start < now.length && old[start] === now[start]) start += 1;
	let end = 0;
	while (end < old.length - start && end < now.length - start && old.at(-1 - end) === now.at(-1 - end)) end += 1;
	const same = (text: string): Line => ({ kind: "same", text });
	return folded([
		...old.slice(0, start).map(same),
		...middle(old.slice(start, old.length - end), now.slice(start, now.length - end)),
		...old.slice(old.length - end).map(same),
	]);
}

/** The longest common lines stay, the rest is cut or added. */
function middle(old: readonly string[], now: readonly string[]): Line[] {
	const cut = (text: string): Line => ({ kind: "cut", text });
	const add = (text: string): Line => ({ kind: "add", text });
	if (old.length * now.length > EXACT_MAX) return [...old.map(cut), ...now.map(add)];
	const width = now.length + 1;
	const common = new Uint32Array((old.length + 1) * width);
	for (let i = old.length - 1; i >= 0; i -= 1)
		for (let j = now.length - 1; j >= 0; j -= 1)
			common[i * width + j] =
				old[i] === now[j]
					? common[(i + 1) * width + j + 1]! + 1
					: Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);
	const lines: Line[] = [];
	let i = 0;
	let j = 0;
	while (i < old.length || j < now.length) {
		if (i < old.length && j < now.length && old[i] === now[j]) {
			lines.push({ kind: "same", text: old[i]! });
			i += 1;
			j += 1;
		} else if (j >= now.length || (i < old.length && common[(i + 1) * width + j]! >= common[i * width + j + 1]!)) {
			lines.push(cut(old[i++]!));
		} else lines.push(add(now[j++]!));
	}
	return lines;
}

function folded(lines: readonly Line[]): Line[] {
	const near = (at: number) =>
		lines.slice(Math.max(0, at - AROUND), at + AROUND + 1).some(({ kind }) => kind !== "same");
	const shown: Line[] = [];
	for (const [at, line] of lines.entries()) {
		if (near(at)) shown.push(line);
		else if (shown.at(-1)?.kind !== "gap") shown.push({ kind: "gap", text: "" });
	}
	return shown;
}
