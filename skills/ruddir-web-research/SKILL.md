---
name: ruddir-web-research
description: "General web research router for current facts, official docs, vendor comparisons, and public URL extraction with verified primary citations."
---

# Ruddir Web Research

Use when the user needs current or external information from the public web — news, product facts, documentation, pricing, vendor comparisons, or extracting facts from a known URL.

## Do Not Use When
- The truth lives locally in the workspace, repository, or saved memory.
- The task asks for code implementation or running local tests.

## Research Ladder (Fastest Reliable Source First)
1. **Quick web search:** Start with built-in web search (or any connected search tool the user configured) to locate official/primary sources.
2. **Verify on primary sources:** Never cite a search snippet alone for versions, prices, dates, legal terms, or technical specs — open or fetch the official page/documentation to confirm.
3. **Known URL:** Fetch the page directly; use the built-in browser only when the page requires JavaScript rendering or interaction. Do not bypass paywalls, CAPTCHAs, or auth walls.
4. **Stop when answered:** Depth is a bound, not a source quota. Stop once primary sources answer the question clearly.

## Output Standard
- Lead with the direct answer, followed by concise bullet findings with clickable markdown source URLs.
- Separate **verified facts**, **synthesis/interpretation**, and **open uncertainties**.
- State publication/check dates and any coverage limits (paywalled, region-limited, or unverified claims).
- Research access never authorizes external posts, sign-ups, purchases, or account changes.

