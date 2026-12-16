import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorText } from "../lib/api";
import { clock, label } from "../lib/text";
import type { Config, RunStatus, RunSummary } from "../lib/types";
import { costText, total } from "../lib/usage";
import { AGENTS } from "./Nodes";

const statusColor: Record<RunStatus, string> = {
  running: "text-cyan", paused: "text-warn", completed: "text-ok", failed: "text-bad", stopped: "text-dim",
};

export function AgentsView({ config }: { config: Config }) {
  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto max-w-3xl space-y-3">
        <p className="mb-5 text-sm text-dim">
          These agents are read from multi_agent_workflows.ipynb when the dashboard starts. Change them there and restart to see the update.
        </p>
        {config.agents.map((agent) => {
          const { icon: Icon, job } = AGENTS[agent.name];
          return (
            <details key={agent.name} className="card group">
              <summary className="flex list-none items-center gap-3 p-4">
                <Icon size={20} className="shrink-0 text-violet" aria-hidden />
                <span>
                  <span className="block font-semibold">{agent.name}</span>
                  <span className="text-[13px] text-dim">{job}</span>
                </span>
                <span className="ml-auto font-mono text-xs text-dim max-sm:hidden">{agent.model}</span>
                <ChevronRight size={16} className="shrink-0 text-dim transition-transform group-open:rotate-90" aria-hidden />
              </summary>
              <div className="space-y-3 border-t border-line p-4 text-[13px]">
                <p><span className="text-dim">Returns:</span> {agent.output.map(label).join(", ")}</p>
                {agent.tools.length > 0 && <p><span className="text-dim">Tools:</span> {agent.tools.join(", ")}</p>}
                <div className="max-h-96 overflow-y-auto rounded-lg border border-line bg-well p-3 text-xs leading-relaxed break-words whitespace-pre-wrap" tabIndex={0}>
                  {agent.instructions}
                </div>
              </div>
            </details>
          );
        })}
      </div>
    </div>
  );
}

export function RunsView({ onOpen }: { onOpen: (run: RunSummary) => void }) {
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.runs().then(setRuns, (e) => setError(errorText(e)));
  }, []);

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto max-w-3xl">
        <p className="mb-5 text-sm text-dim">
          Runs since the dashboard started. Saved posts and comments stay in the outputs folder.
        </p>
        {error && <p role="alert" className="text-bad">{error}</p>}
        {runs?.length === 0 && <p>No runs yet. Open Post or Comment to start one.</p>}
        <ul className="space-y-2">
          {runs?.map((run) => (
            <li key={run.id}>
              <button type="button" onClick={() => onOpen(run)} className="card flex w-full items-center gap-4 p-4 text-left hover:border-dim">
                <time className="font-mono text-xs text-dim">{clock(run.created)}</time>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">
                    {"topic" in run.inputs ? run.inputs.topic : run.inputs.article_text || run.inputs.article_url}
                  </span>
                  <span className="text-xs text-dim">
                    {"topic" in run.inputs ? label(run.inputs.format_type) : `Comment, ${label(run.inputs.stance).toLowerCase()}`}
                    {run.directions.length > 0 && `, directions: ${run.directions.at(-1)}`}
                  </span>
                </span>
                {run.usage.length > 0 && <span className="font-mono text-xs text-dim">{costText(total(run.usage))}</span>}
                <span className={`text-xs ${statusColor[run.status]}`}>{label(run.status)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
