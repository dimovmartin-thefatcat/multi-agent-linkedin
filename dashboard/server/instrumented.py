"""Make the notebook's pipeline observable without copying it.

`install()` swaps a few names inside the loaded notebook module (Runner, humanize_post,
_tavily_extract) for wrappers that report to the active Run. manager_run, polish_post and
comment_run themselves run unchanged.
"""
import asyncio
import functools
import json
import time
from contextvars import ContextVar

from agents import RunConfig, Runner
from pydantic import BaseModel

current_run: ContextVar = ContextVar("current_run", default=None)

DELTA_INTERVAL = 0.08  # seconds between streamed-text events, so a run stays a few hundred events


def _plain(value):
    if isinstance(value, BaseModel):
        return value.model_dump()
    return value if isinstance(value, (str, dict, list, type(None))) else str(value)


def _tool_args(raw_item) -> dict:
    try:
        args = json.loads(getattr(raw_item, "arguments", "") or "{}")
    except json.JSONDecodeError:
        return {}
    return args.get("search_params", args) if isinstance(args, dict) else {}


async def replace_last_output(session, text: str) -> bool:
    """Swap the last assistant message in the session, so later agents see the edited text."""
    item = await session.pop_item()
    if item is None:
        return False
    content = item.get("content")
    if item.get("role") != "assistant" or not content:
        await session.add_items([item])
        return False
    if isinstance(content, str):
        item["content"] = text
    else:
        item["content"] = [{**content[0], "type": "output_text", "text": text, "annotations": []}]
    await session.add_items([item])
    return True


class StepResult:
    """The only part of RunResult the notebook uses."""

    def __init__(self, final_output):
        self.final_output = final_output


def with_directions(input: str, directions: list[dict], rejected: dict | None = None, searches: bool = False) -> str:
    """Add what the author asked for during the run and, for a redo, the version they sent back."""
    if not directions:
        return input
    listed = "\n".join(f"- (about the {d['agent']} output) {d['text']}" for d in directions)
    parts = [input, "Author's directions for this run. Follow them closely. Where they conflict with the topic, "
                    f"the scope or each other, the latest direction wins:\n{listed}"]
    if rejected is not None:
        search = " Run new searches that match the directions; do not rely on the earlier findings." if searches else ""
        parts.append("This is a redo: the author sent back the version below. Write a complete new version that follows "
                     f"the latest direction.{search} Do not mention the redo or the earlier version.\n\n"
                     f"Version that was sent back:\n{json.dumps(rejected, ensure_ascii=False, indent=2)}")
    return "\n\n".join(parts)


async def replace_history(session, items: list) -> None:
    await session.clear_session()
    if items:
        await session.add_items(items)


class InstrumentedRunner:
    """Stands in for the SDK's Runner inside the notebook, adding events, review, edits and redos."""

    @staticmethod
    async def run(agent, input, session=None, context=None):
        run = current_run.get()
        if run is None:
            raise RuntimeError("Agents can only be started through a dashboard run.")

        reused = run.reuse.pop(agent.name, None)
        if reused is not None:
            return await InstrumentedRunner._reuse(run, agent, input, session, reused)

        rejected = run.sent_back.pop(agent.name, None)
        before = await session.get_items() if session is not None else []
        while True:
            text = with_directions(input, run.directions, rejected, searches=bool(agent.tools))
            output = await InstrumentedRunner._step(run, agent, text, session, context, redo=rejected is not None)
            if rejected is not None and session is not None:
                # Later agents share this history, so take the version that was sent back out of it
                items = await session.get_items()
                items[len(before)] = {"role": "user", "content": with_directions(input, run.directions)}
                await replace_history(session, items)

            if run.pauses_after(agent.name):
                review = await run.wait_for_review(agent, output)
                if review.output is not None:
                    output = review.output
                if review.directions:
                    run.directions.append({"agent": agent.name, "text": review.directions})
                    rejected = output.model_dump()
                    if session is not None:
                        await replace_history(session, before)
                    continue
                if review.output is not None and session is not None:
                    await replace_last_output(session, output.model_dump_json())
            run.outputs[agent.name] = output.model_dump()
            return StepResult(output)

    @staticmethod
    async def _reuse(run, agent, input, session, reused: dict):
        """Take an agent's output from the run being redone instead of calling the model again."""
        output = agent.output_type.model_validate(reused)
        step = run.next_step()
        run.emit("agent_started", step=step, agent=agent.name, input=_plain(input), rewrite=False, redo=False, reused=True)
        run.emit("agent_completed", step=step, agent=agent.name, output=reused, duration=0, usage=None)
        if session is not None:
            await session.add_items([{"role": "user", "content": input},
                                     {"role": "assistant", "content": output.model_dump_json()}])
        run.outputs[agent.name] = reused
        return StepResult(output)

    @staticmethod
    async def _step(run, agent, input: str, session, context, redo: bool):
        """One agent run, reported as events."""
        step = run.next_step()
        rewrite = agent.name == "Writer" and run.humanizer_passes > 0
        run.emit("agent_started", step=step, agent=agent.name, input=_plain(input), rewrite=rewrite, redo=redo, reused=False)

        started = time.monotonic()
        model = run.model_for(agent, rewrite)
        config = RunConfig(model=model, tracing_disabled=True) if model else None
        result = Runner.run_streamed(agent, input=input, session=session, context=context, run_config=config)

        buffer, last_flush = "", started

        def flush():
            nonlocal buffer, last_flush
            if buffer:
                run.emit("agent_delta", step=step, agent=agent.name, text=buffer)
            buffer, last_flush = "", time.monotonic()

        try:
            async for event in result.stream_events():
                if event.type == "raw_response_event":
                    if event.data.type == "response.output_text.delta":
                        buffer += event.data.delta
                        if time.monotonic() - last_flush >= DELTA_INTERVAL:
                            flush()
                elif event.type == "run_item_stream_event":
                    if event.name == "tool_called":
                        run.emit("tool_called", step=step, agent=agent.name, tool=event.item.tool_name,
                                 call_id=event.item.call_id, args=_tool_args(event.item.raw_item))
                    elif event.name == "tool_output":
                        run.emit("tool_result", step=step, agent=agent.name,
                                 call_id=event.item.raw_item.get("call_id"), output=str(event.item.output))
        except asyncio.CancelledError:
            result.cancel()
            raise
        finally:
            # Also when the agent fails or is stopped: its finished requests were still billed
            used = run.record_usage(agent, result.context_wrapper.usage)
        flush()

        output = result.final_output
        run.emit("agent_completed", step=step, agent=agent.name, output=_plain(output),
                 duration=round(time.monotonic() - started, 1), usage=used)
        return output


def public_check(check: dict) -> dict:
    """The polish_post/humanize_post check as JSON-friendly data."""
    return {
        "score": check["score"],
        "verdict": check["verdict"],
        "weakest": check["weakest"],
        "checks": [{"name": n, "score": round(s, 1), "detail": d} for n, (s, d) in check["results"].items()],
        "flags": [{"name": f["name"], "fix": f["fix"]} for f in check["flags"]],
        "removed": check.get("removed", 0),
        "rewritten": check.get("rewritten", False),
        "score_before_rewrite": check.get("score_before_rewrite"),
        "rewrite_score": check.get("rewrite_score"),
    }


def install(module) -> None:
    """Swap the observable names inside the loaded notebook module."""
    humanize_post, tavily_extract = module.humanize_post, module._tavily_extract

    @functools.wraps(humanize_post)
    def observed_humanize(post):
        cleaned, check = humanize_post(post)
        run = current_run.get()
        if run is not None:
            run.humanizer_passes += 1
            run.emit("humanizer_result", number=run.humanizer_passes, check=public_check(check))
        return cleaned, check

    @functools.wraps(tavily_extract)
    def observed_extract(url):
        text = tavily_extract(url)
        run = current_run.get()
        if run is not None:
            run.emit("article_fetched", url=url, ok=bool(text), chars=len(text))
        return text

    module.Runner = InstrumentedRunner
    module.humanize_post = observed_humanize
    module._tavily_extract = observed_extract
