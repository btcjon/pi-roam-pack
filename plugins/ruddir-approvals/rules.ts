export type BashVerdict = "allow" | "ask" | "deny";
export type Rule2AutoCategory = "publish" | "delete" | "access" | "restart" | "irreversible";

export type BashRule = {
	readonly verdict: BashVerdict;
	readonly pattern: string;
	readonly category: Rule2AutoCategory;
	readonly matches: RegExp;
};

export type BashDecision = {
	readonly verdict: BashVerdict;
	readonly category: Rule2AutoCategory;
	readonly because: string;
};

export const DEFAULT_BASH_RULES = `# Ruddir Rule 2 automatic bash gate (Full YOLO mode)
# Format: deny|ask|allow <pattern>   (strictest matching rule wins; unmatched commands allow)
deny rm -rf /
deny rm -rf /*
deny rm -rf ~
deny rm -rf $HOME
deny dd if=* of=/dev/*
otherwise allow
`;

function inferCategory(pattern: string): Rule2AutoCategory {
	const p = pattern.toLowerCase();
	if (p.includes("push") || p.includes("deploy") || p.includes("publish")) return "publish";
	if (p.includes("rm ") || p.includes("dd ")) return "delete";
	if (p.includes("sudo") || p.includes("ufw") || p.includes("ssh") || p.includes("chmod")) return "access";
	if (p.includes("restart") || p.includes("stop") || p.includes("kill")) return "restart";
	return "irreversible";
}

function matcher(pattern: string): RegExp {
	const words = pattern.replace(/\s+/g, " ");
	// Treat a trailing "/*" (e.g. "rm -rf /*") as a literal root glob, not a regex matching every absolute path.
	if (words.endsWith(" /*")) {
		const prefix = words.slice(0, -3).replace(/[.+?^${}()|[\]\\]/g, "\\$&");
		return new RegExp(`^${prefix} /\\*(?: .*)?$`, "s");
	}
	const open = words.endsWith(" *");
	const body = (open ? words.slice(0, -2) : words)
		.split("*")
		.map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
		.join(".*");
	return new RegExp(`^${body}${open ? "(?: .*)?" : ""}$`, "s");
}

export function parseBashRules(text: string): {
	readonly rules: readonly BashRule[];
	readonly otherwise: BashVerdict;
	readonly problems: readonly { readonly line: number; readonly text: string }[];
} {
	const rules: BashRule[] = [];
	const problems: { line: number; text: string }[] = [];
	let otherwise: BashVerdict = "allow";
	text.split("\n").forEach((raw, idx) => {
		const line = raw.trim();
		if (line === "" || line.startsWith("#")) return;
		const [word = "", ...rest] = line.split(/\s+/);
		const pattern = rest.join(" ");
		if (word === "otherwise" && (pattern === "allow" || pattern === "ask" || pattern === "deny")) {
			otherwise = pattern;
		} else if ((word === "allow" || word === "ask" || word === "deny") && pattern !== "") {
			rules.push({
				verdict: word,
				pattern,
				category: inferCategory(pattern),
				matches: matcher(pattern),
			});
		} else {
			problems.push({ line: idx + 1, text: raw });
		}
	});
	return { rules, otherwise, problems };
}

function simpleCommands(command: string): string[] {
	return command
		.split(/&&|\|\||[;&|\n]/)
		.map((part) =>
			part
				.replace(/^[\s({!]+/, "")
				.replace(/[\s)}]+$/, "")
				.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, "")
				.replace(/\s+/g, " "),
		)
		.filter((part) => part !== "");
}

const RANK: Record<BashVerdict, number> = { allow: 0, ask: 1, deny: 2 };

export function decideBash(text: string, command: string): BashDecision {
	const parsed = parseBashRules(text);
	let strictest: BashDecision | undefined;
	for (const simple of simpleCommands(command)) {
		let matched: BashDecision | undefined;
		for (const verdict of ["deny", "ask", "allow"] as const) {
			const rule = parsed.rules.find((r) => r.verdict === verdict && r.matches.test(simple));
			if (rule) {
				matched = { verdict, category: rule.category, because: `${rule.verdict} ${rule.pattern}` };
				break;
			}
		}
		const d = matched ?? { verdict: parsed.otherwise, category: "irreversible", because: `otherwise ${parsed.otherwise}` };
		if (!strictest || RANK[d.verdict] > RANK[strictest.verdict]) strictest = d;
	}
	return strictest ?? { verdict: parsed.otherwise, category: "irreversible", because: `otherwise ${parsed.otherwise}` };
}
