import {
  Activity, BookOpenText, Check, CircleAlert, CircleCheck, ExternalLink, Eye, FileText, Fingerprint, Globe,
  LineChart, MessageSquareText, PenLine, RotateCcw, Telescope, type LucideIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { elapsed, clock, host, label, outputText, previewJson, sources, words } from "../lib/text";
import { isActive, useNow, type RunState, type Step, type Tone } from "../lib/run";
import { compact, costText, tokensOf, total } from "../lib/usage";
import type { AgentName, Check as CheckResult, Workflow } from "../lib/types";

export const AGENTS: Record<AgentName, { icon: LucideIcon; job: string }> = {
  Researcher: { icon: Telescope, job: "Finds current facts on the web" },
  Analyst: { icon: LineChart, job: "Works out what it means for your audience" },
  Writer: { icon: PenLine, job: "Writes the post in your voice" },
  Reader: { icon: BookOpenText, job: "Pulls out the author's claims" },
  Commenter: { icon: MessageSquareText, job: "Drafts the reply in your voice" },
};

export const PIPELINE: Record<Workflow, AgentName[]> = {
  post: ["Researcher", "Analyst", "Writer"],
  comment: ["Reader", "Researcher", "Commenter"],
};

export const verdictColor = { PASS: "text-ok", REVIEW: "text-warn", FLAGGED: "text-bad" };
const dotColor: Record<Tone, string> = { info: "bg-blue", ok: "bg-ok", warn: "bg-warn", bad: "bg-bad" };

const STATUS: Record<Step["status"], { text: string; color: string }> = {
  working: { text: "Working", color: "text-cyan" },
  review: { text: "Needs review", color: "text-warn" },
  done: { text: "Done", color: "text-ok" },
  failed: { text: "Failed", color: "text-bad" },
  stopped: { text: "Stopped", color: "text-dim" },
};

function activity(step: Step): string {
  if (step.output) {
    const { hook_options: _options, ...rest } = step.output; // the post itself is the useful preview
    return outputText(rest);
  }
  const text = previewJson(step.raw);
  if (text) return text;
  if (step.status !== "working") return "No output";
  const open = step.tools.filter((t) => t.output === undefined).length;
  if (open) return `Searching the web (${open} ${open === 1 ? "query" : "queries"} open)`;
  return step.tools.length ? "Reading search results" : "Thinking";
}

export function AgentCard({ name, order, run, onOpen }: {
  name: AgentName;
  order: number;
  run: RunState;
  onOpen: () => void;
}) {
  const { icon: Icon, job } = AGENTS[name];
  const step = run.steps.findLast((s) => s.agent === name);
  const body = useRef<HTMLParagraphElement>(null);
  const now = useNow(step?.status === "working");
  const text = step ? activity(step) : job;
  const working = step?.status === "working";
  const used = step?.usage && total([step.usage]);

  useEffect(() => {
    // Follow streaming text; show finished output from the top
    if (body.current) body.current.scrollTop = working ? body.current.scrollHeight : 0;
  }, [text, working]);

  return (
    <button
      type="button"
      onClick={onOpen}
      className="card flex h-full w-full flex-col text-left hover:border-dim"
      data-state={step?.status ?? "idle"}
      data-agent={name}
    >
      <span className="flex items-center gap-2 rounded-t-xl border-b border-line bg-head px-3 py-2">
        <Icon size={17} className="text-violet" aria-hidden />
        <span className="text-sm font-semibold">{name}</span>
        <span className={`ml-auto flex items-center gap-1 text-xs ${step ? STATUS[step.status].color : "text-dim"}`}>
          {step?.status === "done" && <Check size={13} aria-hidden />}
          {step ? (step.rewrite && working ? "Revising" : step.redo && working ? "Redoing" : step.reused ? "Reused" : STATUS[step.status].text) : `Step ${order}`}
        </span>
      </span>
      <span className="flex min-h-0 flex-1 flex-col p-3">
        <span
          ref={body}
          className={`min-h-0 flex-1 overflow-hidden text-xs leading-relaxed whitespace-pre-line ${step ? "text-ink/85" : "text-dim"}`}
        >
          {text}
          {working && <span className="ml-0.5 inline-block h-3 w-1.5 animate-caret bg-cyan align-middle" />}
        </span>
        {step && (
          <span className="mt-2 flex gap-3 font-mono text-[11px] text-dim">
            {!step.reused && <span>{step.duration !== undefined ? `${step.duration}s` : elapsed(now - step.startedAt)}</span>}
            {step.reused && <span>from the earlier run</span>}
            {used && <span>{compact(tokensOf(used))} tok</span>}
            {used && <span>{costText(used)}</span>}
            {step.edited && <span className="text-warn">edited</span>}
          </span>
        )}
      </span>
    </button>
  );
}

function RobotIcon() {
  return (
    <svg viewBox="0 0 64 56" className="h-14 w-16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden>
      <path d="M32 5v9M8 29H4v10h4M56 29h4v10h-4" />
      <circle cx="32" cy="5" r="2.5" fill="currentColor" stroke="none" />
      <rect x="9" y="15" width="46" height="36" rx="13" />
      <circle cx="23" cy="30" r="3.5" fill="currentColor" stroke="none" />
      <circle cx="41" cy="30" r="3.5" fill="currentColor" stroke="none" />
      <path d="M25 41c4 3 10 3 14 0" />
    </svg>
  );
}

export function Hub({ workflow, run, onReview }: { workflow: Workflow; run: RunState; onReview: () => void }) {
  const active = isActive(run);
  const now = useNow(active);
  const used = total(run.steps.flatMap((s) => s.usage ?? []));
  const current = run.steps.findLast((s) => s.status === "working" || s.status === "review");
  const segments: (Step["status"] | undefined)[] = PIPELINE[workflow].map((name) => run.steps.findLast((s) => s.agent === name)?.status);
  if (workflow === "post") segments.push(run.checks.length ? "done" : undefined); // the Humanizer

  const message = {
    idle: "Ready",
    running: current ? `${current.agent} is ${current.redo ? "redoing its work" : current.rewrite ? "revising" : "working"}` : "Handing over",
    paused: `${current?.agent ?? "Agent"} is waiting`,
    completed: "Finished",
    failed: "Run failed",
    stopped: "Run stopped",
  }[run.status];

  return (
    <section className="hub flex h-full flex-col items-center justify-center rounded-3xl px-3 py-4 text-center" data-active={run.status === "running"}>
      <span className="text-cyan drop-shadow-[0_0_8px_rgb(45_231_243/0.6)]">
        <RobotIcon />
      </span>
      <h2 className="mt-1.5 text-lg font-semibold">Orchestrator</h2>
      <p className={`text-xs ${run.status === "failed" ? "text-bad" : run.status === "paused" ? "text-warn" : "text-cyan"}`} aria-live="polite">
        {message}
      </p>
      {run.startedAt && (
        <p className="mt-0.5 font-mono text-xs text-dim">{elapsed((run.endedAt ?? now) - run.startedAt)}</p>
      )}
      {used.calls > 0 && (
        <p className="mt-0.5 font-mono text-[11px] text-dim">{compact(tokensOf(used))} tok {costText(used)}</p>
      )}
      {run.status === "paused" ? (
        <button type="button" className="btn mt-2 border-warn px-2.5 py-1 text-xs text-warn" onClick={onReview}>
          <Eye size={13} aria-hidden /> Review output
        </button>
      ) : (
        <div className="mt-3 flex gap-1.5" aria-hidden>
          {segments.map((status, i) => (
            <span
              key={i}
              className={`h-1 w-6 rounded-full ${
                status === "done" ? "bg-cyan" : status === "working" ? "animate-search bg-cyan" : status === "failed" ? "bg-bad" : "bg-line"
              }`}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export function SearchCard({ run }: { run: RunState }) {
  const research = run.steps.findLast((s) => s.agent === "Researcher");
  const tools = research?.tools ?? []; // only the latest version's searches
  const searching = tools.some((t) => t.output === undefined) && isActive(run);
  return (
    <section className="card flex h-full flex-col" data-state={searching ? "working" : "idle"}>
      <h2 className="flex items-center gap-2 rounded-t-xl border-b border-line bg-head px-3 py-2 text-sm font-semibold">
        <Globe size={17} className="text-violet" aria-hidden /> Web search
        <span className="ml-auto text-xs font-normal text-dim">
          {tools.length ? `${tools.length} ${tools.length === 1 ? "query" : "queries"}` : "Tavily"}
        </span>
      </h2>
      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3 text-xs" tabIndex={0} aria-label="Search queries and sources">
        {!tools.length && (
          <p className="text-dim">
            {research?.reused ? "Research reused from the earlier run. Open that run to see its searches." : "The Researcher's searches and sources appear here."}
          </p>
        )}
        {tools.map((tool) => (
          <div key={tool.id}>
            <p className={`font-mono text-[11.5px] text-cyan ${tool.output === undefined && searching ? "animate-search" : ""}`}>
              {tool.query}
            </p>
            {sources(tool.output ?? "").map((s, i) => (
              <a
                key={i}
                href={s.url}
                target="_blank"
                rel="noreferrer"
                className="mt-1 flex items-center gap-1.5 text-ink/80 hover:text-cyan"
              >
                <FileText size={12} className="shrink-0 text-dim" aria-hidden />
                <span className="truncate">{s.title}</span>
                <span className="ml-auto shrink-0 text-dim">{host(s.url)}, {s.date}</span>
              </a>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

export function ScoreBars({ check }: { check: CheckResult }) {
  return (
    <span className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1 text-[11px] text-dim">
      {check.checks.map((c) => (
        <span key={c.name} className="contents">
          <span>{label(c.name)}</span>
          <span className="h-1 overflow-hidden rounded-full bg-line">
            <span
              className={`block h-full rounded-full ${c.score >= 70 ? "bg-ok" : c.score >= 50 ? "bg-warn" : "bg-bad"}`}
              style={{ width: `${c.score}%` }}
            />
          </span>
          <span className="text-right font-mono tabular-nums">{Math.round(c.score)}</span>
        </span>
      ))}
    </span>
  );
}

export function HumanizerCard({ run, onOpen }: { run: RunState; onOpen: () => void }) {
  const final = run.result?.check;
  const check = final ?? run.checks.at(-1);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="card flex h-full w-full flex-col text-left hover:border-dim"
      data-agent="Humanizer"
    >
      <span className="flex w-full items-center gap-2 rounded-t-xl border-b border-line bg-head px-3 py-2">
        <Fingerprint size={17} className="text-violet" aria-hidden />
        <span className="text-sm font-semibold">Humanizer</span>
        <span className={`ml-auto text-xs ${check ? verdictColor[check.verdict] : "text-dim"}`}>
          {check ? label(check.verdict) : "Step 4"}
        </span>
      </span>
      <span className="w-full flex-1 p-3">
        {check ? (
          <>
            <span className="mb-2 flex items-baseline gap-1.5">
              <span className="text-2xl leading-none font-semibold tabular-nums">{check.score}</span>
              <span className="text-xs text-dim">human score of 100</span>
            </span>
            <ScoreBars check={check} />
          </>
        ) : (
          <span className="text-xs leading-relaxed text-dim">
            Cleans stock phrasing and scores how human the draft reads. A low score sends it back to the Writer once.
          </span>
        )}
      </span>
    </button>
  );
}

export function ResultCard({ workflow, run, onOpen, onRedo }: {
  workflow: Workflow;
  run: RunState;
  onOpen: () => void;
  onRedo: () => void;
}) {
  const name = workflow === "post" ? "LinkedIn post" : "LinkedIn comment";
  const { result } = run;
  return (
    <section className="card flex h-full flex-col">
      <h2 className="flex items-center gap-2 rounded-t-xl border-b border-line bg-head px-3.5 py-2.5 text-sm font-semibold">
        {run.status === "failed" ? (
          <CircleAlert size={18} className="text-bad" aria-hidden />
        ) : (
          <CircleCheck size={18} className={result ? "text-ok" : "text-dim"} aria-hidden />
        )}
        {name}
        {result && <span className="ml-auto text-xs font-normal text-dim">{words(result.text)} words</span>}
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5 text-[13px] leading-relaxed whitespace-pre-line" tabIndex={0} aria-label={name}>
        {result ? (
          result.text
        ) : run.status === "failed" ? (
          <>
            <p className="font-medium text-bad">The run stopped with an error.</p>
            <p className="mt-1.5 break-words text-dim">{run.error}</p>
            <p className="mt-1.5 text-dim">Your request is still filled in, so you can start it again.</p>
          </>
        ) : (
          <p className="text-dim">
            {run.status === "stopped"
              ? "You stopped this run before it finished."
              : `The finished ${workflow === "post" ? "post" : "comment"} appears here, ready to copy into LinkedIn.`}
          </p>
        )}
      </div>
      {result && (
        <div className="flex gap-2 border-t border-line p-3">
          <button type="button" className="btn flex-1" onClick={onOpen}>
            <ExternalLink size={14} aria-hidden /> Open {workflow === "post" ? "post" : "comment"}
          </button>
          <button type="button" className="btn flex-1" onClick={onRedo}>
            <RotateCcw size={14} aria-hidden /> Change direction
          </button>
        </div>
      )}
    </section>
  );
}

export function ActivityLog({ run }: { run: RunState }) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [run.log.length]);

  return (
    <section className="card flex h-full flex-col">
      <h2 className="flex items-center gap-2 rounded-t-xl border-b border-line bg-head px-3.5 py-2.5 text-sm font-semibold">
        <Activity size={16} className="text-cyan" aria-hidden /> Activity log
        {run.checks.length > 1 && (
          <span className="ml-auto flex items-center gap-1 text-xs font-normal text-dim">
            <RotateCcw size={12} aria-hidden /> revised
          </span>
        )}
      </h2>
      <ol ref={list} role="log" tabIndex={0} aria-label="Activity log" className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3.5 text-xs">
        {!run.log.length && <li className="text-dim">Nothing yet. Start a run to see each hand-over.</li>}
        {run.log.map((entry) => (
          <li key={entry.id} className="flex gap-2">
            <time className="shrink-0 font-mono text-[11px] leading-4 text-dim">{clock(entry.ts)}</time>
            <span className={`mt-[5px] size-1.5 shrink-0 rounded-full ${dotColor[entry.tone]}`} />
            <span className="min-w-0 break-words">{entry.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
