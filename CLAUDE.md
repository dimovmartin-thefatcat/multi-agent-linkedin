# multi_agent — LinkedIn Content Pipeline

## What This Project Does

A 3-agent pipeline that takes a free-form topic and a format choice, searches the web in real time, analyses the findings for a professional audience, and outputs a ready-to-post LinkedIn post or article — with hook, body, emojis, references, and hashtags.

## Environment

- Python 3.14.7 via `py` launcher
- Virtual environment: `venv/` (project root — VS Code auto-discovers it)
- Jupyter kernel: `"Python (venv)"` registered at `%APPDATA%\jupyter\kernels\venv`
- Key packages: `openai-agents`, `python-dotenv`, `ipykernel`, `pydantic`

## API Keys

Stored in `.env` (never commit this file):
```
OPENAI_API_KEY=...
TAVILY_API_KEY=...
```
Loaded via `load_dotenv()` at the top of the notebook.

## Project Files

| File | Purpose |
|---|---|
| `multi_agent_workflows.ipynb` | Main notebook — all agents, pipeline, and tests |
| `dashboard/` | Local web dashboard: `server/` (Starlette) and `web/` (React) |
| `run_dashboard.ps1` | Builds and starts the dashboard, opens the browser |
| `run_dashboard.bat` | Double-click wrapper for `run_dashboard.ps1` |
| `.env` | API keys (gitignored) |
| `.vscode/settings.json` | Points VS Code to `venv/Scripts/python.exe` |
| `venv/` | Isolated Python environment |
| `tools/linkedin_agent/` | Vendored from linkedin-agent-skill (MIT): `humanize.py`, `detect.py`, `slop.json`, `hooks.json` |
| `linkedin-agent-skill/` | Local clone of the upstream repo (gitignored, not used at runtime) |

## Agent Architecture

```
user_query + format_type
       │
       ▼
  Researcher  ──── tavily_search tool ──── ResearchOutput.summary (5 bullets)
       │
       ▼
   Analyst    ──── no tools ──────────── ResearchOutput.summary (2 paragraphs)
       │
       ▼
    Writer    ──── no tools ──────────── LinkedInOutput
```

All three agents use `gpt-6.1-terra`. A shared `SQLiteSession(uuid)` preserves context across the run.

## Pydantic Models

```python
class ResearchOutput(BaseModel):
    summary: str                     # used by Researcher and Analyst

class LinkedInOutput(BaseModel):
    hook_options: List[str]          # 3 options, "#<id> <formula>: <text>" from hooks.json
    hook: str                        # opening line (the strongest option)
    opening: str                     # 2-4 sentence intro after the hook
    body: str                        # full post/article with emojis
    hashtags: List[str]              # 3-7 tags, never inside body
    format_used: str                 # traceability
```

## Format Types

| `format_type` | Length | Style |
|---|---|---|
| `"short_post"` | 150–300 w | Hook + bullets + CTA |
| `"long_article"` | 700–1200 w | Structured editorial, references |
| `"celebration"` | 100–200 w | Milestone, warm/personal |
| `"reaction"` | 150–250 w | Clear stance + closing question |

## How to Run

1. Fill in `.env` with real API keys.
2. Open `multi_agent_workflows.ipynb` in VS Code, select kernel **Python (venv)**.
3. Run all cells top to bottom.
4. In the last cell, set `user_query` and `format_type`, then run:

```python
post = await manager_run(user_query, format_type, my_thoughts=my_thoughts)
post, check = await polish_post(post)   # humanize + score, one rewrite if not PASS
print(post.hook_options)
print(post.hook)
print(post.body)
print("  ".join(post.hashtags))
```

To publish, run `export_post_text(post)`. It saves a plain-text `outputs/post_<format>_<timestamp>.txt` and copies it to the clipboard, ready to paste into LinkedIn by hand. LinkedIn doesn't allow automated posting from personal accounts, and the LinkedIn MCP has no post tool.

## Hooks and Humanizer

- **Hooks:** the Writer's instructions include the 21 formulas from `tools/linkedin_agent/hooks.json`. It returns 3 `hook_options` from different formulas and writes the post on the strongest one.
- **Humanizer:** `post, check = await polish_post(post, rewrite=True)` cleans hook, opening, body and hook options (not hashtags): invisible characters, em dashes, curly quotes, stock words from `slop.json`. It then scores the text 0-100 with `detect.py` (PASS / REVIEW / FLAGGED). If the verdict isn't PASS, the Writer revises the post once, and the revision is kept only if it scores higher.
- `export_post_text` runs `humanize_post` again (it's safe to repeat) and prints the score. Pass `humanize=False` to skip it.
- The scores are local heuristics, not a real AI-detector verdict. To keep a word the cleaner replaces, delete it from `slop.json`.
- The Writer is told not to use em dashes, because the cleaner turns them into commas and that creates run-on sentences. It is also told not to invent personal experiences, a risk with "Contrarian Take"-style templates and the VOICE rewrite tip.

## Own Thoughts (optional)

Both `manager_run` and `comment_run` take `my_thoughts: str = ""` (bullets or free text). Only the Writer or Commenter receives it.

- Blank: the output is built from research + analysis only (no change in behaviour)
- Filled: your views become the core of the piece, in the first person, backed by the research. On opinions they win over the analysis; on facts the research still wins. Comments stay positive even if your notes are critical.

## Research Settings (optional)

Both `manager_run` and `comment_run` take `settings: ResearchSettings | None = None`:

| Field | Default | Effect |
|---|---|---|
| `focus` | `""` | What to concentrate on |
| `avoid` | `""` | What to leave out |
| `max_age_days` | `365` | Oldest sources to use; `None` = any age |
| `several_sources` | `True` | Don't build the piece on a single study |

- `settings.scope()` turns them into instructions that the Researcher, Analyst and Writer (or Commenter) all receive. `research_request(topic, settings)` builds the Researcher's input, including today's date.
- The settings object is also the SDK run `context`, so `tavily_search` applies the date limit itself. Tavily still returns pages without a known date; each result shows `Published:` so the Researcher can judge them.
- A recent page can quote an old study, which a date filter can't catch. The Researcher's instructions say the study's own date counts.

## Comment Agent

`comment_run(article_text, stance, article_url=None, word_count=80, my_thoughts="", settings=None) -> CommentOutput` drafts a reply to someone else's post. The pipeline is Reader → Researcher → Commenter. The comment is a **draft**: post it by hand, because LinkedIn doesn't allow automated commenting from personal accounts.

- Stances: `add_value`, `new_perspective`, `question`, `congrats`
- Rules: 1–3 specific article points, always positive (never criticise), length set by `word_count` (±10%), no hashtags, written in the `voice_profile.md` voice
- `article_url` is optional. Tavily extract fails on login-walled LinkedIn pages, and then the pasted `article_text` is used
- `export_comment_md(reply)` saves the comment to `outputs/comment_<stance>_<timestamp>.md`

## Dashboard

A local web app that runs both pipelines and shows each agent working, its searches, and every hand-over. It needs Node.js for the first build.

```powershell
.\run_dashboard.ps1          # real agents, uses API credits
.\run_dashboard.ps1 -Demo    # sample data, no API calls
```

Or double-click `run_dashboard.bat`, which does the same and opens the browser. Closing its window stops the dashboard.

- Click an agent to see its input, output, searches and instructions.
- Runs pause after the research by default. Edit the findings, or say what should change and **send it back**: the agent does its step again and the later agents follow your directions too. **Pause for review** can also stop after every agent, or never.
- **Focus on**, **Leave out**, **Sources from last** and **Use several sources** steer the research before you start.
- **Change direction** on a finished post or comment redoes it, starting from the research or only the writing.
- **Usage** shows tokens and estimated cost per agent and in total, for one run or all runs since the start.
- Run history lasts until the server stops. Saved files go to `outputs/` (demo: `outputs/demo/`).

### How it works (for changes)

- **The notebook stays the source of truth.** `dashboard/server/notebook_loader.py` executes only the definitions the dashboard needs (listed in `REQUIRED`), never the cells that run agents. Restart the server after editing the notebook. If you rename one of those names, update `REQUIRED`.
- `instrumented.py` swaps `Runner`, `humanize_post` and `_tavily_extract` inside the loaded module for versions that emit events. `manager_run`, `polish_post` and `comment_run` run unchanged, so don't copy pipeline logic into the server.
- A sent-back step runs again with the directions and the rejected version in its input. The rejected version is then taken out of the shared session, so later agents see only the approved one. Redoing a finished run starts a new run that reuses the earlier agents' outputs.
- An output edited during a pause also replaces the last assistant message in the `SQLiteSession`. Otherwise later agents would still see the original.
- `runs.py` allows one active run at a time. `app.py` listens on 127.0.0.1 only and accepts only JSON POSTs, so other websites can't start paid runs.
- `dashboard/web/` is React + TypeScript + Vite + Tailwind. `src/lib/run.ts` turns the event stream into UI state; node positions and connector paths are in `src/components/Canvas.tsx`.
- Model prices are in `dashboard/server/pricing.py`. Add a row when the notebook's model changes; a model without a price shows "No price" instead of a cost.
- Tests (no API calls): `venv\Scripts\python.exe -m unittest discover -s dashboard/server/tests -t .`
- Frontend dev server: start the dashboard, then `npm --prefix dashboard/web run dev`.

## Key Tool: `tavily_search`

Calls `https://api.tavily.com/search` directly via `requests`. Defined with `@function_tool` wrapping `_tavily_search_impl()`. Test the HTTP layer without the SDK by calling `_tavily_search_impl(query, max_results, start_date=None)` directly.

## Common Issues

| Error | Fix |
|---|---|
| `SQLiteSession.__init__() missing session_id` | Pass a string ID: `SQLiteSession(str(uuid.uuid4()))` |
| `coroutine object` printed | `on_invoke_tool` is async — use `await` |
| `python not found` | Use `py` launcher (Python 3.14 installed via Microsoft Store path) |
