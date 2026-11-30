# linkedin_agent (vendored)

Files copied unchanged from [Jakeschincariol/linkedin-agent-skill](https://github.com/Jakeschincariol/linkedin-agent-skill)
at commit `add2c23` (2026-09-07), under the MIT license in `LICENSE`.

| File | Used by |
|---|---|
| `humanize.py` | `humanize_post()` in the notebook: strips invisible characters, fixes typography, swaps stock words |
| `detect.py` | `humanize_post()`: five local heuristic checks, 0-100 "human score" (not a real AI-detector verdict) |
| `slop.json` | Word list both scripts read. Edit it to keep words that belong to your voice |
| `hooks.json` | 21 hook formulas fed into the Writer agent's instructions |
