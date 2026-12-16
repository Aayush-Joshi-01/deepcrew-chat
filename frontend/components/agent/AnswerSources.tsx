"use client";
// Modelled on affectUI's "AI Answer" source cards: numbered cards for everything an answer was
// built from. Here the sources are the specialists that contributed and the artifacts produced.
import { FileText } from "lucide-react";
import { useState } from "react";
import { agentStats } from "@/lib/agentStats";
import { fmtCost, fmtTokens } from "@/lib/format";
import { useChat, type Block } from "@/lib/store";
import { agentColor, agentLabel } from "./colors";

interface Card {
  key: string;
  title: string;
  sub: string;
  color: string;
  onClick?: () => void;
  icon?: boolean;
}

export function AnswerSources({ blocks, live = false }: { blocks: Block[]; live?: boolean }) {
  const { openArtifact, artifacts } = useChat();
  const [all, setAll] = useState(false);

  const cards: Card[] = [];
  for (const s of agentStats(blocks, { input: 0, output: 0, cost: 0 }, live)) {
    if (s.agent === "lead" || s.spans.length === 0) continue;
    cards.push({
      key: s.agent,
      title: agentLabel(s.agent),
      sub: s.running ? "working…" : `${fmtTokens(s.tokensIn + s.tokensOut)} tok · ${fmtCost(s.cost)}`,
      color: agentColor(s.agent),
    });
  }
  const seen = new Set<string>();
  for (const b of blocks) {
    if (b.type !== "tool" || (b.name !== "create_artifact" && b.name !== "update_artifact")) continue;
    const id = String(b.args.artifact_id ?? "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const v = artifacts[id]?.at(-1);
    cards.push({
      key: `a-${id}`,
      title: String(b.args.title || v?.title || id),
      sub: v ? `${v.kind} · v${v.version}` : "artifact",
      color: "var(--brand)",
      icon: true,
      onClick: () => openArtifact(id),
    });
  }
  if (cards.length === 0) return null;

  const shown = all ? cards : cards.slice(0, 3);
  return (
    <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {shown.map((c, i) => {
        const Tag = c.onClick ? "button" : "div";
        return (
          <Tag
            key={c.key}
            onClick={c.onClick}
            className={`rise min-w-0 rounded-lg border border-line bg-surface/60 p-2.5 text-left ${c.onClick ? "hover:border-accent" : ""}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-xs">
                {c.icon ? <FileText size={13} style={{ color: c.color }} /> : <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: c.color }} />}
                <span className="truncate font-medium">{c.title}</span>
              </span>
              <span className="label-mono text-muted">{i + 1}</span>
            </div>
            <div className="mt-1 truncate text-[11px] text-muted tabular-nums">{c.sub}</div>
          </Tag>
        );
      })}
      {!all && cards.length > 3 && (
        <button onClick={() => setAll(true)} className="rounded-lg border border-dashed border-line p-2.5 text-left text-xs text-muted hover:text-fg">
          +{cards.length - 3} more
        </button>
      )}
    </div>
  );
}
