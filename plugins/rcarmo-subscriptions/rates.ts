// Published API list prices, in US dollars per million tokens: [input, output, cache read, cache write].
// Copied from the model catalog Pi Roam 1.12.0 ships (pi-ai: anthropic, google, openai, xai), base tier. The long-context
// tiers cost more, so what is priced here is never more than the API would charge. Keys are spelled as the usage ledger
// spells model names (`gpt-6.3-astra` is `gpt-6_3-astra`).

export type Rate = readonly [
	input: number,
	output: number,
	cacheRead: number,
	cacheWrite: number,
];

const RATES: Readonly<Record<string, Rate>> = {
	"claude-fable-5": [10, 50, 1, 12.5],
	"claude-fable-5-1": [10, 50, 0.25, 12.5],
	"claude-fable-5-2": [8, 40, 0.2, 10],
	"claude-haiku-4-5": [1, 5, 0.1, 1.25],
	"claude-haiku-4-5-20251001": [1, 5, 0.1, 1.25],
	"claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125],
	"claude-opus-4-5": [5, 25, 0.5, 6.25],
	"claude-opus-4-5-20251101": [5, 25, 0.5, 6.25],
	"claude-opus-4-6": [5, 25, 0.5, 6.25],
	"claude-opus-4-7": [5, 25, 0.5, 6.25],
	"claude-opus-4-8": [5, 25, 0.5, 6.25],
	"claude-opus-5": [5, 25, 0.5, 6.25],
	"claude-opus-5-5": [4, 20, 0.2, 5],
	"claude-opus-5-6": [4, 20, 0.2, 5],
	"claude-sonnet-4-6": [3, 15, 0.3, 3.75],
	"claude-sonnet-5": [2, 10, 0.2, 2.5],
	"claude-sonnet-5-5": [2, 10, 0.1, 2.5],
	"claude-sonnet-5-6": [2, 10, 0.1, 2.5],
	"gemini-2_5-flash": [0.3, 2.5, 0.03, 0],
	"gemini-2_5-flash-lite": [0.1, 0.4, 0.01, 0],
	"gemini-2_5-pro": [1.5, 7.5, 0.15, 0],
	"gemini-3-flash-preview": [0.5, 3, 0.05, 0],
	"gemini-3_1-flash-lite": [0.25, 1.5, 0.025, 0],
	"gemini-3_1-pro-preview": [2, 12, 0.2, 0],
	"gemini-3_1-pro-preview-customtools": [2, 12, 0.2, 0],
	"gemini-3_5-flash": [1.5, 7.5, 0.15, 0],
	"gemini-3_5-flash-lite": [0.3, 2.5, 0.03, 0],
	"gemini-3_6-flash": [1.5, 7.5, 0.15, 0],
	"gemini-3_7-flash": [1.5, 7.5, 0.15, 0],
	"gemini-3_8-flash": [1.5, 7.5, 0.15, 0],
	"gemini-4-argon": [4, 20, 0.2, 0],
	"gemini-4-carbon": [4, 20, 0.2, 0],
	"gemini-4-hydrogen": [1.5, 7.5, 0.075, 0],
	"gemini-4-neon": [3, 15, 0.15, 0],
	"gemini-flash-latest": [1.5, 7.5, 0.15, 0],
	"gemini-flash-lite-latest": [0.3, 2.5, 0.03, 0],
	"gemini-helium": [1.5, 7.5, 0.075, 0],
	"gemini-pro-latest": [2, 12, 0.2, 0],
	"gemini-robotics-er-2-preview": [2, 10, 0.2, 0],
	"gpt-4_1": [2, 8, 0.5, 0],
	"gpt-4_1-mini": [0.4, 1.6, 0.1, 0],
	"gpt-4o": [2.5, 10, 1.25, 0],
	"gpt-4o-2024-08-06": [2.5, 10, 1.25, 0],
	"gpt-4o-2024-11-20": [2.5, 10, 1.25, 0],
	"gpt-4o-mini": [0.15, 0.6, 0.075, 0],
	"gpt-5_1": [1.25, 10, 0.125, 0],
	"gpt-5_2": [1.75, 14, 0.175, 0],
	"gpt-5_2-pro": [21, 168, 0, 0],
	"gpt-5_3-codex": [1.75, 14, 0.175, 0],
	"gpt-5_4": [2.5, 15, 0.25, 0],
	"gpt-5_4-mini": [0.75, 4.5, 0.075, 0],
	"gpt-5_4-nano": [0.2, 1.25, 0.02, 0],
	"gpt-5_4-pro": [30, 180, 0, 0],
	"gpt-5_5": [5, 30, 0.5, 0],
	"gpt-5_5-pro": [30, 180, 0, 0],
	"gpt-5_6-cyber": [12.5, 75, 1.25, 15.625],
	"gpt-5_6-luna": [0.2, 1.2, 0.02, 0.25],
	"gpt-5_6-sol": [4, 20, 0.4, 5],
	"gpt-5_6-terra": [2, 12, 0.2, 2.5],
	"gpt-6-astra": [10, 50, 1, 12.5],
	"gpt-6-astra-healthcare": [10, 50, 1, 0],
	"gpt-6-cyber": [20, 100, 2, 25],
	"gpt-6-luna": [0.1, 0.5, 0.01, 0.125],
	"gpt-6-luna-healthcare": [0.1, 0.5, 0.01, 0.125],
	"gpt-6-sol": [2, 10, 0.2, 2.5],
	"gpt-6_1-sol": [2, 10, 0.1, 2.5],
	"gpt-6_1-sol-healthcare": [2, 10, 0.1, 0],
	"gpt-6_1-terra": [1, 5, 0.05, 1.25],
	"gpt-6_1-terra-healthcare": [1, 5, 0.05, 1.25],
	"gpt-6_2-astra": [8, 40, 0.4, 10],
	"gpt-6_2-astra-healthcare": [8, 40, 0.4, 10],
	"gpt-6_2-sol": [2, 10, 0.1, 2.5],
	"gpt-6_2-sol-healthcare": [2, 10, 0.1, 2.5],
	"gpt-6_3-astra": [8, 40, 0.4, 10],
	"gpt-6_3-astra-healthcare": [8, 40, 0.4, 10],
	"gpt-daybreak-blue-latest": [5, 30, 0.5, 6.25],
	"gpt-daybreak-red-latest": [12.5, 75, 1.25, 15.625],
	"grok-4_3": [1.25, 2.5, 0.2, 0],
	"grok-4_5": [2, 6, 0.3, 0],
	"grok-4_6": [2, 6, 0.5, 0],
	"grok-4_7": [2, 6, 0.5, 0],
};

/** Thinking levels a compatible gateway writes after a model's name (`gemini-helium-high`): the same model and price. */
const THINKING = /-(?:minimal|low|medium|high|xhigh|max)$/u;

/** `model`'s list price; `undefined` for a model the catalog has no price for. */
export function rateOf(model: string): Rate | undefined {
	const own = Object.hasOwn(RATES, model) ? RATES[model] : undefined;
	if (own !== undefined) return own;
	const base = model.replace(THINKING, "");
	return Object.hasOwn(RATES, base) ? RATES[base] : undefined;
}
