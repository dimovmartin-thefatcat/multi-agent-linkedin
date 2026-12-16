#LinkedIn Content Pipeline - research and write agent#

## What This Project Does

A 3-agent pipeline that takes a free-form topic and a format choice, searches the web in real time, analyses the findings for a professional audience, and outputs a ready-to-post LinkedIn post or article — with hook, body, emojis, references, and hashtags.

## Environment

- Python 3.14.7 via `py` launcher
- Virtual environment: `venv/` (project root — VS Code auto-discovers it)
- Jupyter kernel: `"Python (venv)"` registered at `%APPDATA%\jupyter\kernels\venv`
- Key packages: `openai-agents`, `python-dotenv`, `ipykernel`, `pydantic`

## Project Files

| File | Purpose |
|---|---|
| `multi_agent_workflows.ipynb` | Main notebook — all agents, pipeline, and tests |
| `.env` | API keys (gitignored) |
| `.vscode/settings.json` | Points VS Code to `venv/Scripts/python.exe` |
| `venv/` | Isolated Python environment |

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
post = await manager_run(user_query, format_type)
print(post.hook)
print(post.body)
print("  ".join(post.hashtags))
```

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

## Key Tool: `tavily_search`

Calls `https://api.tavily.com/search` directly via `requests`. Defined with `@function_tool` wrapping `_tavily_search_impl()`. Test the HTTP layer without the SDK by calling `_tavily_search_impl(query, max_results)` directly.

