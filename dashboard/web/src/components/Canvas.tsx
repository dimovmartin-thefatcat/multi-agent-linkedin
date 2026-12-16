import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { isActive, type Packet, type RunState } from "../lib/run";
import type { AgentName, Workflow } from "../lib/types";
import { ActivityLog, AgentCard, HumanizerCard, Hub, PIPELINE, ResultCard, SearchCard } from "./Nodes";

const WIDTH = 1240;
const HEIGHT = 800;
const STACK_BELOW = 900; // narrower than this, cards stack instead of shrinking
const MAX_SCALE = 1.35;

type Box = [x: number, y: number, w: number, h: number];

const FIXED = {
  request: [0, 0, 290, 605],
  log: [0, 625, 290, 175],
  hub: [495, 235, 190, 215],
  search: [800, 0, 440, 180],
  result: [890, 440, 350, 360],
} satisfies Record<string, Box>;

const SLOTS: Record<Workflow, Partial<Record<AgentName, Box>>> = {
  post: {
    Researcher: [465, 0, 250, 165],
    Analyst: [800, 220, 260, 165],
    Writer: [335, 560, 250, 185],
  },
  comment: {
    Researcher: [465, 0, 250, 165],
    Commenter: [800, 220, 260, 165],
    Reader: [465, 560, 250, 185],
  },
};
const HUMANIZER: Box = [615, 560, 245, 195];

// Every path starts at the hub and ends at the node, so packets can travel it either way.
// "rewrite" is the exception: Humanizer to Writer.
const PATHS: Record<Workflow, Record<string, string>> = {
  post: {
    request: "M495 342 H290",
    Researcher: "M590 235 V165",
    Analyst: "M685 302 H800",
    Writer: "M550 450 V493 Q550 505 538 505 H472 Q460 505 460 517 V560",
    Humanizer: "M630 450 V493 Q630 505 642 505 H725 Q737 505 737 517 V560",
    result: "M685 412 H1053 Q1065 412 1065 424 V440",
    rewrite: "M737 755 V768 Q737 780 725 780 H472 Q460 780 460 768 V745",
  },
  comment: {
    request: "M495 342 H290",
    Researcher: "M590 235 V165",
    Commenter: "M685 302 H800",
    Reader: "M590 450 V560",
    result: "M685 412 H1053 Q1065 412 1065 424 V440",
  },
};
const SEARCH_PATH = "M715 82 H800";

function edgeState(id: string, run: RunState): "idle" | "active" | "done" {
  if (id === "request") return run.startedAt ? "done" : "idle";
  if (id === "result") return run.result ? "done" : "idle";
  if (id === "Humanizer") return run.checks.length ? "done" : "idle";
  if (id === "rewrite") {
    const step = run.steps.find((s) => s.rewrite);
    return step ? (step.status === "working" ? "active" : "done") : "idle";
  }
  if (id === "search") {
    const tools = run.steps.findLast((s) => s.agent === "Researcher")?.tools ?? [];
    if (isActive(run) && tools.some((t) => t.output === undefined)) return "active";
    return tools.length ? "done" : "idle";
  }
  const step = run.steps.findLast((s) => s.agent === id);
  return step ? (step.status === "working" ? "active" : "done") : "idle";
}

/** A glowing packet, only mounted when its hand-over is happening now (not when reopening old runs). */
function PacketDot({ packet, path }: { packet: Packet; path: string }) {
  const [delay] = useState(() => packet.start - Date.now());
  if (delay < -1500) return null;
  return (
    <div
      className="packet"
      data-to-hub={packet.toHub}
      style={{ offsetPath: `path("${path}")`, animationDelay: `${delay}ms` }}
      aria-hidden
    />
  );
}

function Place({ box, children }: { box: Box; children: ReactNode }) {
  const [left, top, width, height] = box;
  return (
    <div className="absolute" style={{ left, top, width, height }}>
      {children}
    </div>
  );
}

interface Props {
  workflow: Workflow;
  run: RunState;
  request: ReactNode;
  onAgent: (name: AgentName | "Humanizer") => void;
  onResult: () => void;
  onRedo: () => void;
  onReview: () => void;
}

export function Canvas({ workflow, run, request, onAgent, onResult, onRedo, onReview }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = frame.current!;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const hub = <Hub workflow={workflow} run={run} onReview={onReview} />;
  const agent = (name: AgentName) => (
    <AgentCard name={name} order={PIPELINE[workflow].indexOf(name) + 1} run={run} onOpen={() => onAgent(name)} />
  );
  const humanizer = workflow === "post" && <HumanizerCard run={run} onOpen={() => onAgent("Humanizer")} />;
  const result = <ResultCard workflow={workflow} run={run} onOpen={onResult} onRedo={onRedo} />;

  if (size.width < STACK_BELOW) {
    const link = <div className="mx-auto h-5 w-0.5 bg-cyan/40" aria-hidden />;
    return (
      <div ref={frame} className="dots h-full overflow-y-auto p-4">
        <div className="mx-auto max-w-xl">
          {size.width > 0 && (
            <>
              {request}
              {link}
              <div className="mx-auto w-52">{hub}</div>
              {PIPELINE[workflow].map((name) => (
                <div key={name}>
                  {link}
                  <div className="h-44">{agent(name)}</div>
                  {name === "Researcher" && <div className="mt-2 h-44 pl-8"><SearchCard run={run} /></div>}
                </div>
              ))}
              {humanizer && <>{link}{humanizer}</>}
              {link}
              {result}
              <div className="mt-5 h-64"><ActivityLog run={run} /></div>
            </>
          )}
        </div>
      </div>
    );
  }

  const padding = 24;
  const fitWidth = (size.width - padding * 2) / WIDTH;
  // Fit the height too, but never shrink text below a readable size; scroll instead
  const scale = Math.min(fitWidth, MAX_SCALE, Math.max((size.height - padding * 2) / HEIGHT, 0.85));
  const paths = PATHS[workflow];

  return (
    <div ref={frame} className="dots h-full overflow-y-auto overflow-x-hidden">
      <div
        className="relative mx-auto my-6"
        style={{ width: WIDTH * scale, height: HEIGHT * scale }}
      >
        <div className="absolute top-0 left-0 origin-top-left" style={{ width: WIDTH, height: HEIGHT, transform: `scale(${scale})` }}>
          <svg className="pointer-events-none absolute inset-0 overflow-visible" width={WIDTH} height={HEIGHT} aria-hidden>
            {Object.entries({ ...paths, search: SEARCH_PATH }).map(([id, d]) => (
              <path key={id} className="edge" data-state={edgeState(id, run)} d={d} />
            ))}
            {paths.rewrite && (
              <text x="598" y="797" textAnchor="middle" className={`text-[11px] ${edgeState("rewrite", run) === "idle" ? "fill-dim" : "fill-cyan"}`}>
                Rewrite if the score is low
              </text>
            )}
          </svg>

          {run.packets.map((p) => (
            <PacketDot key={`${run.startedAt}-${p.id}`} packet={p} path={paths[p.edge]} />
          ))}

          <Place box={FIXED.request}>{request}</Place>
          <Place box={FIXED.log}><ActivityLog run={run} /></Place>
          <Place box={FIXED.hub}>{hub}</Place>
          <Place box={FIXED.search}><SearchCard run={run} /></Place>
          {PIPELINE[workflow].map((name) => (
            <Place key={name} box={SLOTS[workflow][name]!}>{agent(name)}</Place>
          ))}
          {humanizer && <Place box={HUMANIZER}>{humanizer}</Place>}
          <Place box={FIXED.result}>{result}</Place>
        </div>
      </div>
    </div>
  );
}
