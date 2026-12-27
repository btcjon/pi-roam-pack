---
name: ruddir-social-research
description: >-
  Read-only multi-platform social and community research across X, Reddit,
  Hacker News, GitHub issues, and YouTube via Executor Code Mode for live
  sentiment, recurring bug reports, and cited user reactions.
---

# Ruddir Social Research (v2.0 — Multi-Platform Live Stack)

Use when the user wants real community perspective rather than vendor copy: "what are people saying," live developer sentiment, recurring bugs/quota complaints, outage reports, tutorials, or cross-platform consensus across X, Reddit, Hacker News, GitHub, and YouTube.

## Strict Read-Only Boundary
- **Read-only only:** Never post, reply, like, follow, DM, scrape behind login/paywalls, or mutate any social account.
- **Corroborate official facts:** Community threads capture sentiment and real-world pain points, not official pricing/policy truth — verify specs against official docs before stating them as fact.

## Verified 4-Lane Workflow (Executor Code Mode — 2 Rounds)

Always run a parallel `Promise.allSettled` fan-out across live working providers. Do **not** rely on `agent-reach.reddit` (`HTTP 403` cloud-IP block), `kie-ai` Grok (`HTTP 530` outages), `exa` for `x.com` (`0` results), or unverified `anyapi /twitter.search` (`0` results in Dec 2026 probes).

### Round 1 — Parallel 4-Lane Discovery (1 `executor.execute` call)
1. **X / Twitter (Dual Fast + High-Engagement):**
   - **Fast X Pulse (`<1s`, synchronous):** `tools.tavily.search.postSearch` with `include_domains: ["x.com"]`, `time_range: "month"`, `max_results: 6`, `include_published_date: true`. Returns direct `x.com/<handle>/status/<id>` URLs and snippets immediately.
   - **High-Engagement X Firehose (`$0.00188`, likes/views/exact dates):** `tools.monid.monid_run` (`provider: "scrapecreators"`, `endpoint: "/twitter/search-posts"`, `maxCost: 0.005`, `input: { queryParams: { query } }`, concise 2–4 word query). *Note: frequently exceeds Executor's 30s MCP timeout while finishing on Monid's backend — always fire in Round 1 and harvest completed results in Round 2!*
2. **Reddit (Live Status & Keyless Recipe — Audited 2026-12-27):**
   - **Keyless Primary — Arctic Shift REST API (`jordanburke/reddit-mcp-server` keyless backend, `$0`, no auth):**
     - Endpoints: `GET https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=<name>&query=<q>&limit=10&sort=desc` and `GET https://arctic-shift.photon-reddit.com/api/comments/search?link_id=<id>&limit=50` (also `/api/posts/ids`, `/api/comments/ids`; full docs: `https://github.com/ArthurHeitmann/arctic_shift/tree/master/api`).
     - Prefer direct HTTP calls in Code Mode over installing `jordanburke/reddit-mcp-server` as an MCP server (v2.3.0 keyless mode wraps this exact REST API with no extra data sources).
     - Caveats: third-party volunteer archive (no uptime SLA); scores/comment counts lag; keyword search requires `subreddit` or `author`; no hot/top/rising sort; may lose live ingest after Reddit's public API closes (RSS ended 2026-11-13; public API closing March 2027).
     - **⚠️ Live outage note (2026-12-27):** `arctic-shift.photon-reddit.com` returned an `HTTP 301` self-redirect loop from nginx/Cloudflare (maintainer confirmed server outage in `ArthurHeitmann/arctic_shift#99`, Dec 21, 2026 — travelling, no ETA). Always check HTTP status / expect fallback below until recovered.
   - **Working Paid Fallback (`$0.00188`, synchronous, 25 live posts w/ upvotes & comment counts):** `tools.monid.monid_run` (`provider: "scrapecreators"`, `endpoint: "/reddit/search"`, `maxCost: 0.005`, `input: { queryParams: { query, timeframe: "month", sort: "relevance", trim: true } }`).
   - **Secondary Search Backup (`~1–2s`, note coverage):** `tools.tavily.search.postSearch` (`include_domains: ["reddit.com"]`, `search_depth: "advanced"`, `time_range: "month"`, `max_results: 6`). *(In 2026-12-27 live probes for `r/raleigh`, both Tavily `include_domains: ["reddit.com"]` and Exa `includeDomains: ["reddit.com"]` returned `0` results, and `api.pullpush.io` returned `HTTP 503`.)*
   - **`Agent-Reach` caveat:** `tools["agent-reach"].reddit.*` is already wired in Executor, **not** zero-config — unauthenticated cloud-IP requests are blocked (`HTTP 429` in 2026-12-27 probe; previously `HTTP 403`). Reddit via `Agent-Reach` requires browser login/cookies; keep using `Agent-Reach` for HN, GitHub, YouTube, and V2EX.
   - *(Avoid `sft /free/reddit/search` unless budget is strictly `$0` — it regularly exceeds 30s and caps at 10 results.)*
3. **Developer & Video Signal (Free, `<2s`):**
   - `tools["agent-reach"].hackernews.search({ query, limit: 8 })`
   - `tools["agent-reach"].github.read` / `.search` (open issues/PRs for verified software bugs)
   - `tools["agent-reach"].youtube.search({ query, limit: 5 })` (+ `.subtitle` for key walkthroughs)
4. **Mandatory Contrarian / Bug / Quota Query (Last 30 Days):**
   - Always include one explicit `(<topic>) (bug OR broken OR quota OR limit OR slow OR complaint OR regression)` search across Reddit and X so real production pain points surface alongside launch hype.

### Round 2 — Async Monid Harvest + Deep Thread Verification (1 `executor.execute` call)
*(Executor Code Mode has no `setTimeout` — do not sleep inside Round 1; harvest cleanly in Round 2.)*
1. **Harvest async Monid runs:** Call `tools.monid.monid_list_runs({ accountId, input: { limit: 10 } })` and read **`structuredContent.items`** (NOT `.runs`) to grab `COMPLETED` `scrapecreators /twitter/search-posts` runs via `tools.monid.monid_get_run` (free!).
2. **Deep-read top discussion threads:**
   - **Hacker News:** `tools["agent-reach"].hackernews.read({ idOrUrl })` (free, `<1s`).
   - **Reddit comment trees:** `tools.monid.monid_run` (`provider: "scrapecreators"`, `endpoint: "/reddit/post-comments"`, `maxCost: 0.005`, `input: { queryParams: { url, sort: "confidence", trim: true } }`) — if it times out >30s, harvest via `monid_get_run`. Comment trees frequently expose root causes (e.g., polling loops burning quotas) missed by post titles.

### Optional Escalation: Browser Grok Heavy (Aside)
- Use Executor Code Mode by default (faster, direct X/Reddit/HN URLs, works unattended, `~$0.01–$0.02` total).
- Escalate to the owner's signed-in `grok.com` Heavy via Aside only when explicitly requested or when broad X firehose discovery is mission-critical — and note that Grok Heavy typically cites `<6` inline links (often 0 direct X/HN URLs), so keep Executor's direct links as your primary citation record.

## Signal Quality & Output Standard
- **Cross-platform corroboration:** Require at least two independent platforms (e.g., X + Reddit, or Reddit + HN) before calling a pattern "consensus."
- **Direct post citations:** Every cited reaction or bug must include clickable URL, handle/subreddit/channel, date, and engagement (likes/views/upvotes/comments where available).
- **Noise filtering:** Flag engagement bait, astroturfing, bot summaries, vocal-minority bias, and unverified screenshots.
- **Structured readout:**
  1. **Consensus** (multi-platform agreement with direct citations)
  2. **Dissenting / Minority Views** (credible counter-arguments)
  3. **Concrete Recurring Bugs & Pain Points** (exact symptoms, root causes from comment trees, direct links)
  4. **Confidence & Coverage** (rate **community sentiment**, **factual accuracy**, and **recency** separately; list platforms checked, any unavailable/timed-out lanes, and estimated Monid/API spend)
