"""No API calls: the model and Tavily are scripted.

Run from the project root: python -m unittest discover -s dashboard/server/tests -t .
"""
import asyncio
import contextlib
import io
import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from dashboard.server import instrumented
from dashboard.server.fake import install_fake
from dashboard.server.pricing import cost
from dashboard.server.notebook_loader import REQUIRED, NotebookError, load_notebook
from dashboard.server.runs import TERMINAL, Conflict, InputError, RunManager

POST = {"topic": "Agents", "format_type": "short_post", "my_thoughts": "", "rewrite": True}
COMMENT = {"article_text": "Tone matters.", "article_url": "", "stance": "question", "word_count": 40}


def wait_for(condition, timeout=15):
    deadline = time.time() + timeout
    while not condition():
        if time.time() > deadline:
            raise AssertionError("timed out")
        time.sleep(0.01)


def steps(run):
    return [(e["agent"], e["rewrite"]) for e in run.events if e["type"] == "agent_started"]


class LoaderTest(unittest.TestCase):
    def test_loads_every_name_without_network_or_agent_runs(self):
        with mock.patch("requests.post", side_effect=AssertionError("network")), \
             mock.patch("agents.Runner.run", side_effect=AssertionError("agent run")):
            module = load_notebook()
        for name in REQUIRED:
            self.assertTrue(hasattr(module, name), name)
        for leaked in ("post", "reply", "result", "user_query"):  # values only run cells create
            self.assertFalse(hasattr(module, leaked), leaked)

    def test_missing_name_is_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "nb.ipynb"
            path.write_text(json.dumps({"cells": [{"cell_type": "code", "source": ["x = 1"]}]}))
            with self.assertRaisesRegex(NotebookError, "manager_run"):
                load_notebook(path)


class PricingTest(unittest.TestCase):
    def test_cached_and_written_tokens_use_their_own_rates(self):
        tokens = {"input": 1_000_000, "cached": 400_000, "written": 200_000, "output": 100_000}
        result = cost("gpt-6.1-terra", tokens)
        self.assertAlmostEqual(result["input"], 0.4 * 1.00 + 0.4 * 0.05 + 0.2 * 1.25)
        self.assertAlmostEqual(result["output"], 0.5)

    def test_unknown_model_has_no_cost(self):
        self.assertIsNone(cost("some-new-model", {"input": 1, "cached": 0, "written": 0, "output": 1}))


class PipelineTest(unittest.TestCase):
    def setUp(self):
        self.module = load_notebook()
        factory = install_fake(self.module, speed=0)
        instrumented.install(self.module)
        self.sessions = []
        real_session = self.module.SQLiteSession

        def tracked(*args):
            self.sessions.append(real_session(*args))
            return self.sessions[-1]

        self.module.SQLiteSession = tracked
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.manager = RunManager(self.module, factory, output_dir=tmp.name)

    def finish(self, workflow, inputs, status="completed"):
        run = self.manager.start(workflow, inputs)
        wait_for(lambda: run.status in TERMINAL)
        self.assertEqual(run.status, status, run.events[-1])
        return run

    def test_post_with_rewrite_kept(self):
        run = self.finish("post", POST)
        self.assertEqual(steps(run), [("Researcher", False), ("Analyst", False), ("Writer", False), ("Writer", True)])
        types = [e["type"] for e in run.events]
        self.assertEqual((types[0], types[-1]), ("run_started", "run_completed"))
        self.assertEqual((types.count("tool_called"), types.count("tool_result")), (2, 2))
        self.assertIn("query", next(e for e in run.events if e["type"] == "tool_called")["args"])
        self.assertIn("agent_delta", types)
        self.assertEqual([e["seq"] for e in run.events], list(range(1, len(run.events) + 1)))
        self.assertTrue(run.events[-1]["result"]["check"]["rewritten"])
        json.dumps(run.events)

    def test_usage_per_agent_call(self):
        usage = self.finish("post", POST).summary()["usage"]
        self.assertEqual([u["agent"] for u in usage], ["Researcher", "Analyst", "Writer", "Writer"])
        self.assertEqual(usage[0]["tokens"]["input"], 2 * 4200)  # two requests: search, then answer
        self.assertTrue(all(u["cost"]["output"] > 0 for u in usage))

    def test_usage_is_kept_when_a_run_fails(self):
        with contextlib.redirect_stderr(io.StringIO()):
            run = self.finish("post", {**POST, "topic": "x [fail]"}, status="failed")
        self.assertEqual([u["agent"] for u in run.usage], ["Researcher"])

    def test_rewrite_rejected_and_rewrite_off(self):
        check = self.finish("post", {**POST, "topic": "x [worse]"}).events[-1]["result"]["check"]
        self.assertFalse(check["rewritten"])
        self.assertIsNotNone(check["rewrite_score"])
        self.assertEqual(len(steps(self.finish("post", {**POST, "rewrite": False}))), 3)

    def test_comment_with_blocked_link_uses_pasted_text(self):
        run = self.finish("comment", {**COMMENT, "article_url": "https://www.linkedin.com/x"})
        self.assertEqual([s[0] for s in steps(run)], ["Reader", "Researcher", "Commenter"])
        self.assertFalse(next(e for e in run.events if e["type"] == "article_fetched")["ok"])
        self.assertEqual(next(e for e in run.events if e["type"] == "agent_started")["input"], "Tone matters.")

    def test_failure_is_reported_and_frees_the_slot(self):
        with contextlib.redirect_stderr(io.StringIO()):
            run = self.finish("post", {**POST, "topic": "x [fail]"}, status="failed")
        self.assertIn("Demo failure", run.events[-1]["error"])
        self.finish("post", POST)

    def test_edit_reaches_the_next_agent_and_the_session(self):
        run = self.manager.start("post", POST, pause=True)
        wait_for(lambda: run.status == "paused")
        with self.assertRaises(Conflict):
            self.manager.start("post", POST)
        with self.assertRaises(InputError):
            run.resume(1, {"summary": "  "})
        with self.assertRaises(InputError):
            run.resume(1, {"wrong": 1})
        with self.assertRaises(Conflict):
            run.resume(2)
        run.resume(1, {"summary": "EDITED FINDINGS"})
        wait_for(lambda: len(steps(run)) == 2 and run.status == "paused")
        analyst = [e for e in run.events if e["type"] == "agent_started"][1]
        self.assertEqual(analyst["input"], "EDITED FINDINGS")

        history = json.dumps(asyncio.run(self.sessions[0].get_items()))
        self.assertIn("EDITED FINDINGS", history)
        self.assertNotIn("Demo finding", history)

        run.stop()
        wait_for(lambda: run.status in TERMINAL)
        self.assertEqual((run.status, run.events[-1]["type"]), ("stopped", "run_stopped"))

    def test_runs_share_one_open_event_loop(self):
        # The SDK reuses its HTTP connections between runs; they break if a run's loop is closed
        loops = []
        real_run = self.module.manager_run

        async def spy(*args, **kwargs):
            loops.append(asyncio.get_running_loop())
            return await real_run(*args, **kwargs)

        self.module.manager_run = spy
        self.finish("post", POST)
        self.finish("post", POST)
        self.assertIs(loops[0], loops[1])
        self.assertFalse(loops[0].is_closed())

    def test_input_validation(self):
        for workflow, inputs in (("post", {**POST, "topic": " "}), ("post", {**POST, "format_type": "x"}),
                                 ("comment", {**COMMENT, "article_text": ""}), ("comment", {**COMMENT, "word_count": 5}),
                                 ("comment", {**COMMENT, "article_url": "ftp://x"}), ("nope", {})):
            with self.subTest(workflow=workflow, inputs=inputs), self.assertRaises(InputError):
                self.manager.start(workflow, inputs)

    def test_exports(self):
        with contextlib.redirect_stdout(io.StringIO()):
            run = self.finish("post", POST)
            for kind in ("md", "txt"):
                self.assertTrue(Path(self.manager.export(run, kind)).is_file())
            comment = self.finish("comment", COMMENT)
            self.assertTrue(Path(self.manager.export(comment, "md")).is_file())
        with self.assertRaises(InputError):
            self.manager.export(comment, "txt")


if __name__ == "__main__":
    unittest.main()
