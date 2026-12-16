"use client";
// Custom agent-flow view, modelled on affectUI's "Agent Activity Log": the lead agent runs on the
// main lane; each delegate call forks the specialist agents the orchestrator picked onto their own
// lanes and merges them back (via APEX when several ran).
import { Brain, ChevronDown, FileText, ListChecks, Loader2, Wrench, Check, AlertTriangle, GitMerge, Users } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { SubEvent } from "@/lib/api";
import { isDelegate, useChat, type Block, type FlowView, type ToolBlock } from "@/lib/store";
import { fmtCost, fmtTokens, normSteps } from "@/lib/format";
import { agentStats, hasApex } from "@/lib/agentStats";
import { agentColor, agentLabel } from "./colors";
import { CrewView, GraphView, LanesView } from "./FlowViews";

export { agentColor, agentLabel };

const GX = 18; // lane spacing
const ROW = 36;
const HEAD = 26;

interface Row {
  key: string;
  h: number;
  active: number[]; // lanes drawn as full-height lines
  dot?: number;
  fork?: number[];
  merge?: number[];
  header?: string;
  agent?: string;
  action?: ReactNode;
  chip?: { label: string; onClick?: () => void };
  icon?: ReactNode;
  meta?: string;
  status?: "running" | "done" | "failed";
}

interface Built {
  rows: Row[];
  lanes: number;
  agents: string[];
  steps: number;
  subCost: number;
  subTokens: number;
  seconds: number;
  running: boolean;
  laneColor: Record<number, string>;
}

function summarise(progress: SubEvent[], agent: string) {
  const start = progress.find((p) => p.sub === "agent_start" && p.agent === agent);
  const done = progress.find((p) => p.sub === "agent_done" && p.agent === agent);
  const usage = progress.filter((p) => p.sub === "usage" && p.agent === agent);
  const tin = usage.reduce((s, u) => s + (Number(u.input_tokens) || 0), 0);
  const tout = usage.reduce((s, u) => s + (Number(u.output_tokens) || 0), 0);
  const cost = usage.reduce((s, u) => s + (Number(u.cost_usd) || 0), 0);
  const secs = done && start ? done.t - start.t : undefined;
  return { running: !done, tokens: tin + tout, cost, secs };
}

function build(blocks: Block[], openArtifact: (id: string) => void): Built {
  const rows: Row[] = [];
  const agents = new Set<string>(["lead"]);
  const laneColor: Record<number, string> = { 0: "var(--muted-text)" };
  let lanes = 1;
  let group = "";
  let subCost = 0;
  let subTokens = 0;
  let seconds = 0;
  let running = false;

  const lastPlan = blocks.map((b) => b.type === "tool" && b.name === "update_plan").lastIndexOf(true);
  const header = (g: string, active: number[]) => {
    if (g === group) return;
    group = g;
    rows.push({ key: `h-${g}-${rows.length}`, h: HEAD, active, header: g });
  };

  blocks.forEach((b, i) => {
    if (b.type === "text") return;
    if (b.type === "thinking") {
      header("Plan", [0]);
      rows.push({ key: `t${i}`, h: ROW, active: [0], dot: 0, agent: "lead", action: "thought it through", icon: <Brain size={13} />, status: "done", meta: `${b.text.length} chars` });
      return;
    }
    const tb = b as ToolBlock;
    const status: Row["status"] = tb.result === undefined ? "running" : tb.isError ? "failed" : "done";
    if (tb.result === undefined) running = true;

    if (tb.name === "update_plan") {
      if (i !== lastPlan) return;
      const steps = normSteps(tb.args.steps);
      header("Plan", [0]);
      rows.push({
        key: tb.id, h: ROW, active: [0], dot: 0, agent: "lead", action: "planned", icon: <ListChecks size={13} />,
        chip: { label: `${steps.length} steps` }, meta: `${steps.filter((s) => s.status === "completed").length} done`, status,
      });
    } else if (isDelegate(tb.name)) {
      header("Team", [0]);
      const names = Array.from(new Set(tb.progress.filter((p) => p.sub === "agent_start").map((p) => p.agent)));
      const lane = (n: string) => 1 + (names.indexOf(n) % 5);
      const parallel = tb.name === "delegate_parallel";
      const roles = Array.isArray(tb.args.assignments) ? (tb.args.assignments as string[]).map((a) => a.split(":")[0].trim()) : [];
      const task = parallel
        ? `${roles.length || names.length || "several"} specialists in parallel`
        : String(tb.args.task ?? "").replace(/\s+/g, " ");
      const k = Math.max(1, Math.min(5, names.length));
      const sideLanes = Array.from({ length: k }, (_, x) => x + 1);
      lanes = Math.max(lanes, k + 1);
      names.forEach((n) => {
        agents.add(n);
        laneColor[lane(n)] = agentColor(n);
      });
      if (!names.length) laneColor[1] = agentColor("router");

      rows.push({
        key: `${tb.id}-fork`, h: ROW, active: [0], dot: 0, fork: sideLanes, agent: "lead", action: "delegated", icon: <Users size={13} />,
        chip: { label: task.length > 70 ? `${task.slice(0, 70)}…` : task || "a sub-task" }, status: "running" === status && !names.length ? "running" : "done",
      });
      if (!names.length) {
        rows.push({
          key: `${tb.id}-route`, h: ROW, active: [0, 1], dot: 1, agent: "router", action: status === "running" ? "choosing specialists…" : "worked on it",
          status: status === "running" ? "running" : "done",
        });
      }
      names.forEach((n) => {
        const s = summarise(tb.progress, n);
        subCost += s.cost;
        subTokens += s.tokens;
        seconds = Math.max(seconds, s.secs ?? 0);
        rows.push({
          key: `${tb.id}-${n}`, h: ROW, active: [0, ...sideLanes], dot: lane(n), agent: n,
          action: s.running ? "working…" : "finished",
          meta: [s.tokens ? `${fmtTokens(s.tokens)} tok` : "", s.cost ? fmtCost(s.cost) : "", s.secs !== undefined ? `${s.secs.toFixed(1)}s` : ""].filter(Boolean).join(" · "),
          status: s.running ? "running" : "done",
        });
      });
      const apex = tb.progress.some((p) => p.sub === "apex_start");
      if (status !== "running" || apex) {
        const apexDone = tb.progress.some((p) => p.sub === "apex_done");
        agents.add("apex");
        rows.push({
          key: `${tb.id}-merge`, h: ROW, active: [0], dot: 0, merge: sideLanes, agent: apex ? "apex" : "lead",
          action: apex ? (apexDone || status !== "running" ? `merged ${names.length} answers` : `merging ${names.length} answers…`) : "took the specialist's answer",
          icon: <GitMerge size={13} />, status: apex && !apexDone && status === "running" ? "running" : status === "failed" ? "failed" : "done",
        });
      }
    } else if (tb.name === "create_artifact" || tb.name === "update_artifact") {
      header("Build", [0]);
      const id = String(tb.args.artifact_id ?? "");
      rows.push({
        key: tb.id, h: ROW, active: [0], dot: 0, agent: "lead", action: tb.name === "create_artifact" ? "created" : "edited", icon: <FileText size={13} />,
        chip: { label: String(tb.args.title || id || "artifact"), onClick: () => openArtifact(id) }, status,
      });
    } else {
      header("Work", [0]);
      rows.push({ key: tb.id, h: ROW, active: [0], dot: 0, agent: "lead", action: "called", icon: <Wrench size={13} />, chip: { label: tb.name }, status });
    }
  });

  return {
    rows, lanes, agents: Array.from(agents), steps: rows.filter((r) => r.dot !== undefined).length,
    subCost, subTokens, seconds, running, laneColor,
  };
}

function Gutter({ row, lanes, laneColor }: { row: Row; lanes: number; laneColor: Record<number, string> }) {
  const w = lanes * GX;
  const x = (l: number) => l * GX + GX / 2;
  const mid = row.h / 2;
  const col = (l: number) => laneColor[l] ?? "var(--muted-text)";
  return (
    <svg width={w} height={row.h} className="shrink-0" aria-hidden>
      {row.active.map((l) => (
        <line key={l} x1={x(l)} x2={x(l)} y1={0} y2={row.h} stroke={col(l)} strokeWidth={1.5} opacity={l === 0 ? 0.35 : 0.8} />
      ))}
      {row.fork?.map((l) => (
        <path key={`f${l}`} d={`M ${x(0)} ${mid} C ${x(0)} ${row.h - 4}, ${x(l)} ${mid + 4}, ${x(l)} ${row.h}`} stroke={col(l)} strokeWidth={1.5} fill="none" opacity={0.9} />
      ))}
      {row.merge?.map((l) => (
        <path key={`m${l}`} d={`M ${x(l)} 0 C ${x(l)} ${mid - 4}, ${x(0)} ${mid - 8}, ${x(0)} ${mid}`} stroke={col(l)} strokeWidth={1.5} fill="none" opacity={0.9} />
      ))}
      {row.dot !== undefined && (
        <circle cx={x(row.dot)} cy={mid} r={4.5} fill={row.status === "running" ? "var(--bg)" : agentColor(row.agent ?? "lead")} stroke={agentColor(row.agent ?? "lead")} strokeWidth={2}>
          {row.status === "running" && <animate attributeName="r" values="3.5;5.5;3.5" dur="1.3s" repeatCount="indefinite" />}
        </circle>
      )}
    </svg>
  );
}

const VIEWS: { id: FlowView; label: string }[] = [
  { id: "log", label: "Log" },
  { id: "lanes", label: "Lanes" },
  { id: "graph", label: "Graph" },
  { id: "crew", label: "Crew" },
];

export function AgentFlow({
  blocks,
  live = false,
  lead = { input: 0, output: 0, cost: 0 },
}: {
  blocks: Block[];
  live?: boolean;
  lead?: { input: number; output: number; cost: number };
}) {
  const { openArtifact, flowView, setFlowView, model } = useChat();
  const built = build(blocks, openArtifact);
  const hasTeam = blocks.some((b) => b.type === "tool" && isDelegate(b.name));
  const [open, setOpen] = useState<boolean | null>(null);
  const expanded = open ?? (live || hasTeam);
  if (!built.rows.length) return null;
  const total = lead.cost + built.subCost;
  const stats = agentStats(blocks, lead, live);
  const running = built.running || live;
  // With only the lead there is nothing for Lanes, Graph or Crew to show: offer just the log.
  const hasSpecialists = built.agents.some((a) => a !== "lead" && a !== "apex");
  const view = hasSpecialists ? flowView : "log";

  return (
    <div className="rise overflow-hidden rounded-xl border border-line bg-surface/50">
      <div className="flex items-center gap-2 pr-2 pl-3.5">
        <button onClick={() => setOpen(!expanded)} className="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 text-left text-sm hover:text-fg">
          {running ? <Loader2 size={15} className="shrink-0 animate-spin text-accent" /> : <Check size={15} className="shrink-0 text-ok" />}
          <span className="font-medium">Agent flow</span>
          <span className="flex shrink-0 -space-x-1">
            {built.agents.map((a) => (
              <span key={a} title={agentLabel(a)} className="h-4 w-4 rounded-full border-2 border-surface" style={{ background: agentColor(a) }} />
            ))}
          </span>
          <span className="truncate text-xs text-muted">
            {built.steps} steps · {built.agents.length} agent{built.agents.length > 1 ? "s" : ""}
            {total > 0 ? ` · ${fmtCost(total)}` : ""}
          </span>
        </button>
        {expanded && hasSpecialists && (
          <div role="tablist" aria-label="Agent view" className="flex shrink-0 rounded-md bg-surface2 p-0.5">
            {VIEWS.map((v) => (
              <button
                key={v.id}
                role="tab"
                aria-selected={flowView === v.id}
                onClick={() => setFlowView(v.id)}
                className={`label-mono rounded px-2 py-1 ${flowView === v.id ? "bg-bg text-fg shadow-sm" : "text-muted hover:text-fg"}`}
              >
                {v.label}
              </button>
            ))}
          </div>
        )}
        <button onClick={() => setOpen(!expanded)} aria-label={expanded ? "Collapse" : "Expand"} className="rounded p-1.5 text-muted hover:text-fg">
          <ChevronDown size={15} className={`transition ${expanded ? "rotate-180" : ""}`} />
        </button>
      </div>
      {expanded && view === "lanes" && (
        <div className="border-t border-line">
          <LanesView stats={stats} />
        </div>
      )}
      {expanded && view === "graph" && (
        <div className="border-t border-line">
          <GraphView stats={stats} apex={hasApex(blocks)} done={!running} />
        </div>
      )}
      {expanded && view === "crew" && (
        <div className="border-t border-line">
          <CrewView stats={stats} model={model} />
        </div>
      )}
      {expanded && view === "log" && (
        <div className="overflow-x-auto border-t border-line px-3 py-1.5">
          {built.rows.map((r) =>
            r.header ? (
              <div key={r.key} className="flex items-center" style={{ height: r.h }}>
                <Gutter row={r} lanes={built.lanes} laneColor={built.laneColor} />
                <span className="ml-1 text-[11px] font-medium tracking-wide text-muted uppercase">{r.header}</span>
              </div>
            ) : (
              <div key={r.key} className="rise flex items-center" style={{ height: r.h }}>
                <Gutter row={r} lanes={built.lanes} laneColor={built.laneColor} />
                <div className="ml-1 flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
                  <span className="font-semibold" style={{ color: agentColor(r.agent ?? "lead") }}>
                    {agentLabel(r.agent ?? "lead")}
                  </span>
                  <span className="flex items-center gap-1 text-fg/80">
                    {r.icon}
                    {r.action}
                  </span>
                  {r.chip &&
                    (r.chip.onClick ? (
                      <button onClick={r.chip.onClick} className="max-w-[16rem] truncate rounded-md border border-line bg-bg px-1.5 py-0.5 font-mono text-[11.5px] hover:border-accent">
                        {r.chip.label}
                      </button>
                    ) : (
                      <span className="max-w-[16rem] truncate rounded-md border border-line bg-bg px-1.5 py-0.5 font-mono text-[11.5px]">{r.chip.label}</span>
                    ))}
                  {r.status === "running" && <Loader2 size={12} className="animate-spin text-muted" />}
                  {r.status === "failed" && <AlertTriangle size={12} className="text-red-500" />}
                </div>
                {r.meta && <span className="ml-2 shrink-0 text-xs text-muted tabular-nums">{r.meta}</span>}
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}
