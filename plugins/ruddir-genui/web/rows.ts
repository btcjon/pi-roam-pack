// What the table works out from its cells: order, search, verdicts, and each column's place on a card.

import type { Json } from "../core/model.ts";

export type Sort = { readonly column: number; readonly down: boolean } | undefined;

const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The number a cell reads as (`$1.2k`, `38%`, `1,204 ms`); `undefined`: it is words. */
export function numberIn(cell: Json | undefined): number | undefined {
	if (typeof cell === "number") return cell;
	if (typeof cell !== "string") return undefined;
	const found =
		/^\s*([-+−]?)\s*[$€£¥]?\s*([-−]?)(\d[\d,]*(?:\.\d+)?|\.\d+)\s*([kKmMbB](?![a-zA-Z]))?\s*(%|[a-zA-Zµ]{1,4})?\s*$/.exec(
			cell,
		);
	if (found === null) return undefined;
	const size = { k: 1e3, m: 1e6, b: 1e9 }[found[4]?.toLowerCase() ?? ""] ?? 1;
	const minus = /[-−]/.test(`${found[1]}${found[2]}`) ? -1 : 1;
	return Number(found[3]!.replaceAll(",", "")) * size * minus;
}

/** The rows' positions, narrowed to `words` and sorted; numbers by value, words as people order them. */
export function rowsShown(rows: readonly (readonly string[])[], words: string, sort: Sort, column?: number): number[] {
	const wanted = words.trim().toLowerCase();
	const found = [...rows.keys()].filter((at) => {
		if (wanted === "") return true;
		const cells = column === undefined ? rows[at]! : [rows[at]![column] ?? ""];
		return cells.some((cell) => cell.toLowerCase().includes(wanted));
	});
	if (sort === undefined) return found;
	const cellOf = (at: number) => rows[at]![sort.column] ?? "";
	return found.sort((a, b) => {
		const [left, right] = [cellOf(a), cellOf(b)];
		// An empty cell goes last, whichever way.
		if (left === "" || right === "") return left === right ? a - b : left === "" ? 1 : -1;
		const [x, y] = [numberIn(left), numberIn(right)];
		const order = x !== undefined && y !== undefined ? x - y : COLLATOR.compare(left, right);
		return order === 0 ? a - b : sort.down ? -order : order;
	});
}

const GOOD =
	/^(ok|okay|done|up|live|pass(ed|es)?|success(ful)?|healthy|ready|yes|active|ship(ped)?|best|good|great|win(ner)?|positive|recommended|fixed|on track|✓|✅)(?![a-z])/i;
const BAD = /^(down|fail(s|ed|ing)?|error|broken|blocked|blocker|no|bad|worst|critical|overdue|missing|✗|❌)(?![a-z])/i;
const WATCH =
	/^(slow|warn(ing)?|pending|waiting|risk|risky|at risk|degraded|partial|partly|review|needs?|mixed|ok-ish|⚠)(?![a-z])/i;

/** A status word's tone; a word that is no status stays neutral. */
export const toneFor = (word: string) =>
	GOOD.test(word) ? "success" : BAD.test(word) ? "danger" : WATCH.test(word) ? "warning" : undefined;

type Role = "title" | "badge" | "long" | "about" | "short";
/** Words a column needs a line of its own for on a card. */
const LONG = 28;

/**
 * What each column is on a card: its title and its badge share the first line; the one long text is the description
 * under them (`about`); more long ones name themselves above their text, and short ones beside their value.
 */
export function rolesOf(
	columns: readonly { readonly badge: boolean; readonly numeric: boolean; readonly longest: number }[],
): Role[] {
	const title = Math.max(
		0,
		columns.findIndex(({ badge, numeric }) => !badge && !numeric),
	);
	const badge = columns.findIndex((column, at) => column.badge && at !== title);
	const long = columns.flatMap((column, at) =>
		at !== title && at !== badge && !column.numeric && column.longest > LONG ? [at] : [],
	);
	return columns.map((_column, at) =>
		at === title
			? "title"
			: at === badge
				? "badge"
				: long.includes(at)
					? long.length === 1
						? "about"
						: "long"
					: "short",
	);
}
