# The Council

Three strong models attack one question separately, then attack each other. Run it **when the Owner asks for it**, or when they say yes to an offer. No standing seats, no schedule, no loop. Good for: a bold idea, a hard choice, something stuck. Not for: a question one search answers.

## What never goes in
Personal, family, health, money, and client matters, names of private people, passwords, and keys. Seats search the public web: a private word in the brief ends up in a search box. If the question can't be asked without it, don't run a council; say so.

## The seats
| Seat | Prompt | Provider id | Model | Thinking |
|---|---|---|---|---|
| Opus: first principles, red team | `opus.md` | `<YOUR_ANTHROPIC_PROVIDER_ID>` (Anthropic) | `claude-opus-5-6` | `xhigh` |
| Astra: 10x/100x and a 48-hour test | `astra.md` | `<YOUR_OPENAI_PROVIDER_ID>` (OpenAI) | `gpt-6.3-astra` | `xhigh` |
| Gemini: live web and X scout | `gemini.md` | `<YOUR_GOOGLE_PROVIDER_ID>` (Google) | `gemini-4-neon-xhigh` | `high` |

Check your provider IDs in Pi Roam Settings (or `pi__providers__model_provider`) before spawning seats.

## How to run it
1. **The brief,** at most 150 words: the question in the Owner's words, what was already tried, what counts as a win, what is off the table. No answer of your own in it. Read it once more for private details.
2. **Round 1, blind.** All three at once, same brief, none sees another:
   ```ts
   const seat = (name, provider, model, thinking, prompt) => tools.pi__subagents__tools__spawn({
     name: "council-" + name, task: prompt + "\n\n# Brief\n" + brief,
     model: { provider, model, thinking }, tools: ["codemode", "mcp__executor"], wait: true });
   const answers = await Promise.all([ /* the three seats from the table */ ]);
   ```
   `prompt` is the whole seat file. Two good answers are enough; with fewer, report failure instead of filling the gap yourself.
3. **Round 2, once.** Send each seat the other two answers with `pi__subagents__tools__send({ to, message, wait: true })`: "Round 2: the challenge". Then stop and archive them. No third round.
4. **Check.** Open the links the top ideas rest on. Drop any idea whose source isn't there.
5. **The answer to the Owner,** under 250 words:
   - the best three ideas, ranked, one line each: what, why it could win, the cheapest test, how it could backfire
   - where the seats truly disagreed (don't smooth it over)
   - what nobody could check
   - one question: which to test first, your pick first, "None" last

   Nothing gets built before the Owner picks.

## Review variant
For a plan, a system design, or a big change. Same seats, one round, thinking `medium`. Give `tools: ["read", "codemode", "mcp__executor"]`, the files to read, and this:

> **Review.** Read the brief and the code before proposing.
> 1. **Verified fact vs assumption:** what do the code and live numbers prove right now? Call out every unverified assumption.
> 2. **First principles:** what is the real outcome at stake, and the cleanest way there from scratch?
> 3. **Delete > add:** what can be deleted wholesale instead of patched?
> 4. **2nd and 3rd-order effects, inverted:** what breaks next week, at 2 AM, after a restart, at a rate limit? How does it stall silently?
>
> Give two proposals: **A**, the fix with the most effect now, and **B**, one bold 10x/100x move. For each exactly:
> **Problem** · **Evidence** (`file:line`, log line, or measured number) · **Change** (smallest version that works) · **Size** (S <1h, M <3h, L: split) · **Proof** (one live check, before -> after) · **Backfires if**.
>
> End with one verdict: `SHIP` / `HOLD` / `DROP` / `NO CHANGE`, with a one-line reason. Under 220 words in all.
