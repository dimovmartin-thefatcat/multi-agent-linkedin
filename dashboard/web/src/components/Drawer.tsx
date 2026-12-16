import { ArrowRight, RotateCcw, Square, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { errorText, type Review } from "../lib/api";
import type { RunState, Step } from "../lib/run";
import { label, outputFields, previewJson, sources } from "../lib/text";
import type { AgentInfo, AgentName, Output } from "../lib/types";
import { AGENTS, ScoreBars, verdictColor } from "./Nodes";

function Section({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details open={open} className="border-b border-line py-3">
      <summary className="text-xs font-semibold text-dim hover:text-ink">{title}</summary>
      <div className="mt-2.5 text-[13px] leading-relaxed">{children}</div>
    </details>
  );
}

const Block = ({ children }: { children: ReactNode }) => (
  <div className="max-h-72 overflow-y-auto rounded-lg border border-line bg-well p-3 text-xs leading-relaxed break-words whitespace-pre-wrap" tabIndex={0}>
    {children}
  </div>
);

export function OutputView({ output }: { output: Output }) {
  return (
    <dl className="space-y-3">
      {outputFields(output).map(([key, value]) => (
        <div key={key}>
          {outputFields(output).length > 1 && <dt className="mb-0.5 text-xs text-dim">{label(key)}</dt>}
          <dd className="break-words whitespace-pre-wrap">
            {Array.isArray(value) ? (
              <ul className="list-disc space-y-1 pl-4">{value.map((v, i) => <li key={i}>{v}</li>)}</ul>
            ) : value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function ReviewForm({ step, onContinue, onStop }: {
  step: Step;
  onContinue: (review: Review) => Promise<void>;
  onStop: () => Promise<void>;
}) {
  const [directions, setDirections] = useState("");
  const original = step.output!;
  const toText = (v: string | string[]) => (Array.isArray(v) ? v.join("\n") : v);
  const [draft, setDraft] = useState(() =>
    Object.fromEntries(outputFields(original).map(([k, v]) => [k, toText(v)])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed = outputFields(original).some(([k, v]) => draft[k] !== toText(v));

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  function edits(): Output | undefined {
    if (!changed) return undefined;
    const edited = Object.fromEntries(Object.entries(draft).map(([k, v]) =>
      [k, Array.isArray(original[k]) ? v.split("\n").map((line) => line.trim()).filter(Boolean) : v]));
    return { ...original, ...edited };
  }

  return (
    <form
      className="rounded-xl border border-warn/60 p-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        act(() => onContinue({ output: edits() }));
      }}
    >
      <p className="mb-3 text-[13px]">
        The run is paused. Edit anything below before it goes to the next step.
        {step.agent === "Writer" && !step.rewrite && " The Humanizer cleans and scores your version next."}
        {step.rewrite && " This version is kept only if it scores higher than the earlier draft."}
      </p>
      <div className="space-y-3">
        {outputFields(original).map(([key, value]) => (
          <label key={key} className="block">
            <span className="mb-1 block text-xs text-dim">
              {label(key)}{Array.isArray(value) && " (one per line)"}
            </span>
            <textarea
              className="field field-sizing-content max-h-80 min-h-9 resize-y leading-relaxed"
              value={draft[key]}
              onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
            />
          </label>
        ))}
      </div>
      {error && <p role="alert" className="mt-3 text-[13px] text-bad">{error}</p>}
      <div className="mt-3.5 flex gap-2">
        <button className="btn btn-primary flex-1" disabled={busy}>
          {changed ? "Save and continue" : "Continue"} <ArrowRight size={14} aria-hidden />
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => act(onStop)}>
          <Square size={12} aria-hidden /> Stop run
        </button>
      </div>
      <div className="mt-4 border-t border-line pt-3.5">
        <label className="block">
          <span className="mb-1 block text-[13px] font-medium">Not what you wanted?</span>
          <span className="mb-2 block text-xs leading-relaxed text-dim">
            Say what should change and the {step.agent} does it again{step.agent === "Researcher" && " with new searches"}. The agents after it follow
            your directions too.
          </span>
          <textarea
            className="field field-sizing-content max-h-60 min-h-16 resize-y leading-relaxed"
            value={directions}
            onChange={(e) => setDirections(e.target.value)}
            placeholder={step.agent === "Researcher" ? "Only Conversational AI in customer service. Drop the 2023 survey." : "Shorter, and less about technology."}
          />
        </label>
        <button
          type="button"
          className="btn mt-2 w-full"
          disabled={busy || !directions.trim()}
          onClick={() => act(() => onContinue({ output: edits(), directions }))}
        >
          <RotateCcw size={14} aria-hidden /> Send back to {step.agent}
        </button>
      </div>
    </form>
  );
}

function AgentDetails({ name, run, info, onContinue, onStop }: {
  name: AgentName;
  run: RunState;
  info?: AgentInfo;
  onContinue: (step: number, review: Review) => Promise<void>;
  onStop: () => Promise<void>;
}) {
  const steps = run.steps.filter((s) => s.agent === name);
  const [picked, setPicked] = useState<number | null>(null);
  const step = steps.find((s) => s.step === picked) ?? steps.at(-1);
  const partial = step && !step.output ? previewJson(step.raw) : "";

  return (
    <>
      {steps.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {steps.map((s, i) => (
            <button
              key={s.step}
              type="button"
              aria-pressed={s === step}
              onClick={() => setPicked(s.step)}
              className="btn px-2.5 py-1 text-xs aria-pressed:border-cyan aria-pressed:text-cyan"
            >
              {s.rewrite ? "Rewrite" : `Version ${i + 1}`}
            </button>
          ))}
        </div>
      )}

      {step?.status === "review" && (
        <ReviewForm key={step.step} step={step} onContinue={(review) => onContinue(step.step, review)} onStop={onStop} />
      )}
      {step?.sentBack && (
        <p className="mb-2 rounded-lg border border-warn/50 px-3 py-2 text-[13px]">
          <span className="text-warn">You sent this version back:</span> {step.sentBack}
        </p>
      )}
      {step && step.status !== "review" && (
        <Section title={step.edited ? "Output (edited by you)" : "Output"}>
          {step.output ? <OutputView output={step.output} /> : (
            <p className="whitespace-pre-wrap text-ink/85">
              {partial || (step.status === "working" ? "Thinking. Text appears here as it's written." : "This agent stopped before producing output.")}
            </p>
          )}
        </Section>
      )}
      {step && step.tools.length > 0 && (
        <Section title={`Web searches (${step.tools.length})`}>
          <ul className="space-y-3">
            {step.tools.map((tool) => (
              <li key={tool.id}>
                <p className="font-mono text-xs text-cyan">{tool.query}</p>
                {sources(tool.output ?? "").map((s, i) => (
                  <a key={i} href={s.url} target="_blank" rel="noreferrer" className="mt-1 block truncate text-xs underline decoration-line underline-offset-2 hover:text-cyan">
                    {s.title} ({s.date})
                  </a>
                ))}
                {tool.output && (
                  <details className="mt-1.5">
                    <summary className="text-xs text-dim">Raw result</summary>
                    <div className="mt-1.5"><Block>{tool.output}</Block></div>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {step && <Section title="Input" open={step.status !== "review"}><Block>{step.input}</Block></Section>}
      {info && (
        <Section title="Instructions" open={!step}>
          <p className="mb-2 text-xs text-dim">
            {info.model} · defined in multi_agent_workflows.ipynb. Edit it there and restart the dashboard.
          </p>
          <Block>{info.instructions}</Block>
        </Section>
      )}
    </>
  );
}

function HumanizerDetails({ run }: { run: RunState }) {
  if (!run.checks.length) {
    return (
      <p className="text-[13px] leading-relaxed text-dim">
        No score yet. After the Writer finishes, local scripts remove invisible characters, em dashes and stock words,
        then score the draft on five checks. The score is a rough guide, not a real AI-detector verdict.
      </p>
    );
  }
  const final = run.result?.check;
  return (
    <>
      {final?.rewritten && <p className="mb-3 text-[13px] text-ok">The rewrite scored higher, so it was kept.</p>}
      {final && !final.rewritten && final.rewrite_score !== null && (
        <p className="mb-3 text-[13px] text-warn">The rewrite didn't score higher, so the first draft was kept.</p>
      )}
      {run.checks.map((check, i) => (
        <Section key={i} title={i === 0 ? "First draft" : "Rewrite"}>
          <p className="mb-2">
            <span className="text-2xl font-semibold tabular-nums">{check.score}</span>{" "}
            <span className={verdictColor[check.verdict]}>{label(check.verdict)}</span>
          </p>
          <ScoreBars check={check} />
          <ul className="mt-3 space-y-1 text-xs text-dim">
            {check.checks.map((c) => <li key={c.name}><span className="text-ink">{label(c.name)}:</span> {c.detail}</li>)}
          </ul>
          <p className="mt-3 text-xs text-dim">{check.removed} characters or words cleaned</p>
          {check.flags.map((f) => (
            <p key={f.name} className="mt-2 text-xs"><span className="text-warn">{f.name}:</span> {f.fix}</p>
          ))}
        </Section>
      ))}
    </>
  );
}

export function Drawer({ name, run, info, onClose, ...actions }: {
  name: AgentName | "Humanizer";
  run: RunState;
  info?: AgentInfo;
  onClose: () => void;
  onContinue: (step: number, review: Review) => Promise<void>;
  onStop: () => Promise<void>;
}) {
  const title = useId();
  const panel = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, []);

  return (
    <aside
      ref={panel}
      role="dialog"
      aria-labelledby={title}
      tabIndex={-1}
      className="fixed inset-y-0 right-0 z-20 flex w-full max-w-md animate-enter flex-col border-l border-line bg-side shadow-2xl outline-none"
    >
      <header className="flex items-start gap-3 border-b border-line px-5 py-4">
        <div>
          <h2 id={title} className="font-semibold">{name}</h2>
          <p className="text-xs text-dim">
            {name === "Humanizer" ? "Cleans and scores the draft with local scripts" : AGENTS[name].job}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close panel" className="ml-auto rounded-md p-1 text-dim hover:text-ink">
          <X size={18} aria-hidden />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {name === "Humanizer" ? <HumanizerDetails run={run} /> : <AgentDetails key={name} name={name} run={run} info={info} {...actions} />}
      </div>
    </aside>
  );
}
