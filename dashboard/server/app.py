"""Local web server for the agent dashboard. Start with: python -m dashboard.server.app"""
import asyncio
import json
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from sse_starlette.sse import EventSourceResponse
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.middleware import Middleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from . import instrumented
from .notebook_loader import load_notebook
from .pricing import PRICES_CHECKED
from .runs import FORMATS, MAX_AGES, MAX_WORDS, MIN_WORDS, TERMINAL, Conflict, InputError, RunManager

DIST = Path(__file__).resolve().parents[1] / "web" / "dist"
AGENTS = ("researcher", "analyst", "writer", "reader", "commenter")


class NotFound(Exception):
    pass


async def _json(request: Request) -> dict:
    # A JSON content type forces a CORS preflight, so other websites can't start paid runs.
    if not request.headers.get("content-type", "").startswith("application/json"):
        raise InputError("Send the request as application/json.")
    try:
        body = await request.json()
    except ValueError as exc:
        raise InputError("The request body isn't valid JSON.") from exc
    if not isinstance(body, dict):
        raise InputError("The request body must be a JSON object.")
    return body


def _run(request: Request):
    run = request.app.state.manager.runs.get(request.path_params["id"])
    if run is None:
        raise NotFound("That run no longer exists. Run history is cleared when the server restarts.")
    return run


async def config(request: Request):
    nb = request.app.state.manager.module
    agents = [getattr(nb, name) for name in AGENTS]
    return JSONResponse({
        "demo": request.app.state.demo,
        "formats": list(FORMATS),
        "maxAges": list(MAX_AGES),
        "stances": sorted(nb.VALID_STANCES),
        "minWords": MIN_WORDS,
        "maxWords": MAX_WORDS,
        "pricesChecked": PRICES_CHECKED,
        "agents": [{"name": a.name, "model": str(a.model), "instructions": a.instructions,
                    "tools": [t.name for t in a.tools], "output": list(a.output_type.model_fields)}
                   for a in agents],
    })


async def start_run(request: Request):
    body = await _json(request)
    inputs = body.get("inputs")
    if not isinstance(inputs, dict):
        raise InputError("inputs must be an object.")
    run = request.app.state.manager.start(body.get("workflow"), inputs, body.get("pause", "research"))
    return JSONResponse(run.summary(), status_code=201)


async def list_runs(request: Request):
    runs = request.app.state.manager.runs.values()
    return JSONResponse([r.summary() for r in reversed(list(runs))])


async def run_events(request: Request):
    run = _run(request)
    try:
        start = max(0, int(request.headers.get("last-event-id", 0)))
    except ValueError:
        start = 0
    skip_deltas = run.status in TERMINAL  # finished runs already carry the full outputs

    async def stream():
        position = start
        while True:
            finished = run.status in TERMINAL  # read before draining, so the last event isn't missed
            while position < len(run.events):
                event = run.events[position]
                position += 1
                if not (skip_deltas and event["type"] == "agent_delta"):
                    yield {"id": str(event["seq"]), "data": json.dumps(event, ensure_ascii=False)}
            if finished:
                return
            await asyncio.sleep(0.05)

    return EventSourceResponse(stream())


def _directions(body: dict) -> str:
    text = body.get("directions")
    if not isinstance(text, str) or not text.strip():
        raise InputError("Write what should change before sending it back.")
    return text.strip()


async def resume_run(request: Request):
    run, body = _run(request), await _json(request)
    directions = _directions(body) if body.get("directions") is not None else ""
    run.resume(body.get("step"), body.get("output"), directions)
    return JSONResponse(run.summary())


async def redo_run(request: Request):
    run, body = _run(request), await _json(request)
    new = request.app.state.manager.redo(run, body.get("start_at"), _directions(body), body.get("pause", "research"))
    return JSONResponse(new.summary(), status_code=201)


async def stop_run(request: Request):
    run = _run(request)
    await _json(request)
    run.stop()
    return JSONResponse(run.summary())


async def export_run(request: Request):
    run, body = _run(request), await _json(request)
    path = await run_in_threadpool(request.app.state.manager.export, run, body.get("kind"))
    return JSONResponse({"path": path})


def _error(status: int):
    async def handler(request: Request, exc: Exception):
        return JSONResponse({"error": str(exc)}, status_code=status)
    return handler


def create_app(manager: RunManager, demo: bool = False) -> Starlette:
    @asynccontextmanager
    async def lifespan(app):
        yield
        for run in manager.runs.values():
            if run.status not in TERMINAL:
                run.stop()

    routes = [
        Route("/api/config", config),
        Route("/api/runs", list_runs, methods=["GET"]),
        Route("/api/runs", start_run, methods=["POST"]),
        Route("/api/runs/{id}/events", run_events),
        Route("/api/runs/{id}/resume", resume_run, methods=["POST"]),
        Route("/api/runs/{id}/redo", redo_run, methods=["POST"]),
        Route("/api/runs/{id}/stop", stop_run, methods=["POST"]),
        Route("/api/runs/{id}/export", export_run, methods=["POST"]),
    ]
    if DIST.is_dir():
        routes.append(Mount("/", StaticFiles(directory=DIST, html=True)))
    app = Starlette(
        routes=routes,
        lifespan=lifespan,
        middleware=[Middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])],
        exception_handlers={InputError: _error(422), Conflict: _error(409), NotFound: _error(404)},
    )
    app.state.manager, app.state.demo = manager, demo
    return app


def main() -> None:
    # The notebook prints emojis, which crash on a legacy Windows console encoding
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")

    demo = os.getenv("DASHBOARD_FAKE") == "1"
    module = load_notebook()
    factory = None
    if demo:
        from .fake import install_fake
        factory = install_fake(module)
    else:
        missing = [k for k in ("OPENAI_API_KEY", "TAVILY_API_KEY") if not os.getenv(k)]
        if missing:
            sys.exit(f"Missing in .env: {', '.join(missing)}")
    instrumented.install(module)

    manager = RunManager(module, factory, output_dir="outputs/demo" if demo else "outputs")
    port = int(os.getenv("DASHBOARD_PORT", "8000"))
    print(f"Agent dashboard{' (demo data)' if demo else ''}: http://127.0.0.1:{port}", flush=True)
    uvicorn.run(create_app(manager, demo), host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
