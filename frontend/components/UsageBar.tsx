"use client";
import { ArrowDown, ArrowUp, ChevronUp, Coins, Minimize2 } from "lucide-react";
import { useState } from "react";
import { fmtCost, fmtTokens } from "@/lib/format";
import { useChat } from "@/lib/store";
import { agentColor, agentLabel } from "./agent/AgentFlow";

/** Running tokens, price and context use for the open conversation (all branches, all agents). */
export function UsageBar() {
  const { usage, liveUsage, streaming, models, model, activeId, compactNow, compacting, compactResult, liveContext } = useChat();
  const [open, setOpen] = useState(false);
  if (!activeId) return null;

  const tin = (usage?.input_tokens ?? 0) + liveUsage.input;
  const tout = (usage?.output_tokens ?? 0) + liveUsage.output;
  const cost = (usage?.cost_usd ?? 0) + liveUsage.cost;
  const win = usage?.context.window ?? models.find((m) => m.id === model)?.context_window ?? null;
  // How full the window is = the size of the latest single request, not the sum of every call.
  const used = (streaming && liveContext) || (usage?.context.used ?? 0);
  const pct = win ? Math.min(100, (used / win) * 100) : 0;
  const mi = models.find((m) => m.id === model);

  return (
    <div className="relative mx-auto w-full max-w-3xl px-4 pb-2">
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-4 bottom-full left-4 z-20 mb-1 rounded-xl border border-line bg-bg p-3 text-xs shadow-xl">
            <div className="mb-2 font-medium">Spend by agent</div>
            {usage?.by_agent.length ? (
              <table className="w-full tabular-nums">
                <thead className="text-muted">
                  <tr>
                    <th className="py-1 text-left font-normal">Agent</th>
                    <th className="text-left font-normal">Model</th>
                    <th className="text-right font-normal">In</th>
                    <th className="text-right font-normal">Out</th>
                    <th className="text-right font-normal">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.by_agent.map((r) => (
                    <tr key={`${r.agent}-${r.model}`} className="border-t border-line">
                      <td className="py-1.5">
                        <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: agentColor(r.agent) }} />
                        {agentLabel(r.agent)}
                      </td>
                      <td className="text-muted">{r.model.split("/").pop()}</td>
                      <td className="text-right">{fmtTokens(r.input_tokens)}</td>
                      <td className="text-right">{fmtTokens(r.output_tokens)}</td>
                      <td className="text-right">{fmtCost(r.cost_usd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="text-muted">Nothing spent yet.</div>
            )}
            <div className="mt-2 flex items-center gap-3 border-t border-line pt-2">
              <button
                onClick={compactNow}
                disabled={compacting || streaming}
                title="Summarise older messages to free up context. Nothing is deleted from the chat."
                className="flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1 hover:bg-hover disabled:opacity-40"
              >
                <Minimize2 size={13} /> {compacting ? "Compacting…" : "Compact context"}
              </button>
              <span className="text-muted">
                {compactResult
                  ? compactResult.changed
                    ? `Saved ${fmtTokens(compactResult.tokens_before - compactResult.tokens_after)} tokens (${fmtTokens(compactResult.tokens_before)} → ${fmtTokens(compactResult.tokens_after)}) · ${compactResult.strategies.join(", ") || "summary"}`
                    : "Already compact. Nothing to summarise yet."
                  : usage?.context.budget
                    ? `Auto-compacts past ${fmtTokens(usage.context.budget * 0.75)} tokens`
                    : ""}
              </span>
            </div>
            {mi && (
              <div className="mt-2 border-t border-line pt-2 text-muted">
                {mi.label} list price: ${mi.input_per_m.toFixed(2)} in / ${mi.output_per_m.toFixed(2)} out per 1M tokens. Costs are estimates from the price table.
              </div>
            )}
          </div>
        </>
      )}
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-4 rounded-lg px-2 py-1.5 text-xs whitespace-nowrap text-muted tabular-nums hover:bg-hover"
        aria-label="Token and cost details"
      >
        <span className="flex items-center gap-1.5" title="Context window used by the latest request. The token counts to the right are totals across every model call.">
          <span className="relative h-1.5 w-16 overflow-hidden rounded-full bg-surface2">
            <span className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${Math.max(pct, used ? 2 : 0)}%` }} />
          </span>
          <span className="whitespace-nowrap">
            {pct < 0.1 && used ? "<0.1" : pct.toFixed(1)}%
            <span className="hidden xl:inline"> of {win ? fmtTokens(win) : "?"} context</span>
            <span className="xl:hidden"> ctx</span>
          </span>
        </span>
        <span className="flex items-center gap-2">
          <span className="flex items-center"><ArrowUp size={12} />{fmtTokens(tin)}</span>
          <span className="flex items-center"><ArrowDown size={12} />{fmtTokens(tout)}</span>
          <span className="hidden sm:inline">tokens</span>
        </span>
        <span className="ml-auto flex items-center gap-1.5 font-medium text-fg">
          {streaming && <span className="dot h-1.5 w-1.5 rounded-full bg-accent" />}
          <Coins size={13} className="text-muted" />
          {fmtCost(cost)}
          <ChevronUp size={13} className={`text-muted transition ${open ? "" : "rotate-180"}`} />
        </span>
      </button>
    </div>
  );
}
