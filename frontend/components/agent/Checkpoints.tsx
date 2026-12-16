"use client";
// Local stand-in for affectUI's "Agent Checkpoints" (a Pro item that needs an access key).
// Each user turn is a checkpoint; alternate versions (edits) show as attempts. Rewinding forks a
// new chat from that point, so the current one is never lost.
import { GitBranch, History, X } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/api";
import { fmtCost } from "@/lib/format";
import { toTurns, useChat } from "@/lib/store";

export interface Checkpoint {
  id: string;
  parent?: string;
  title: string;
  attempts: number;
  at: number;
  cost: number;
}

export function Checkpoints() {
  const { messages, activeId, open, refreshList, streaming } = useChat();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const all = toTurns(messages);
  const cps: Checkpoint[] = all
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => t.kind === "user")
    .map(({ t, i }, k, arr) => {
      const next = all[i + 1];
      const user = t as Extract<typeof t, { kind: "user" }>;
      return {
        id: user.msg.id,
        parent: arr[k - 1]?.t && (arr[k - 1].t as typeof user).msg.id,
        title: user.text.slice(0, 80) || "(image)",
        attempts: user.msg.sibling_ids.length,
        at: user.msg.created_at,
        cost: next?.kind === "assistant" ? Number(next.meta.cost_usd) || 0 : 0,
      };
    });
  if (!activeId || cps.length === 0) return null;

  async function rewind(c: Checkpoint) {
    setBusy(c.id);
    try {
      // Fork copies history up to (and including) this message; we branch from the message before it
      // so the new attempt starts at this question.
      const target = c.parent ? messages.find((m) => m.id === c.parent) : undefined;
      const lastOfPrev = target
        ? [...messages].reverse().find((m) => m.created_at < c.at && m.message.role === "assistant")
        : undefined;
      if (lastOfPrev) {
        const f = await api.fork(activeId!, lastOfPrev.id);
        await refreshList();
        await open(f.id);
      } else {
        const f = await api.create();
        await refreshList();
        await open(f.id);
      }
      setShow(false);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="relative">
      <button title="Checkpoints" aria-label="Checkpoints" onClick={() => setShow(!show)} className="rounded-full p-2.5 text-muted hover:bg-hover hover:text-fg">
        <History size={19} />
      </button>
      {show && (
        <div className="absolute right-0 z-20 mt-1 w-80 rounded-2xl border border-line bg-bg p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-medium">Checkpoints</span>
            <button aria-label="Close" onClick={() => setShow(false)} className="rounded-full p-1 text-muted hover:bg-hover">
              <X size={15} />
            </button>
          </div>
          <ol className="relative max-h-80 space-y-1 overflow-y-auto border-l border-line pl-4">
            {cps.map((c, i) => (
              <li key={c.id} className="group relative rounded-xl px-2 py-1.5 hover:bg-hover">
                <span className={`absolute top-3.5 -left-[21px] h-2.5 w-2.5 rounded-full border-2 border-bg ${i === cps.length - 1 ? "bg-accent" : "bg-muted"}`} />
                <div className="truncate text-sm">{c.title}</div>
                <div className="flex items-center gap-2 text-xs text-muted">
                  {c.cost > 0 && <span className="tabular-nums">{fmtCost(c.cost)}</span>}
                  {c.attempts > 1 && (
                    <span className="flex items-center gap-1">
                      <GitBranch size={11} /> {c.attempts} attempts
                    </span>
                  )}
                  <button
                    disabled={streaming || busy !== null}
                    onClick={() => rewind(c)}
                    className="ml-auto hidden rounded-full bg-surface px-2.5 py-0.5 text-fg group-hover:block disabled:opacity-40"
                  >
                    {busy === c.id ? "Branching…" : "Rewind & branch"}
                  </button>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
