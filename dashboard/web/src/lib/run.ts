import { useEffect, useReducer, useRef, useState } from "react";
import type {
  AgentName, Check, CommentInputs, Output, Pause, PostInputs, Result, RunEvent, RunStatus, UsageEntry, Workflow,
} from "./types";

export interface ToolCall {
  id: string;
  query: string;
  output?: string;
}

export interface Step {
  step: number;
  agent: AgentName;
  rewrite: boolean;
  status: "working" | "review" | "done" | "failed" | "stopped";
  input: string;
  raw: string; // streamed JSON so far
  output?: Output;
  edited?: boolean;
  redo: boolean; // a new version after the previous one was sent back
  reused: boolean; // taken from the run being redone
  sentBack?: string; // the directions it was sent back with
  tools: ToolCall[];
  startedAt: number;
  duration?: number;
  usage?: UsageEntry;
}

export type Tone = "info" | "ok" | "warn" | "bad";
export type NodeId = "request" | "result" | "Humanizer" | AgentName;

/** Work travelling along a connector. `edge` is the node at the far end from the hub, or "rewrite". */
export interface Packet {
  id: number;
  edge: NodeId | "rewrite";
  toHub: boolean;
  start: number;
}

export interface RunState {
  lastSeq: number;
  workflow?: Workflow;
  inputs?: PostInputs | CommentInputs;
  status: RunStatus | "idle";
  pause: Pause;
  steps: Step[];
  checks: Check[];
  article?: { url: string; ok: boolean };
  result?: Result;
  error?: string;
  startedAt?: number;
  endedAt?: number;
  log: { id: number; ts: number; text: string; tone: Tone }[];
  packets: Packet[];
  travelUntil: number;
}

export const IDLE: RunState = {
  lastSeq: 0, status: "idle", pause: "research", steps: [], checks: [], log: [], packets: [], travelUntil: 0,
};

export const PACKET_MS = 700;
export const isActive = (run: RunState) => run.status === "running" || run.status === "paused";

function send(state: RunState, event: RunEvent, edge: Packet["edge"], toHub = false): RunState {
  // Queue packets so a hand-over reads as one journey: agent, hub, next agent
  const start = Math.max(event.ts, state.travelUntil);
  const packet = { id: event.seq, edge, toHub, start };
  return { ...state, packets: [...state.packets.slice(-7), packet], travelUntil: start + PACKET_MS };
}

function note(state: RunState, event: RunEvent, text: string, tone: Tone = "info"): RunState {
  return { ...state, log: [...state.log, { id: event.seq, ts: event.ts, text, tone }] };
}

function patchStep(state: RunState, step: number, patch: (s: Step) => Partial<Step>): RunState {
  return { ...state, steps: state.steps.map((s) => (s.step === step ? { ...s, ...patch(s) } : s)) };
}

function end(state: RunState, event: RunEvent, status: RunStatus): RunState {
  const open = status === "failed" ? "failed" : "stopped";
  return {
    ...state,
    status,
    endedAt: event.ts,
    steps: state.steps.map((s) => (s.status === "working" || s.status === "review" ? { ...s, status: open } : s)),
  };
}

export function reduce(state: RunState, event: RunEvent | "reset"): RunState {
  if (event === "reset") return IDLE;
  if (event.seq <= state.lastSeq) return state; // already applied before a reconnect
  const s = { ...state, lastSeq: event.seq };

  switch (event.type) {
    case "run_started":
      return note(
        send({
          ...s, workflow: event.workflow, inputs: event.inputs, pause: event.pause,
          status: "running", startedAt: event.ts,
        }, event, "request", true),
        event, event.directions.length ? `Redo started: ${event.directions.at(-1)}` : "Run started",
      );
    case "article_fetched":
      return note({ ...s, article: { url: event.url, ok: event.ok } }, event,
        event.ok ? "Article read from the link" : "Link couldn't be read, using pasted text", event.ok ? "ok" : "warn");
    case "agent_started": {
      const next: RunState = {
        ...s,
        steps: [...s.steps, {
          step: event.step, agent: event.agent, rewrite: event.rewrite, redo: event.redo, reused: event.reused, status: "working",
          input: event.input, raw: "", tools: [], startedAt: event.ts,
        }],
      };
      if (event.reused) return note(next, event, `${event.agent} output reused from the earlier run`);
      return note(send(next, event, event.rewrite ? "rewrite" : event.agent), event,
        event.redo ? `${event.agent} is redoing its work` : event.rewrite ? "Writer is revising the draft" : `${event.agent} started`);
    }
    case "agent_delta":
      return patchStep(s, event.step, (x) => ({ raw: x.raw + event.text }));
    case "tool_called":
      return note(
        patchStep(s, event.step, (x) => ({
          tools: [...x.tools, { id: event.call_id, query: event.args.query ?? event.tool }],
        })),
        event, `Searching: ${event.args.query ?? event.tool}`,
      );
    case "tool_result":
      return patchStep(s, event.step, (x) => ({
        tools: x.tools.map((t) => (t.id === event.call_id ? { ...t, output: event.output } : t)),
      }));
    case "agent_completed": {
      const next = patchStep(s, event.step, () => ({
        status: "done", output: event.output, duration: event.duration, usage: event.usage ?? undefined,
      }));
      if (!event.usage) return next; // reused, so nothing to hand over or announce
      return note(send(next, event, event.agent, true), event, `${event.agent} finished in ${event.duration}s`, "ok");
    }
    case "awaiting_review":
      return note(patchStep({ ...s, status: "paused" }, event.step, () => ({ status: "review" })),
        event, `Waiting for your review of ${event.agent}`, "warn");
    case "review_done":
      return note(
        patchStep({ ...s, status: "running" }, event.step, () => ({
          status: "done", output: event.output, edited: event.edited, sentBack: event.directions || undefined,
        })),
        event, event.directions ? `You sent back the ${event.agent} output: ${event.directions}`
          : event.edited ? `You edited the ${event.agent} output` : `You approved the ${event.agent} output`, "ok",
      );
    case "humanizer_result":
      return note(send({ ...s, checks: [...s.checks, event.check] }, event, "Humanizer"), event,
        `Human score ${event.check.score} (${event.check.verdict.toLowerCase()})`,
        event.check.verdict === "PASS" ? "ok" : "warn");
    case "run_completed": {
      const check = event.result.check;
      const kept = check?.rewritten ? ", using the rewrite" : check && check.rewrite_score !== null ? ", keeping the first draft" : "";
      return note(send({ ...end(s, event, "completed"), result: event.result }, event, "result"),
        event, (s.workflow === "comment" ? "Comment ready" : "Post ready") + kept, "ok");
    }
    case "run_failed":
      return note({ ...end(s, event, "failed"), error: event.error }, event, "Run failed", "bad");
    case "run_stopped":
      return note(end(s, event, "stopped"), event, "Run stopped", "warn");
  }
}

/** Follow a run's event stream. Finished runs load straight to their final state. */
export function useRun(id: string | null, onGone: () => void): RunState {
  const [state, dispatch] = useReducer(reduce, IDLE);
  const gone = useRef(onGone);
  gone.current = onGone;

  useEffect(() => {
    dispatch("reset");
    if (!id) return;
    const source = new EventSource(`/api/runs/${id}/events`);
    source.onmessage = (message) => {
      const event = JSON.parse(message.data) as RunEvent;
      dispatch(event);
      if (event.type === "run_completed" || event.type === "run_failed" || event.type === "run_stopped") {
        source.close(); // otherwise the browser reconnects
      }
    };
    source.onerror = () => {
      if (source.readyState === EventSource.CLOSED) gone.current();
    };
    return () => source.close();
  }, [id]);

  return state;
}

export function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}
