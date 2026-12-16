import { useEffect, useState } from "react";
import { api, errorText } from "../lib/api";
import { clock } from "../lib/text";
import type { Config, RunSummary } from "../lib/types";
import { byAgent, compact, costOf, costText, count, tokensOf, total, usd, type UsageTotal } from "../lib/usage";

type Row = UsageTotal & { agent: string };

interface Measure {
  title: string;
  input: (u: UsageTotal) => number;
  output: (u: UsageTotal) => number;
  label: (u: UsageTotal) => string;
  exact: (value: number) => string;
}

const TOKENS: Measure = {
  title: "Tokens by agent",
  input: (u) => u.input,
  output: (u) => u.output,
  label: (u) => compact(tokensOf(u)),
  exact: count,
};
const COST: Measure = {
  title: "Cost by agent",
  input: (u) => u.inputCost,
  output: (u) => u.outputCost,
  label: costText,
  exact: usd,
};

const LABEL_SPACE = 76; // px kept free at the bar's end for its value

function Bar({ row, measure, max }: { row: Row; measure: Measure; max: number }) {
  const parts = [
    { name: "Input", value: measure.input(row), color: "bg-series-1" },
    { name: "Output", value: measure.output(row), color: "bg-series-2" },
  ].filter((p) => p.value > 0);
  const sum = parts.reduce((s, p) => s + p.value, 0);

  return (
    <div
      className="group relative grid grid-cols-[88px_1fr] items-center rounded-md py-1.5"
      tabIndex={0}
      role="img"
      aria-label={`${row.agent}: ${measure.label(row)}. ${parts.map((p) => `${p.name} ${measure.exact(p.value)}`).join(", ")}`}
    >
      <span className="text-[13px]">{row.agent}</span>
      <span className="flex items-center border-l border-line py-1">
        <span className="flex h-5 gap-0.5 group-hover:brightness-125" style={{ width: `calc((100% - ${LABEL_SPACE}px) * ${max ? sum / max : 0})` }}>
          {parts.map((p) => (
            <span key={p.name} className={`min-w-px last:rounded-r ${p.color}`} style={{ flex: `${p.value / sum} 1 0` }} />
          ))}
        </span>
        <span className="pl-2 text-[13px] tabular-nums">{measure.label(row)}</span>
      </span>
      <span className="pointer-events-none absolute bottom-full left-24 z-10 hidden min-w-40 rounded-lg border border-line bg-side px-3 py-2 text-xs shadow-xl group-hover:block group-focus-visible:block">
        <span className="mb-1 block text-dim">{row.agent}</span>
        {parts.map((p) => (
          <span key={p.name} className="flex items-center gap-2">
            <span className={`h-0.5 w-3 ${p.color}`} />
            <span className="font-semibold tabular-nums">{measure.exact(p.value)}</span>
            <span className="text-dim">{p.name.toLowerCase()}</span>
          </span>
        ))}
        {measure === TOKENS && row.cached > 0 && (
          <span className="mt-1 block text-dim">{count(row.cached)} of the input was cached</span>
        )}
        {measure === COST && row.unpriced.length > 0 && (
          <span className="mt-1 block text-dim">No price for {row.unpriced.join(", ")}</span>
        )}
      </span>
    </div>
  );
}

function Chart({ rows, measure }: { rows: Row[]; measure: Measure }) {
  const max = Math.max(...rows.map((r) => measure.input(r) + measure.output(r)));
  return (
    <section className="card p-5">
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="text-sm font-semibold">{measure.title}</h2>
        <span className="ml-auto flex gap-4 text-xs text-dim">
          <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-series-1" /> Input</span>
          <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-series-2" /> Output</span>
        </span>
      </div>
      {rows.map((row) => <Bar key={row.agent} row={row} measure={measure} max={max} />)}
    </section>
  );
}

function UsageTable({ rows, sum }: { rows: Row[]; sum: UsageTotal }) {
  const cells = (u: UsageTotal) => [count(u.calls), count(u.input), count(u.cached), count(u.output), count(tokensOf(u)), costText(u)];
  const share = (u: UsageTotal) => (costOf(sum) ? `${Math.round((costOf(u) / costOf(sum)) * 100)}%` : "–");
  return (
    <div className="card overflow-x-auto" tabIndex={0} role="region" aria-label="Usage table">
      <table className="w-full text-right text-[13px] whitespace-nowrap tabular-nums [&_td]:px-4 [&_td]:py-2.5 [&_th]:px-4 [&_th]:py-2.5">
        <thead>
          <tr className="border-b border-line text-xs text-dim [&>th]:font-medium">
            <th scope="col" className="text-left">Agent</th>
            <th scope="col">Times run</th>
            <th scope="col">Input</th>
            <th scope="col">of which cached</th>
            <th scope="col">Output</th>
            <th scope="col">Total tokens</th>
            <th scope="col">Cost</th>
            <th scope="col">Share of cost</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.agent} className="border-b border-line">
              <th scope="row" className="text-left font-normal">{row.agent}</th>
              {cells(row).map((c, i) => <td key={i}>{c}</td>)}
              <td>{share(row)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <th scope="row" className="text-left">Total</th>
            {cells(sum).map((c, i) => <td key={i}>{c}</td>)}
            <td>{share(sum)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

const name = (run: RunSummary) => {
  const text = "topic" in run.inputs ? run.inputs.topic : run.inputs.article_text || run.inputs.article_url;
  return `${clock(run.created)} ${run.workflow === "post" ? "Post" : "Comment"}: ${text.slice(0, 50)}${text.length > 50 ? "…" : ""}`;
};

export function UsageView({ config, active }: { config: Config; active: boolean }) {
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [picked, setPicked] = useState("all");
  const [error, setError] = useState("");

  useEffect(() => {
    const load = () => api.runs().then((r) => { setRuns(r); setError(""); }, (e) => setError(errorText(e)));
    load();
    if (!active) return;
    const timer = setInterval(load, 2000); // follow the run in progress
    return () => clearInterval(timer);
  }, [active]);

  const used = runs?.filter((r) => r.usage.length) ?? [];
  const entries = used.filter((r) => picked === "all" || r.id === picked).flatMap((r) => r.usage);
  const rows = byAgent(entries);
  const sum = total(entries);

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto max-w-5xl space-y-5">
        {error && <p role="alert" className="text-bad">{error}</p>}
        {runs && !used.length && <p>No usage yet. Tokens and cost appear here once an agent finishes.</p>}
        {used.length > 0 && (
          <>
            <label className="flex items-center gap-3 text-[13px]">
              <span className="text-dim">Show</span>
              <select className="field max-w-md" value={picked} onChange={(e) => setPicked(e.target.value)}>
                <option value="all">All runs since the dashboard started ({used.length})</option>
                {used.map((run) => <option key={run.id} value={run.id}>{name(run)}</option>)}
              </select>
            </label>

            <dl className="flex flex-wrap items-end gap-x-12 gap-y-4">
              <div>
                <dt className="text-[13px] text-dim">Total cost</dt>
                <dd className="text-5xl font-semibold tracking-tight">{costText(sum)}</dd>
              </div>
              <div>
                <dt className="text-[13px] text-dim">Total tokens</dt>
                <dd className="text-2xl font-semibold">{count(tokensOf(sum))}</dd>
              </div>
              {picked === "all" && used.length > 1 && !sum.unpriced.length && (
                <div>
                  <dt className="text-[13px] text-dim">Average cost per run</dt>
                  <dd className="text-2xl font-semibold">{usd(costOf(sum) / used.length)}</dd>
                </div>
              )}
            </dl>

            <div className="grid gap-5 lg:grid-cols-2">
              <Chart rows={rows} measure={TOKENS} />
              <Chart rows={rows} measure={COST} />
            </div>
            <UsageTable rows={rows} sum={sum} />

            <p className="text-xs leading-relaxed text-dim">
              {config.demo && "Demo data: no tokens were used and nothing was charged. "}
              {sum.unpriced.length > 0 && `No price is set for ${sum.unpriced.join(", ")}, so its cost is missing. Add it in dashboard/server/pricing.py. `}
              Costs are estimates from OpenAI's standard prices on {config.pricesChecked}. Your OpenAI bill is the final figure.
              Tavily searches aren't included, and neither is a request that was cut off when a run stopped.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
