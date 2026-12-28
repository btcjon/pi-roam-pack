// Pure helpers for the Tokens tab: names, values, and colours a picker can change without losing their opacity.

/** `name` as a CSS custom property, or undefined when it can't be one. */
export function tokenName(raw: string): string | undefined {
	const name = raw.trim().replace(/^-*/, "--");
	return /^--[A-Za-z_][\w-]*$/.test(name) ? name : undefined;
}

/** Why `value` can't be a token's value: it would end the declaration and break every artboard's CSS. */
export function tokenProblem(value: string): string | undefined {
	if (value.trim() === "") return "Give it a value.";
	if (/[{}<;]/.test(value)) return "A value can't hold { } ; or <.";
	return undefined;
}

export interface PickedColor {
	/** `#rrggbb`, what a colour input takes. */
	readonly hex: string;
	readonly alpha: number;
	readonly form: "hex" | "rgb";
}

const two = (n: number) => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, "0");

/** A hex or rgb() value taken apart; undefined for anything else. */
export function parseColor(value: string): PickedColor | undefined {
	const text = value.trim().toLowerCase();
	const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1];
	if (hex !== undefined) {
		const full = hex.length < 6 ? [...hex].map((c) => c + c).join("") : hex;
		const alpha = full.length === 8 ? Number.parseInt(full.slice(6), 16) / 255 : 1;
		return { hex: `#${full.slice(0, 6)}`, alpha, form: "hex" };
	}
	const parts = /^rgba?\(([^()]+)\)$/.exec(text)?.[1].split(/[\s,/]+/).filter(Boolean);
	if (parts === undefined || parts.length < 3 || parts.length > 4) return undefined;
	const numbers = parts.map((part, i) => {
		const n = /^-?[\d.]+%?$/.test(part) ? Number.parseFloat(part) : Number.NaN;
		if (!part.endsWith("%")) return n;
		return i === 3 ? n / 100 : (n / 100) * 255;
	});
	if (numbers.some((n) => !Number.isFinite(n))) return undefined;
	const [r, g, b, alpha = 1] = numbers;
	return { hex: `#${two(r)}${two(g)}${two(b)}`, alpha: Math.min(1, Math.max(0, alpha)), form: "rgb" };
}

/** `old` recoloured to `hex` (`#rrggbb`), in the form and with the opacity it had. */
export function recolor(old: PickedColor, hex: string): string {
	if (old.form === "hex") return old.alpha === 1 ? hex : `${hex}${two(old.alpha * 255)}`;
	const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
	const alpha = Math.round(old.alpha * 1000) / 1000;
	return alpha === 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function rootCss(tokens: Readonly<Record<string, string>>): string {
	return `:root {\n${Object.entries(tokens)
		.map(([name, value]) => `  ${name}: ${value};`)
		.join("\n")}\n}`;
}
