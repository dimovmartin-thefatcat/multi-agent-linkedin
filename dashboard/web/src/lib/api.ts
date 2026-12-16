import type { CommentInputs, Config, Output, Pause, PostInputs, RunSummary, Workflow } from "./types";

export interface Review {
  output?: Output;
  directions?: string;
}
export type StartAt = "research" | "writing";

async function request<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, body === undefined ? undefined : {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Can't reach the dashboard server. Check that run_dashboard.ps1 is still running.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `The server returned an error (${response.status}).`);
  return data as T;
}

export const api = {
  config: () => request<Config>("/config"),
  runs: () => request<RunSummary[]>("/runs"),
  start: (workflow: Workflow, inputs: PostInputs | CommentInputs, pause: Pause) =>
    request<RunSummary>("/runs", { workflow, inputs, pause }),
  /** Continue a paused run. With directions, the agent redoes its step instead. */
  resume: (id: string, step: number, review: Review) =>
    request<RunSummary>(`/runs/${id}/resume`, { step, output: review.output ?? null, directions: review.directions ?? null }),
  redo: (id: string, startAt: StartAt, directions: string, pause: Pause) =>
    request<RunSummary>(`/runs/${id}/redo`, { start_at: startAt, directions, pause }),
  stop: (id: string) => request<RunSummary>(`/runs/${id}/stop`, {}),
  exportRun: (id: string, kind: "md" | "txt") => request<{ path: string }>(`/runs/${id}/export`, { kind }),
};

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
