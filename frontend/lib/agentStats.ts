import type { SubEvent } from "./api";
import { isDelegate, type Block, type ToolBlock } from "./store";

export interface AgentSpan {
  call: number; // which delegate call (0-based)
  start: number; // seconds from the start of that call
  end: number | null; // null while running
}

export interface AgentStat {
  agent: string;
  role: string;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  spans: AgentSpan[];
  running: boolean;
}

const ROLES: Record<string, string> = {
  lead: "Plans, delegates, writes the answer",
  researcher: "Gathers facts and trade-offs",
  builder: "Drafts code and content",
  reviewer: "Checks for bugs and gaps",
  architect: "Designs the structure and trade-offs",
  critic: "Argues against the approach",
  apex: "Merges the specialists' answers",
};

/** Per-agent numbers for one reply, built from the delegate calls' relayed events. */
export function agentStats(blocks: Block[], lead: { input: number; output: number; cost: number }, leadRunning: boolean): AgentStat[] {
  const by = new Map<string, AgentStat>();
  const get = (a: string): AgentStat => {
    let s = by.get(a);
    if (!s) {
      s = { agent: a, role: ROLES[a] ?? "Specialist", tokensIn: 0, tokensOut: 0, cost: 0, spans: [], running: false };
      by.set(a, s);
    }
    return s;
  };
  const l = get("lead");
  l.tokensIn = lead.input;
  l.tokensOut = lead.output;
  l.cost = lead.cost;
  l.running = leadRunning;

  let call = -1;
  for (const b of blocks) {
    if (b.type !== "tool" || !isDelegate(b.name)) continue;
    call++;
    const tb = b as ToolBlock;
    for (const p of tb.progress as SubEvent[]) {
      if (p.sub === "agent_start") {
        const s = get(p.agent);
        s.spans.push({ call, start: p.t, end: null });
        s.running = true;
      } else if (p.sub === "agent_done") {
        const s = get(p.agent);
        const open = [...s.spans].reverse().find((x) => x.call === call && x.end === null);
        if (open) open.end = p.t;
        s.running = s.spans.some((x) => x.end === null);
      } else if (p.sub === "usage") {
        const s = get(p.agent);
        s.tokensIn += Number(p.input_tokens) || 0;
        s.tokensOut += Number(p.output_tokens) || 0;
        s.cost += Number(p.cost_usd) || 0;
      }
    }
  }
  return Array.from(by.values());
}

export const hasApex = (blocks: Block[]) =>
  blocks.some((b) => b.type === "tool" && isDelegate(b.name) && b.progress.some((p) => p.sub === "apex_start"));
