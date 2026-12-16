import { Bot, ChartColumn, FileText, History, MessageSquareText, Square, X, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Canvas } from "./components/Canvas";
import { Drawer } from "./components/Drawer";
import { EMPTY_FORMS, RequestCard, type Forms } from "./components/RequestCard";
import { ResultDialog } from "./components/ResultDialog";
import { UsageView } from "./components/UsageView";
import { AgentsView, RunsView } from "./components/Views";
import { api, errorText, type Review, type StartAt } from "./lib/api";
import { isActive, useRun } from "./lib/run";
import type { AgentName, Config, RunSummary, Workflow } from "./lib/types";

type View = Workflow | "agents" | "runs" | "usage";

const NAV: { view: View; name: string; icon: LucideIcon }[] = [
  { view: "post", name: "Post", icon: FileText },
  { view: "comment", name: "Comment", icon: MessageSquareText },
  { view: "agents", name: "Agents", icon: Bot },
  { view: "runs", name: "Runs", icon: History },
  { view: "usage", name: "Usage", icon: ChartColumn },
];
const TITLES: Record<View, string> = { post: "Write a post", comment: "Reply to a post", agents: "Agents", runs: "Runs",
  usage: "Tokens and cost",
};

function BrandMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-8 text-cyan" fill="currentColor" stroke="currentColor" strokeWidth="1.2" aria-hidden>
      <path d="M6 6l12 4-9 9z" fill="none" />
      <circle cx="6" cy="6" r="2.6" />
      <circle cx="18" cy="10" r="2.6" />
      <circle cx="9" cy="19" r="2.6" />
    </svg>
  );
}

export function App() {
  const [config, setConfig] = useState<Config | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<View>("post");
  const [forms, setForms] = useState<Forms>(EMPTY_FORMS);
  const [ids, setIds] = useState<Record<Workflow, string | null>>({ post: null, comment: null });
  const [drawer, setDrawer] = useState<AgentName | "Humanizer" | null>(null);
  const [dialog, setDialog] = useState<"result" | "redo" | null>(null);
  const [starting, setStarting] = useState(false);
  const navigated = useRef(false);

  const post = useRun(ids.post, useCallback(() => setIds((i) => ({ ...i, post: null })), []));
  const comment = useRun(ids.comment, useCallback(() => setIds((i) => ({ ...i, comment: null })), []));
  const runs = { post, comment };
  const activeWorkflow = isActive(post) ? "post" : isActive(comment) ? "comment" : null;

  const openRun = useCallback((run: RunSummary) => {
    setIds((i) => ({ ...i, [run.workflow]: run.id }));
    setForms((f) => ({ ...f, [run.workflow]: { ...f[run.workflow], ...run.inputs }, pause: run.pause }));
    setView(run.workflow);
    setDrawer(null);
  }, []);

  useEffect(() => {
    api.config().then(setConfig, (e) => setError(errorText(e)));
    // After a page refresh, pick up the latest run, unless the user has already gone somewhere
    api.runs().then(([latest]) => latest && !navigated.current && openRun(latest), () => {});
  }, [openRun]);

  const workflow = view === "post" || view === "comment" ? view : null;
  const run = workflow ? runs[workflow] : null;
  const runId = workflow && ids[workflow];
  const waiting = run?.steps.find((s) => s.status === "review");

  // Open the editor as soon as an agent is waiting for review
  useEffect(() => {
    if (waiting) setDrawer(waiting.agent);
  }, [waiting?.step, waiting?.agent]);

  async function start(target: Workflow) {
    setStarting(true);
    setError("");
    try {
      const created = await api.start(target, forms[target], forms.pause);
      setDrawer(null);
      setIds((i) => ({ ...i, [target]: created.id }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStarting(false);
    }
  }

  async function stop() {
    if (activeWorkflow) await api.stop(ids[activeWorkflow]!);
  }

  async function resume(step: number, review: Review) {
    await api.resume(runId!, step, review);
    setDrawer(null);
  }

  async function redo(startAt: StartAt, directions: string) {
    const created = await api.redo(runId!, startAt, directions, forms.pause);
    setDialog(null);
    setDrawer(null);
    setIds((i) => ({ ...i, [created.workflow]: created.id }));
  }

  const locked = activeWorkflow
    ? activeWorkflow === workflow ? "A run is in progress" : `Wait for the ${activeWorkflow} run to finish`
    : starting ? "Starting" : null;

  return (
    <div className="flex h-dvh">
      <nav className="flex w-[68px] shrink-0 flex-col items-center gap-1 border-r border-line bg-side py-4 md:w-[84px]" aria-label="Main">
        <div className="mb-5"><BrandMark /></div>
        {NAV.map(({ view: target, name, icon: Icon }) => (
          <button
            key={target}
            type="button"
            onClick={() => {
              navigated.current = true;
              setView(target);
              setDrawer(null);
            }}
            aria-current={view === target ? "page" : undefined}
            className="relative flex w-[58px] flex-col items-center gap-1 rounded-xl py-2.5 text-[11px] text-dim hover:text-ink aria-[current]:bg-cyan/10 aria-[current]:text-cyan md:w-[66px] md:text-xs"
          >
            <Icon size={20} aria-hidden />
            {name}
            {activeWorkflow === target && (
              <span className="absolute top-2 right-3 size-2 animate-search rounded-full bg-cyan" role="img" aria-label="Running" />
            )}
          </button>
        ))}
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-side px-5">
          <h1 className="text-[15px] font-semibold">{TITLES[view]}</h1>
          {config?.demo && (
            <span className="rounded-md border border-warn/50 px-2 py-0.5 text-xs text-warn">Demo data</span>
          )}
          {activeWorkflow && (
            <button type="button" className="btn ml-auto" onClick={() => stop().catch((e) => setError(errorText(e)))}>
              <Square size={12} aria-hidden /> Stop run
            </button>
          )}
        </header>

        {error && (
          <div role="alert" className="flex items-center gap-3 border-b border-bad/40 bg-bad/10 px-5 py-2.5 text-[13px]">
            {error}
            <button type="button" onClick={() => setError("")} aria-label="Dismiss" className="ml-auto text-dim hover:text-ink">
              <X size={16} aria-hidden />
            </button>
          </div>
        )}

        <main className="min-h-0 flex-1">
          {config && workflow && run && (
            <Canvas
              key={workflow}
              workflow={workflow}
              run={run}
              onAgent={setDrawer}
              onResult={() => setDialog("result")}
              onRedo={() => setDialog("redo")}
              onReview={() => waiting && setDrawer(waiting.agent)}
              request={
                <RequestCard
                  workflow={workflow}
                  config={config}
                  forms={forms}
                  setForms={setForms}
                  locked={locked}
                  onRun={() => start(workflow)}
                />
              }
            />
          )}
          {config && view === "agents" && <AgentsView config={config} />}
          {config && view === "usage" && <UsageView config={config} active={activeWorkflow !== null} />}
          {view === "runs" && <RunsView onOpen={openRun} />}
        </main>
      </div>

      {drawer && run && (
        <Drawer
          key={drawer}
          name={drawer}
          run={run}
          info={config?.agents.find((a) => a.name === drawer)}
          onClose={() => setDrawer(null)}
          onContinue={resume}
          onStop={stop}
        />
      )}
      {dialog && workflow && runId && run?.result && (
        <ResultDialog runId={runId} workflow={workflow} result={run.result}
          startRedo={dialog === "redo"}
          locked={locked}
          onRedo={redo}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
