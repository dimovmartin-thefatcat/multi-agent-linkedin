import type { AgentName, UsageEntry } from "./types";

export interface UsageTotal {
  calls: number;
  input: number;
  cached: number;
  output: number;
  inputCost: number;
  outputCost: number;
  unpriced: string[]; // models without a known price; their cost is missing from the totals
}

export const tokensOf = (u: UsageTotal) => u.input + u.output;
export const costOf = (u: UsageTotal) => u.inputCost + u.outputCost;

export function total(entries: UsageEntry[]): UsageTotal {
  const sum: UsageTotal = { calls: 0, input: 0, cached: 0, output: 0, inputCost: 0, outputCost: 0, unpriced: [] };
  for (const e of entries) {
    sum.calls += 1;
    sum.input += e.tokens.input;
    sum.cached += e.tokens.cached;
    sum.output += e.tokens.output;
    if (e.cost) {
      sum.inputCost += e.cost.input;
      sum.outputCost += e.cost.output;
    } else if (!sum.unpriced.includes(e.model)) sum.unpriced.push(e.model);
  }
  return sum;
}

const ORDER: AgentName[] = ["Reader", "Researcher", "Analyst", "Writer", "Commenter"];

/** One row per agent that used tokens, always in pipeline order. */
export const byAgent = (entries: UsageEntry[]) =>
  ORDER.map((agent) => ({ agent, ...total(entries.filter((e) => e.agent === agent)) })).filter((row) => row.calls > 0);

export const usd = (value: number) => `$${value.toFixed(value >= 1 ? 2 : 4)}`;
export const count = (value: number) => value.toLocaleString("en-US");
/** 12,547 -> "12.5K" */
export const compact = (value: number) =>
  value.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** Cost as text; partly or fully unknown prices are never shown as a plain number. */
export function costText(u: UsageTotal): string {
  if (!u.unpriced.length) return usd(costOf(u));
  return costOf(u) > 0 ? `${usd(costOf(u))}+` : "No price";
}
