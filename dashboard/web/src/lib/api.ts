import type { CommentInputs, Config, Output, PostInputs, RunSummary, Workflow } from "./types";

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
  start: (workflow: Workflow, inputs: PostInputs | CommentInputs, pause: boolean) =>
    request<RunSummary>("/runs", { workflow, inputs, pause }),
  resume: (id: string, step: number, output?: Output) =>
    request<RunSummary>(`/runs/${id}/resume`, { step, output: output ?? null }),
  stop: (id: string) => request<RunSummary>(`/runs/${id}/stop`, {}),
  exportRun: (id: string, kind: "md" | "txt") => request<{ path: string }>(`/runs/${id}/export`, { kind }),
};

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
