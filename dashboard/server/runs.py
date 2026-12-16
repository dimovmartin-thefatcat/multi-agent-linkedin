"""Run lifecycle: one active run at a time.

Runs share one background event loop. It is separate from the web server's loop because the notebook
makes a few blocking calls, and it stays open because the SDK reuses its HTTP connections between runs.
"""
import asyncio
import re
import threading
import time
import traceback
import uuid
from dataclasses import dataclass

from pydantic import BaseModel, ValidationError

from .instrumented import current_run, public_check
from .pricing import cost, token_counts

FORMATS = ("short_post", "long_article", "celebration", "reaction")
TERMINAL = ("completed", "failed", "stopped")
NOT_EMPTY = ("summary", "main_claims", "hook", "body", "comment")  # fields the next step relies on
MIN_WORDS, MAX_WORDS = 10, 500
PAUSES = ("research", "all", "never")  # when a run waits for review
MAX_AGES = {"month": 30, "half_year": 182, "year": 365, "any": None}  # source age limit in days
PIPELINES = {"post": ("Researcher", "Analyst", "Writer"), "comment": ("Reader", "Researcher", "Commenter")}


class InputError(ValueError):
    """The request can't be run as sent; the message is shown to the user."""


class Conflict(RuntimeError):
    """The request doesn't fit the run's current state."""


@dataclass
class Review:
    output: BaseModel | None = None  # the user's edited version, if any
    directions: str = ""             # set when the step should be redone


def clean_inputs(workflow: str, raw: dict, stances) -> dict:
    def text(key):
        value = raw.get(key) or ""
        if not isinstance(value, str):
            raise InputError(f"{key} must be text.")
        return value.strip()

    if raw.get("max_age", "year") not in tuple(MAX_AGES):
        raise InputError(f"Choose a source age: {', '.join(MAX_AGES)}.")
    research = {"focus": text("focus"), "avoid": text("avoid"), "max_age": raw.get("max_age", "year"),
                "several_sources": bool(raw.get("several_sources", True))}

    if workflow == "post":
        if not text("topic"):
            raise InputError("Enter a topic for the post.")
        if raw.get("format_type") not in FORMATS:
            raise InputError(f"Choose a format: {', '.join(FORMATS)}.")
        return {"topic": text("topic"), "format_type": raw["format_type"],
                "my_thoughts": text("my_thoughts"), "rewrite": bool(raw.get("rewrite", True)), **research}

    if workflow == "comment":
        if not text("article_text") and not text("article_url"):
            raise InputError("Paste the article text or add a link to it.")
        if text("article_url") and not re.match(r"https?://", text("article_url")):
            raise InputError("The article link must start with http:// or https://.")
        if raw.get("stance") not in tuple(stances):
            raise InputError(f"Choose a stance: {', '.join(sorted(stances))}.")
        words = raw.get("word_count")
        if not isinstance(words, int) or isinstance(words, bool) or not MIN_WORDS <= words <= MAX_WORDS:
            raise InputError(f"Word count must be between {MIN_WORDS} and {MAX_WORDS}.")
        return {"article_text": text("article_text"), "article_url": text("article_url"),
                "stance": raw["stance"], "word_count": words, "my_thoughts": text("my_thoughts"), **research}

    raise InputError("workflow must be 'post' or 'comment'.")


def _readable(exc: BaseException) -> str:
    message = re.sub(r"\b(sk|tvly)-[\w*.-]+", "[key hidden]", str(exc)).strip()
    return f"{type(exc).__name__}: {message[:400]}" if message else type(exc).__name__


class Run:
    def __init__(self, module, workflow: str, inputs: dict, pause: str, loop, model_factory=None):
        self.id = uuid.uuid4().hex[:12]
        self.module, self.workflow, self.inputs, self.pause = module, workflow, inputs, pause
        self.status = "running"
        self.created = time.time()
        self.events: list[dict] = []
        self.usage: list[dict] = []
        self.result: BaseModel | None = None
        self.humanizer_passes = 0
        self.directions: list[dict] = []    # {"agent", "text"}: what the user asked for, oldest first
        self.outputs: dict[str, dict] = {}  # each agent's approved output
        self.reuse: dict[str, dict] = {}    # outputs taken from the run being redone
        self.sent_back: dict[str, dict] = {}  # the version a redo starts from
        self._model_factory = model_factory
        self._steps = 0
        self._lock = threading.Lock()
        self._loop, self._task = loop, None
        self._stop_requested = False
        self._review: dict | None = None  # {"step", "type", "future"} while paused

    # -- used by the instrumented runner, on the background loop --

    def emit(self, type: str, **data) -> None:
        with self._lock:
            self.events.append({"seq": len(self.events) + 1, "type": type,
                                "ts": round(time.time() * 1000), **data})

    def next_step(self) -> int:
        self._steps += 1
        return self._steps

    def record_usage(self, agent, usage) -> dict:
        tokens, model = token_counts(usage), str(agent.model)
        entry = {"agent": agent.name, "model": model, "tokens": tokens, "cost": cost(model, tokens)}
        if tokens["input"] or tokens["output"]:
            self.usage.append(entry)
        return entry

    def model_for(self, agent, rewrite: bool):
        return self._model_factory(agent, rewrite, self.inputs) if self._model_factory else None

    def pauses_after(self, agent_name: str) -> bool:
        return self.pause == "all" or (self.pause == "research" and agent_name == "Researcher")

    async def wait_for_review(self, agent, output) -> Review:
        """Block the pipeline until resume()."""
        step = self._steps
        future = asyncio.get_running_loop().create_future()
        with self._lock:
            self._review = {"step": step, "type": agent.output_type, "future": future}
            self.status = "paused"
        self.emit("awaiting_review", step=step, agent=agent.name, output=output.model_dump())
        review = await future
        self.emit("review_done", step=step, agent=agent.name, edited=review.output is not None,
                  directions=review.directions, output=(output if review.output is None else review.output).model_dump())
        return review

    # -- used by the web server, from another thread --

    def resume(self, step: int, edited: dict | None = None, directions: str = "") -> None:
        """Continue a paused run. With directions, the same agent redoes its step instead."""
        with self._lock:
            review = self._review
            if review is None or review["step"] != step:
                raise Conflict("This run isn't waiting for a review of that step.")
            value = None
            if edited is not None:
                try:
                    value = review["type"].model_validate(edited)
                except ValidationError as exc:
                    first = exc.errors()[0]
                    raise InputError(f"{'.'.join(map(str, first['loc']))}: {first['msg']}") from exc
                for field in NOT_EMPTY:
                    content = getattr(value, field, None)
                    if content is not None and not "".join(content).strip():
                        raise InputError(f"{field.replace('_', ' ').capitalize()} can't be empty.")
            self._review = None
            self.status = "running"
        self._loop.call_soon_threadsafe(
            lambda: review["future"].done() or review["future"].set_result(Review(value, directions)))

    def stop(self) -> None:
        with self._lock:
            if self.status in TERMINAL:
                raise Conflict("This run has already finished.")
            self._stop_requested = True
            if self._task is not None:
                self._loop.call_soon_threadsafe(self._task.cancel)

    def summary(self) -> dict:
        return {"id": self.id, "workflow": self.workflow, "status": self.status,
                "created": round(self.created * 1000), "inputs": self.inputs, "pause": self.pause,
                "usage": list(self.usage),
                "directions": [d["text"] for d in self.directions]}

    # -- the run itself --

    async def main(self) -> None:
        try:
            await self._execute()
        except asyncio.CancelledError:
            self._finish("stopped", "run_stopped")
        except Exception as exc:  # reported to the user in the UI; full trace in the console
            traceback.print_exc()
            self._finish("failed", "run_failed", error=_readable(exc))

    def _finish(self, status: str, event: str, **data) -> None:
        # The event goes in first: the live stream closes once it sees a finished status.
        self.emit(event, **data)
        with self._lock:
            self.status, self._review = status, None

    async def _execute(self) -> None:
        with self._lock:
            self._task = asyncio.current_task()
            if self._stop_requested:
                raise asyncio.CancelledError
        current_run.set(self)
        self.emit("run_started", workflow=self.workflow, inputs=self.inputs, pause=self.pause,
                  directions=[d["text"] for d in self.directions])
        nb, i = self.module, self.inputs
        settings = nb.ResearchSettings(focus=i["focus"], avoid=i["avoid"], max_age_days=MAX_AGES[i["max_age"]],
                                       several_sources=i["several_sources"])

        if self.workflow == "post":
            post = await nb.manager_run(i["topic"], i["format_type"], my_thoughts=i["my_thoughts"],
                                        settings=settings)
            post, check = await nb.polish_post(post, rewrite=i["rewrite"], show=False)
            self.result = post
            result = {"post": post.model_dump(), "text": nb.post_to_text(post), "check": public_check(check)}
        else:
            reply = await nb.comment_run(i["article_text"], i["stance"], i["article_url"] or None,
                                         word_count=i["word_count"], my_thoughts=i["my_thoughts"],
                                         settings=settings)
            self.result = reply
            result = {"comment": reply.model_dump(), "text": reply.comment}
        self._finish("completed", "run_completed", result=result)


class RunManager:
    def __init__(self, module, model_factory=None, output_dir: str = "outputs"):
        self.module, self._model_factory, self._output_dir = module, model_factory, output_dir
        self.runs: dict[str, Run] = {}
        self._lock = threading.Lock()
        self._loop = asyncio.new_event_loop()
        threading.Thread(target=self._loop.run_forever, name="agent-runs", daemon=True).start()

    def start(self, workflow: str, inputs: dict, pause: str = "research") -> Run:
        return self._launch(workflow, clean_inputs(workflow, inputs, self.module.VALID_STANCES), pause)

    def redo(self, base: Run, start_at: str, directions: str, pause: str = "research") -> Run:
        """Start a new run from a finished one, redoing the research or only the writing."""
        if base.status != "completed":
            raise Conflict("Only a finished run can be redone.")
        agents = PIPELINES[base.workflow]
        if start_at not in ("research", "writing"):
            raise InputError("Choose whether to redo the research or only the writing.")
        first = "Researcher" if start_at == "research" else agents[-1]

        def prepare(run: Run) -> None:
            run.directions = [*base.directions, {"agent": first, "text": directions}]
            run.reuse = {name: base.outputs[name] for name in agents[:agents.index(first)]}
            # The writing agent's last word is the finished piece, not its first draft
            run.sent_back = {first: base.outputs[first] if start_at == "research" else base.result.model_dump()}

        return self._launch(base.workflow, base.inputs, pause, prepare)

    def _launch(self, workflow: str, inputs: dict, pause: str, prepare=None) -> Run:
        if pause not in PAUSES:
            raise InputError(f"Choose when to pause: {', '.join(PAUSES)}.")
        with self._lock:
            if any(r.status not in TERMINAL for r in self.runs.values()):
                raise Conflict("A run is already in progress. Stop it or wait for it to finish.")
            run = Run(self.module, workflow, inputs, pause, self._loop, self._model_factory)
            if prepare:
                prepare(run)
            self.runs[run.id] = run
        asyncio.run_coroutine_threadsafe(run.main(), self._loop)
        return run

    def export(self, run: Run, kind: str) -> str:
        """Save the result with the notebook's own export functions. Returns the file path."""
        if run.result is None:
            raise Conflict("This run has no result to export.")
        nb = self.module
        if run.workflow == "comment":
            if kind != "md":
                raise InputError("Comments are exported as Markdown.")
            safe = run.result.model_copy(update={"stance_used": run.inputs["stance"]})
            return nb.export_comment_md(safe, run.inputs["article_url"] or None, output_dir=self._output_dir)
        # format_used is model-written and becomes part of the file name, so use the known value
        safe = run.result.model_copy(update={"format_used": run.inputs["format_type"]})
        if kind == "md":
            return nb.export_to_md(safe, query=run.inputs["topic"], output_dir=self._output_dir)
        if kind == "txt":
            return nb.export_post_text(safe, output_dir=self._output_dir, copy=False)
        raise InputError("Export format must be 'txt' or 'md'.")
