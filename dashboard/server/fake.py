"""Demo mode (DASHBOARD_FAKE=1): scripted model and search results, no API calls or cost.

The fake sits at the SDK's Model interface, so sessions, tool calls and streaming are the real ones.
Put [fail] in the topic to see an error, or [worse] to see a rewrite that gets rejected.
"""
import asyncio
import json
import time
import uuid

from agents.models.interface import Model
from openai.types.responses import (
    Response, ResponseCompletedEvent, ResponseFunctionToolCall, ResponseOutputItemDoneEvent,
    ResponseOutputMessage, ResponseOutputText, ResponseTextDeltaEvent, ResponseUsage,
)

RESEARCH = {"summary": (
    "- Demo finding: 62% of surveyed teams say their agents fail at hand-offs, not at reasoning.\n"
    "- Demo finding: Teams that log every tool call fix problems about twice as fast.\n"
    "- Demo finding: Most production systems use 3 to 5 narrow agents rather than one broad one.\n"
    "- Demo finding: Human review between steps catches factual slips before they spread.\n"
    "- Demo finding: Shared session memory cuts repeated searches but raises token use."
)}
ANALYSIS = {"summary": (
    "For practitioners, the skill to build is orchestration: defining narrow roles, typed outputs and "
    "clear hand-offs. Prompt writing still matters, but reading a trace matters more.\n\n"
    "For leaders, the question moves from which model to buy to how work is supervised. Teams that can "
    "see each step will trust these systems sooner, and spend less time arguing about the output."
)}
DRAFT = {
    "hook_options": [
        "#1 Demo Contrarian: Your agents are not the problem.",
        "#2 Demo Number: 62% of teams say agents fail at the hand-off.",
        "#3 Demo Question: Who checks the work between your agents?",
    ],
    "hook": "Your agents are not the problem.",
    "opening": ("Organizations leverage agents to transform complex processes today. Leaders utilize robust "
                "platforms to streamline critical operations now. Teams require seamless solutions to unlock "
                "potential value here."),
    "body": ("Systems facilitate alignment across multiple business functions today. Processes enable "
             "optimization across various operational domains now. Frameworks support innovation across many "
             "strategic initiatives here. Solutions empower collaboration across diverse enterprise teams today."),
    "hashtags": ["#AI", "#AIAgents", "#Orchestration", "#HotTake"],
    "format_used": "short_post",
}
REWRITE = {
    **DRAFT,
    "opening": ("They're fine. It's the hand-off that breaks. In one demo survey, 62% of teams said their agents "
                "failed while passing work along, and that's a problem you can't fix with a bigger model."),
    "body": ("🔍 Log every tool call. You'll find the fault in minutes, not days.\n\n"
             "🧩 Keep roles small. Most teams that run this in production use 3 to 5 narrow agents, and each "
             "one returns a typed output the next can check.\n\n"
             "👀 Put a person between steps. It's slower. It's also how you catch the wrong number before "
             "it reaches a customer.\n\n"
             "So here's my question: who checks the work between your agents?"),
}
BRIEF = {
    "main_claims": ["Model accuracy changes with the user's tone", "Tone robustness belongs in AI evaluation"],
    "tone": "curious, data-driven",
    "quotable_points": ["Users shouldn't need the right personality to get the right answer"],
}
COMMENT = {
    "comment": ("\"Users shouldn't need the right personality to get the right answer\" is the line I'll keep. "
                "I'd add one step: run the same question in three tones and track the spread, not just the "
                "average. It turns your idea into a number a team can own."),
    "stance_used": "new_perspective",
    "points_referenced": BRIEF["quotable_points"],
}
SEARCH = (
    "Title: Demo source: State of agent operations\nURL: https://example.com/agent-ops\nPublished: Tue, 10 Nov 2026 09:00:00 GMT\n"
    "Content: Sample search result used in demo mode.\n\n"
    "Title: Demo source: Why hand-offs fail\nURL: https://example.com/hand-offs\nPublished: unknown\n"
    "Content: Another sample result used in demo mode."
)
ARTICLE = "Demo article. Model accuracy changes with tone, so evaluation should test tone robustness."

# (input, output) tokens per request
TOKENS = {"Researcher": (4200, 900), "Analyst": (7200, 600), "Writer": (9600, 1400),
          "Reader": (400, 200), "Commenter": (8000, 300)}


class FakeModel(Model):
    def __init__(self, agent_name: str, rewrite: bool, inputs: dict, speed: float):
        self.name, self.rewrite, self.speed = agent_name, rewrite, speed
        self.topic = inputs.get("topic", "") + inputs.get("article_text", "")

    def _output(self, redo: bool) -> dict:
        output = dict(self._scripted())
        if redo:  # make a redone version recognisable
            field = {"Writer": "opening", "Commenter": "comment", "Reader": "tone"}.get(self.name, "summary")
            output[field] = f"{output[field]}\nDemo: redone with your directions."
        return output

    def _scripted(self) -> dict:
        if self.name == "Writer":
            if not self.rewrite:
                return DRAFT
            if "[worse]" in self.topic:
                return {**DRAFT, "opening": DRAFT["body"], "body": f"{DRAFT['body']} {DRAFT['body']}"}
            return REWRITE
        return {"Researcher": RESEARCH, "Analyst": ANALYSIS, "Reader": BRIEF, "Commenter": COMMENT}[self.name]

    async def get_response(self, *args, **kwargs):
        raise NotImplementedError("The dashboard always streams.")

    async def stream_response(self, system_instructions, input, model_settings, tools, *args, **kwargs):
        await asyncio.sleep(1.2 * self.speed)
        if "[fail]" in self.topic and self.name in ("Analyst", "Commenter"):
            raise RuntimeError("Demo failure, triggered by [fail] in the input.")

        searched = not isinstance(input, str) and any(
            isinstance(i, dict) and i.get("type") == "function_call_output" for i in input)
        if tools and not searched:
            items = [
                ResponseFunctionToolCall(
                    type="function_call", id=f"fc_{uuid.uuid4().hex}", call_id=f"call_{uuid.uuid4().hex}",
                    name=tools[0].name, status="completed",
                    arguments=json.dumps({"search_params": {"query": query, "max_results": 2}}))
                for query in ("multi-agent hand-off failures", "AI agent observability survey")
            ]
        else:
            text = json.dumps(self._output("This is a redo" in str(input)), ensure_ascii=False)
            item_id = f"msg_{uuid.uuid4().hex}"
            for start in range(0, len(text), 14):
                yield ResponseTextDeltaEvent(
                    type="response.output_text.delta", delta=text[start:start + 14], item_id=item_id,
                    output_index=0, content_index=0, logprobs=[], sequence_number=start)
                await asyncio.sleep(0.045 * self.speed)
            items = [ResponseOutputMessage(
                id=item_id, type="message", role="assistant", status="completed",
                content=[ResponseOutputText(type="output_text", text=text, annotations=[])])]

        tokens_in, tokens_out = TOKENS[self.name]
        for index, item in enumerate(items):
            yield ResponseOutputItemDoneEvent(
                type="response.output_item.done", item=item, output_index=index, sequence_number=10_000 + index)
        yield ResponseCompletedEvent(
            type="response.completed", sequence_number=20_000,
            response=Response(
                id=f"resp_{uuid.uuid4().hex}", created_at=0, model="demo", object="response", output=items,
                parallel_tool_calls=True, tool_choice="auto", tools=[], status="completed",
                usage=ResponseUsage.model_validate({
                    "input_tokens": tokens_in, "output_tokens": tokens_out, "total_tokens": tokens_in + tokens_out,
                    "input_tokens_details": {"cached_tokens": tokens_in // 4, "cache_write_tokens": 0},
                    "output_tokens_details": {"reasoning_tokens": 0}})))


def install_fake(module, speed: float = 1.0):
    """Replace the notebook's network calls. Call before instrumented.install(). Returns a model factory."""

    def search(query, max_results=2, start_date=None):
        time.sleep(1.0 * speed)
        return SEARCH

    module._tavily_search_impl = search
    module._tavily_extract = lambda url: "" if "linkedin.com" in url else ARTICLE
    return lambda agent, rewrite, inputs: FakeModel(agent.name, rewrite, inputs, speed)
