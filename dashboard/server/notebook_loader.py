"""Load the agents and pipeline functions from the notebook without running the notebook.

The notebook mixes definitions with cells that call paid APIs. We start from the names the
dashboard needs and execute only the top-level statements those names depend on.
"""
import ast
import json
import os
import symtable
import sys
import types
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[2]
NOTEBOOK = PROJECT_ROOT / "multi_agent_workflows.ipynb"
MODULE_NAME = "notebook_pipeline"

REQUIRED = (
    "researcher", "analyst", "writer", "reader", "commenter",
    "LinkedInOutput", "CommentOutput", "VALID_STANCES", "Runner", "ResearchSettings",
    "manager_run", "humanize_post", "polish_post", "comment_run",
    "_tavily_search_impl", "_tavily_extract",
    "post_to_text", "export_to_md", "export_post_text", "export_comment_md",
)


class NotebookError(RuntimeError):
    """The notebook can't provide something the dashboard needs."""


def _cell_statements(path: Path) -> list[ast.stmt]:
    statements = []
    for number, cell in enumerate(json.loads(path.read_text(encoding="utf-8"))["cells"]):
        if cell["cell_type"] != "code":
            continue
        source = "".join(cell["source"])
        # Blank out IPython magics (%pip ..., !dir) so the rest of the cell still parses
        source = "\n".join("" if ln.startswith(("%", "!")) else ln for ln in source.split("\n"))
        try:
            statements += ast.parse(source).body
        except SyntaxError as exc:
            raise NotebookError(f"Notebook cell {number} has a syntax error: {exc}") from exc
    return statements


def _has_top_level_await(node: ast.AST) -> bool:
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
        return False
    if isinstance(node, (ast.Await, ast.AsyncFor, ast.AsyncWith)):
        return True
    return any(_has_top_level_await(child) for child in ast.iter_child_nodes(node))


def _names(stmt: ast.stmt) -> tuple[set[str], set[str]]:
    """(names this statement binds, global names it uses), resolved by Python's own scoping."""
    top = symtable.symtable(ast.unparse(stmt), "<notebook>", "exec")
    binds = {s.get_name() for s in top.get_symbols() if s.is_assigned() or s.is_imported()}
    uses = {s.get_name() for s in top.get_symbols() if s.is_referenced()}
    stack = list(top.get_children())
    while stack:
        table = stack.pop()
        uses |= {s.get_name() for s in table.get_symbols() if s.is_global()}
        stack += table.get_children()
    return binds, uses


def select_statements(statements: list[ast.stmt], required=REQUIRED) -> list[ast.stmt]:
    candidates = []
    for stmt in statements:
        if isinstance(stmt, (ast.Expr, ast.Assert)) or _has_top_level_await(stmt):
            continue
        candidates.append((stmt, *_names(stmt)))

    bound = set().union(*(binds for _, binds, _ in candidates))
    missing = [name for name in required if name not in bound]
    if missing:
        raise NotebookError(
            f"{NOTEBOOK.name} no longer defines: {', '.join(missing)}. "
            "The dashboard needs these names; restore them or update REQUIRED in notebook_loader.py."
        )

    seen, queue, chosen = set(), list(required), set()
    while queue:
        name = queue.pop()
        if name in seen:
            continue
        seen.add(name)
        for i, (_, binds, uses) in enumerate(candidates):
            if name in binds and i not in chosen:
                chosen.add(i)
                queue += uses
    return [candidates[i][0] for i in sorted(chosen)]


def load_notebook(path: Path = NOTEBOOK, required=REQUIRED) -> types.ModuleType:
    """Return a module holding the notebook's definitions."""
    load_dotenv(PROJECT_ROOT / ".env")
    os.chdir(PROJECT_ROOT)  # the notebook opens voice_profile.md, tools/ and outputs/ relatively

    module = types.ModuleType(MODULE_NAME)
    module.__file__ = str(path)
    sys.modules[MODULE_NAME] = module
    body = select_statements(_cell_statements(path), required)
    exec(compile(ast.Module(body=body, type_ignores=[]), str(path), "exec"), module.__dict__)
    return module
