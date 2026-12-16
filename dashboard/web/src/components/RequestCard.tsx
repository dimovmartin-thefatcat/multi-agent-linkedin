import { Play, User } from "lucide-react";
import type { ReactNode } from "react";
import { label } from "../lib/text";
import type { CommentInputs, Config, PostInputs, Workflow } from "../lib/types";

export interface Forms {
  post: PostInputs;
  comment: CommentInputs;
  pause: boolean;
}

export const EMPTY_FORMS: Forms = {
  post: { topic: "", format_type: "short_post", my_thoughts: "", rewrite: true },
  comment: { article_text: "", article_url: "", stance: "add_value", word_count: 80, my_thoughts: "" },
  pause: false,
};

const FORMAT_HINT: Record<string, string> = {
  short_post: "150–300 words",
  long_article: "700–1200 words",
  celebration: "100–200 words",
  reaction: "150–250 words",
};

function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-dim">{name}</span>
      {children}
    </label>
  );
}

function Toggle({ name, checked, onChange }: { name: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-[13px]">
      {name}
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-[18px] w-8 cursor-pointer appearance-none rounded-full bg-line transition-colors before:block before:size-3.5 before:translate-x-0.5 before:translate-y-0.5 before:rounded-full before:bg-ink before:transition-transform checked:bg-blue checked:before:translate-x-4"
      />
    </label>
  );
}

interface Props {
  workflow: Workflow;
  config: Config;
  forms: Forms;
  setForms: (update: (forms: Forms) => Forms) => void;
  locked: string | null; // why a run can't start right now
  onRun: () => void;
}

export function RequestCard({ workflow, config, forms, setForms, locked, onRun }: Props) {
  const { post, comment } = forms;
  const setPost = (patch: Partial<PostInputs>) => setForms((f) => ({ ...f, post: { ...f.post, ...patch } }));
  const setComment = (patch: Partial<CommentInputs>) =>
    setForms((f) => ({ ...f, comment: { ...f.comment, ...patch } }));

  return (
    <form
      className="card flex h-full flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        onRun();
      }}
    >
      <h2 className="flex items-center gap-2 rounded-t-xl border-b border-line bg-head px-3.5 py-2.5 text-sm font-semibold">
        <span className="grid size-6 place-items-center rounded-full bg-blue">
          <User size={14} aria-hidden />
        </span>
        {workflow === "post" ? "Your request" : "Article to reply to"}
      </h2>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5">
        {workflow === "post" ? (
          <>
            <Field name="Topic">
              <textarea
                className="field h-24 resize-none"
                required
                value={post.topic}
                onChange={(e) => setPost({ topic: e.target.value })}
                placeholder="What should the post be about?"
              />
            </Field>
            <Field name="Format">
              <select className="field" value={post.format_type} onChange={(e) => setPost({ format_type: e.target.value })}>
                {config.formats.map((f) => (
                  <option key={f} value={f}>
                    {label(f)} ({FORMAT_HINT[f]})
                  </option>
                ))}
              </select>
            </Field>
            <Field name="Your own thoughts (optional)">
              <textarea
                className="field h-20 resize-none"
                value={post.my_thoughts}
                onChange={(e) => setPost({ my_thoughts: e.target.value })}
                placeholder="Bullets or free text. The Writer builds the post around them."
              />
            </Field>
          </>
        ) : (
          <>
            <Field name="Article text">
              <textarea
                className="field h-20 resize-none"
                value={comment.article_text}
                onChange={(e) => setComment({ article_text: e.target.value })}
                placeholder="Paste the post or article"
              />
            </Field>
            <Field name="Link (optional)">
              <input
                className="field"
                type="url"
                value={comment.article_url}
                onChange={(e) => setComment({ article_url: e.target.value })}
                placeholder="LinkedIn pages usually can't be read"
              />
            </Field>
            <div className="grid grid-cols-[1fr_80px] gap-2">
              <Field name="Stance">
                <select className="field" value={comment.stance} onChange={(e) => setComment({ stance: e.target.value })}>
                  {config.stances.map((s) => (
                    <option key={s} value={s}>
                      {label(s)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field name="Words">
                <input
                  className="field"
                  type="number"
                  required
                  min={config.minWords}
                  max={config.maxWords}
                  value={comment.word_count || ""}
                  onChange={(e) => setComment({ word_count: e.target.valueAsNumber || 0 })}
                />
              </Field>
            </div>
            <Field name="Your own thoughts (optional)">
              <textarea
                className="field h-16 resize-none"
                value={comment.my_thoughts}
                onChange={(e) => setComment({ my_thoughts: e.target.value })}
                placeholder="These become the core of the comment."
              />
            </Field>
          </>
        )}
        <Toggle
          name="Pause between agents"
          checked={forms.pause}
          onChange={(pause) => setForms((f) => ({ ...f, pause }))}
        />
        {workflow === "post" && (
          <Toggle name="Rewrite if score is low" checked={post.rewrite} onChange={(rewrite) => setPost({ rewrite })} />
        )}
      </div>

      <div className="border-t border-line p-3">
        <button className="btn btn-primary w-full" disabled={locked !== null}>
          {locked ?? <><Play size={14} aria-hidden /> {workflow === "post" ? "Write post" : "Draft comment"}</>}
        </button>
      </div>
    </form>
  );
}
