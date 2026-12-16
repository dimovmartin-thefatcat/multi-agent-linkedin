import { Check, Copy, Download, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, errorText } from "../lib/api";
import { label, words } from "../lib/text";
import type { Result, Workflow } from "../lib/types";
import { ScoreBars, verdictColor } from "./Nodes";

const POST_LIMIT = 3000;

export function ResultDialog({ runId, workflow, result, onClose }: {
  runId: string;
  workflow: Workflow;
  result: Result;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const { text, post, comment, check } = result;
  const noun = workflow === "post" ? "post" : "comment";
  const characters = text.length; // LinkedIn counts an emoji as two, like JavaScript does

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setMessage({ text: `Couldn't copy. Select the ${noun} text and press Ctrl+C.`, bad: true });
    }
  }

  async function save(kind: "md" | "txt") {
    try {
      const { path } = await api.exportRun(runId, kind);
      setMessage({ text: `Saved to ${path}` });
    } catch (e) {
      setMessage({ text: errorText(e), bad: true });
    }
  }

  const list = (post?.hook_options ?? comment?.points_referenced ?? []) as string[];

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
      aria-label={`Finished ${noun}`}
      className="m-auto max-h-[90dvh] w-[min(900px,94vw)] overflow-hidden rounded-2xl border border-line bg-side text-ink"
    >
      <div className="flex max-h-[90dvh] flex-col">
        <header className="flex items-center border-b border-line px-5 py-3.5">
          <h2 className="font-semibold">Your LinkedIn {noun}</h2>
          <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="ml-auto rounded-md p-1 text-dim hover:text-ink">
            <X size={18} aria-hidden />
          </button>
        </header>

        <div className="grid min-h-0 flex-1 gap-6 overflow-y-auto p-5 md:grid-cols-[1fr_260px]">
          <article className="self-start rounded-xl bg-white p-5 text-[15px] leading-relaxed break-words whitespace-pre-wrap text-[#1b1f23]">
            {text}
          </article>
          <div className="space-y-5 text-[13px]">
            <p className="text-dim">
              {words(text)} words, {characters.toLocaleString("en-US")} characters
              {workflow === "post" && (
                <span className={`block ${characters > POST_LIMIT ? "text-bad" : ""}`}>
                  {characters > POST_LIMIT ? "Too long: LinkedIn posts stop at 3,000 characters" : "LinkedIn's post limit is 3,000 characters"}
                </span>
              )}
            </p>
            {check && (
              <section>
                <h3 className="mb-2 text-xs font-semibold text-dim">Human score</h3>
                <p className="mb-2">
                  <span className="text-2xl font-semibold tabular-nums">{check.score}</span>{" "}
                  <span className={verdictColor[check.verdict]}>{label(check.verdict)}</span>
                  {check.rewritten && <span className="block text-xs text-dim">Was {check.score_before_rewrite} before the rewrite</span>}
                </p>
                <ScoreBars check={check} />
              </section>
            )}
            {list.length > 0 && (
              <section>
                <h3 className="mb-2 text-xs font-semibold text-dim">{post ? "Hook options" : "Points referenced"}</h3>
                <ul className="space-y-2 leading-snug">{list.map((item, i) => <li key={i}>{item}</li>)}</ul>
              </section>
            )}
          </div>
        </div>

        <footer className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3.5">
          <button type="button" className="btn btn-primary" onClick={copy}>
            {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {copied ? "Copied" : `Copy ${noun}`}
          </button>
          {workflow === "post" && (
            <button type="button" className="btn" onClick={() => save("txt")}><Download size={14} aria-hidden /> Save as text</button>
          )}
          <button type="button" className="btn" onClick={() => save("md")}><Download size={14} aria-hidden /> Save as Markdown</button>
          <p role="status" className={`w-full text-xs break-all ${message?.bad ? "text-bad" : "text-dim"}`}>
            {message?.text ?? "Paste it into LinkedIn yourself. LinkedIn doesn't allow automated posting from personal accounts."}
          </p>
        </footer>
      </div>
    </dialog>
  );
}
