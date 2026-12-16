"use client";
// Alternative views of the same agent run, modelled on affectUI's Agent Lanes, Agent Graph and
// Agent Crew. They all read the same AgentStat[] so the toggle never changes any data.
import { Loader2 } from "lucide-react";
import { fmtCost, fmtTokens } from "@/lib/format";
import type { AgentStat } from "@/lib/agentStats";
import { agentColor, agentLabel } from "./AgentFlow";

/* ---------------------------- Lanes: who ran when ---------------------------- */

export function LanesView({ stats }: { stats: AgentStat[] }) {
  // Lay delegate calls end to end on one time axis.
  const callEnd = new Map<number, number>();
  stats.forEach((s) => s.spans.forEach((sp) => callEnd.set(sp.call, Math.max(callEnd.get(sp.call) ?? 0, sp.end ?? sp.start + 1))));
  const offset = new Map<number, number>();
  let acc = 0;
  Array.from(callEnd.keys())
    .sort((a, b) => a - b)
    .forEach((c) => {
      offset.set(c, acc);
      acc += (callEnd.get(c) ?? 0) + 0.4;
    });
  const total = Math.max(acc, 1);
  const rows = stats.filter((s) => s.agent !== "lead");

  if (!rows.length) return <Empty text="No specialists were called in this run." />;
  return (
    <div className="px-3.5 py-3">
      <div className="label-mono mb-2 flex justify-between text-muted">
        <span>0s</span>
        <span>{total.toFixed(1)}s</span>
      </div>
      <div className="space-y-2">
        {rows.map((s) => (
          <div key={s.agent} className="flex items-center gap-3">
            <div className="w-24 shrink-0 text-[13px] font-medium" style={{ color: agentColor(s.agent) }}>
              {agentLabel(s.agent)}
            </div>
            <div className="relative h-6 flex-1 overflow-hidden rounded-md bg-surface2/60">
              {s.spans.map((sp, i) => {
                const left = ((offset.get(sp.call) ?? 0) + sp.start) / total;
                const width = Math.max(((sp.end ?? (callEnd.get(sp.call) ?? sp.start + 1)) - sp.start) / total, 0.02);
                return (
                  <div
                    key={i}
                    className={`absolute inset-y-1 rounded-sm ${sp.end === null ? "scan" : ""}`}
                    style={{ left: `${left * 100}%`, width: `${width * 100}%`, background: sp.end === null ? undefined : agentColor(s.agent), opacity: sp.end === null ? 1 : 0.85 }}
                    title={`${agentLabel(s.agent)}: ${sp.start.toFixed(1)}s – ${sp.end?.toFixed(1) ?? "running"}`}
                  />
                );
              })}
            </div>
            <div className="w-28 shrink-0 text-right text-xs text-muted tabular-nums">
              {fmtTokens(s.tokensIn + s.tokensOut)} tok · {fmtCost(s.cost)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------- Graph: who fed whom ------------------------------ */

export function GraphView({ stats, apex, done }: { stats: AgentStat[]; apex: boolean; done: boolean }) {
  const team = stats.filter((s) => s.agent !== "lead");
  if (!team.length) return <Empty text="No specialists were called in this run." />;

  const W = 640;
  const colX = [60, 250, 440, 590];
  const rowH = 54;
  const H = Math.max(team.length * rowH + 30, 150);
  const midY = H / 2;
  const ys = team.map((_, i) => 15 + rowH / 2 + i * rowH + (H - 30 - team.length * rowH) / 2);
  const maxTok = Math.max(...team.map((s) => s.tokensIn + s.tokensOut), 1);
  const leadC = agentColor("lead");
  const node = (x: number, y: number, c: string, label: string, sub: string, running = false) => (
    <g key={label + x + y}>
      <rect x={x - 46} y={y - 20} width={92} height={40} rx={7} fill="var(--surface)" stroke={c} strokeWidth={1.5} />
      {running && <rect x={x - 46} y={y - 20} width={92} height={40} rx={7} fill="none" stroke={c} strokeWidth={3} opacity={0.35}><animate attributeName="opacity" values="0.1;0.5;0.1" dur="1.4s" repeatCount="indefinite" /></rect>}
      <text x={x} y={y - 2} textAnchor="middle" fontSize="12" fontWeight="600" fill={c}>{label}</text>
      <text x={x} y={y + 12} textAnchor="middle" fontSize="10" fill="var(--muted-text)">{sub}</text>
    </g>
  );
  const edge = (x1: number, y1: number, x2: number, y2: number, c: string, w: number, live: boolean) => (
    <path
      key={`${x1}${y1}${x2}${y2}`}
      d={`M ${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`}
      stroke={c}
      strokeWidth={w}
      fill="none"
      opacity={0.75}
      strokeDasharray={live ? "5 4" : undefined}
    >
      {live && <animate attributeName="stroke-dashoffset" values="18;0" dur="0.9s" repeatCount="indefinite" />}
    </path>
  );

  return (
    <div className="overflow-x-auto px-2 py-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="mx-auto w-full min-w-[520px] max-w-[760px]" role="img" aria-label="Agent graph">
        {team.map((s, i) => edge(colX[0] + 46, midY, colX[1] - 46, ys[i], agentColor(s.agent), 1 + (3 * (s.tokensIn + s.tokensOut)) / maxTok, s.running))}
        {team.map((s, i) => edge(colX[1] + 46, ys[i], colX[2] - 46, midY, agentColor(s.agent), 1 + (3 * (s.tokensIn + s.tokensOut)) / maxTok, false))}
        {edge(colX[2] + 46, midY, colX[3] - 40, midY, leadC, 2, !done)}
        {node(colX[0], midY, leadC, "Lead", "orchestrates", !done && !team.some((t) => t.running))}
        {team.map((s, i) => node(colX[1], ys[i], agentColor(s.agent), agentLabel(s.agent), `${fmtTokens(s.tokensIn + s.tokensOut)} tok · ${fmtCost(s.cost)}`, s.running))}
        {node(colX[2], midY, agentColor("apex"), apex ? "APEX" : "Merge", apex ? "synthesises" : "passes through", !done && team.every((t) => !t.running))}
        {node(colX[3], midY, leadC, "Answer", done ? "delivered" : "writing…", !done)}
      </svg>
    </div>
  );
}

/* ---------------------------- Crew: who is who ------------------------------ */

export function CrewView({ stats, model }: { stats: AgentStat[]; model: string }) {
  const maxCost = Math.max(...stats.map((s) => s.cost), 1e-9);
  return (
    <div className="grid gap-2 p-3 sm:grid-cols-2">
      {stats.map((s) => (
        <div key={s.agent} className="rounded-xl border border-line bg-bg/60 p-3">
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-md text-xs font-bold text-bg" style={{ background: agentColor(s.agent) }}>
              {agentLabel(s.agent).charAt(0)}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">{agentLabel(s.agent)}</div>
              <div className="truncate text-[11px] text-muted">{s.role}</div>
            </div>
            {s.running ? <Loader2 size={14} className="animate-spin text-muted" /> : <span className="label-mono text-ok">idle</span>}
          </div>
          <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-surface2">
            <div className="h-full rounded-full" style={{ width: `${Math.max((s.cost / maxCost) * 100, s.cost ? 4 : 0)}%`, background: agentColor(s.agent) }} />
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-muted tabular-nums">
            <span className="font-mono">{model.split("/").pop()}</span>
            <span>
              {fmtTokens(s.tokensIn)}↑ {fmtTokens(s.tokensOut)}↓ · <span className="text-fg">{fmtCost(s.cost)}</span>
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="px-4 py-5 text-sm text-muted">{text}</div>;
}
