export type Workflow = "post" | "comment";
export type AgentName = "Researcher" | "Analyst" | "Writer" | "Reader" | "Commenter";
export type Output = Record<string, string | string[]>;
export type RunStatus = "running" | "paused" | "completed" | "failed" | "stopped";

export interface Check {
  score: number;
  verdict: "PASS" | "REVIEW" | "FLAGGED";
  weakest: string;
  checks: { name: string; score: number; detail: string }[];
  flags: { name: string; fix: string }[];
  removed: number;
  rewritten: boolean;
  score_before_rewrite: number | null;
  rewrite_score: number | null;
}

export type Pause = "research" | "all" | "never";

export interface ResearchInputs {
  focus: string;
  avoid: string;
  max_age: string;
  several_sources: boolean;
}

export interface PostInputs extends ResearchInputs {
  topic: string;
  format_type: string;
  my_thoughts: string;
  rewrite: boolean;
}

export interface CommentInputs extends ResearchInputs {
  article_text: string;
  article_url: string;
  stance: string;
  word_count: number;
  my_thoughts: string;
}

export interface Result {
  text: string;
  post?: Output;
  comment?: Output;
  check?: Check;
}

export interface UsageEntry {
  agent: AgentName;
  model: string;
  tokens: { input: number; output: number; cached: number; written: number };
  cost: { input: number; output: number } | null; // USD; null when the model's price isn't known
}

export interface RunSummary {
  id: string;
  workflow: Workflow;
  status: RunStatus;
  created: number;
  inputs: PostInputs | CommentInputs;
  pause: Pause;
  usage: UsageEntry[];
  directions: string[];
}

export interface AgentInfo {
  name: AgentName;
  model: string;
  instructions: string;
  tools: string[];
  output: string[];
}

export interface Config {
  demo: boolean;
  formats: string[];
  stances: string[];
  maxAges: string[];
  minWords: number;
  maxWords: number;
  pricesChecked: string;
  agents: AgentInfo[];
}

interface Base {
  seq: number;
  ts: number;
}
interface StepBase extends Base {
  step: number;
  agent: AgentName;
}

export type RunEvent =
  | (Base & { type: "run_started"; workflow: Workflow; inputs: PostInputs | CommentInputs; pause: Pause; directions: string[] })
  | (Base & { type: "article_fetched"; url: string; ok: boolean; chars: number })
  | (StepBase & { type: "agent_started"; input: string; rewrite: boolean; redo: boolean; reused: boolean })
  | (StepBase & { type: "agent_delta"; text: string })
  | (StepBase & { type: "tool_called"; tool: string; call_id: string; args: { query?: string } })
  | (StepBase & { type: "tool_result"; call_id: string; output: string })
  | (StepBase & {
      type: "agent_completed";
      output: Output;
      duration: number;
      usage: UsageEntry | null; // null when reused from an earlier run
    })
  | (StepBase & { type: "awaiting_review"; output: Output })
  | (StepBase & { type: "review_done"; output: Output; edited: boolean; directions: string })
  | (Base & { type: "humanizer_result"; number: number; check: Check })
  | (Base & { type: "run_completed"; result: Result })
  | (Base & { type: "run_failed"; error: string })
  | (Base & { type: "run_stopped" });
