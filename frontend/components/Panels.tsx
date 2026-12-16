"use client";
import { BookmarkPlus, Download, Plus, RefreshCw, ScrollText, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type LogEntry } from "@/lib/api";
import { useChat } from "@/lib/store";

function Sheet({ title, icon, onClose, children, actions }: { title: string; icon: React.ReactNode; onClose: () => void; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />
      <aside role="dialog" aria-label={title} className="rise fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-line bg-bg shadow-2xl">
        <header className="flex items-center gap-2 border-b border-line px-4 py-3">
          <span className="text-accent">{icon}</span>
          <h2 className="font-display text-base font-semibold">{title}</h2>
          <div className="flex-1" />
          {actions}
          <button aria-label="Close" onClick={onClose} className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-fg">
            <X size={18} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </aside>
    </>
  );
}

/* --------------------------------- memory --------------------------------- */

export function MemoryPanel() {
  const { memoryOpen, setMemoryOpen, memories, refreshMemories } = useChat();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (memoryOpen) refreshMemories();
  }, [memoryOpen, refreshMemories]);
  if (!memoryOpen) return null;

  const add = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await api.addMemory(text.trim());
      setText("");
      await refreshMemories();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title="Memory" icon={<BookmarkPlus size={18} />} onClose={() => setMemoryOpen(false)}>
      <div className="space-y-4 p-4">
        <p className="text-sm text-muted">
          What the assistant knows about you across chats. These are recalled automatically on every run. Ask it to “remember …”, or add one here.
        </p>
        <div className="flex gap-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            maxLength={500}
            placeholder="e.g. I prefer TypeScript and Tailwind"
            className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-muted"
          />
          <button onClick={add} disabled={!text.trim() || busy} className="flex items-center gap-1 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-accentfg disabled:opacity-40">
            <Plus size={15} /> Add
          </button>
        </div>
        {memories.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line p-6 text-center text-sm text-muted">No memories yet.</div>
        ) : (
          <ul className="space-y-2">
            {memories.map((m) => (
              <li key={m.id} className="group flex items-start gap-3 rounded-lg border border-line bg-surface/60 p-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm break-words">{m.text}</div>
                  <div className="label-mono mt-1 text-muted">
                    {m.source === "user" ? "added by you" : "remembered by the assistant"} · {new Date(m.created * 1000).toLocaleDateString()}
                  </div>
                </div>
                <button
                  aria-label="Forget this"
                  title="Forget"
                  onClick={async () => {
                    await api.deleteMemory(m.id);
                    refreshMemories();
                  }}
                  className="rounded-md p-1.5 text-muted opacity-60 hover:bg-hover hover:text-red-500 group-hover:opacity-100"
                >
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  );
}

/* ---------------------------------- logs ---------------------------------- */

const KIND_TONE: Record<string, string> = {
  error: "text-red-500",
  plan: "text-accent",
  hitl: "text-accent",
  eval: "text-warn",
  loop: "text-warn",
  reliability: "text-warn",
};

export function LogPanel() {
  const { logOpen, setLogOpen, activeId, streaming } = useChat();
  const [scope, setScope] = useState<"chat" | "all">("chat");
  const [rows, setRows] = useState<LogEntry[]>([]);
  const [kind, setKind] = useState<string>("all");
  const [openRow, setOpenRow] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const data = await api.log(scope === "chat" ? activeId : null, 500);
      setRows(data);
    } finally {
      setLoading(false);
    }
  }, [scope, activeId]);

  useEffect(() => {
    if (!logOpen) return;
    load();
    const t = setInterval(load, streaming ? 1500 : 5000);
    return () => clearInterval(t);
  }, [logOpen, load, streaming]);

  const kinds = useMemo(() => ["all", ...Array.from(new Set(rows.map((r) => r.kind)))], [rows]);
  const shown = rows.filter((r) => kind === "all" || r.kind === kind);
  if (!logOpen) return null;

  const exportJson = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(shown, null, 2)], { type: "application/json" }));
    a.download = `activity-log-${scope === "chat" ? (activeId ?? "chat").slice(0, 8) : "all"}.json`;
    a.click();
  };

  return (
    <Sheet
      title="Activity log"
      icon={<ScrollText size={18} />}
      onClose={() => setLogOpen(false)}
      actions={
        <>
          <button aria-label="Refresh" title="Refresh" onClick={load} className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-fg">
            <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
          </button>
          <button aria-label="Export JSON" title="Export as JSON" onClick={exportJson} className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-fg">
            <Download size={16} />
          </button>
        </>
      }
    >
      <div className="sticky top-0 z-10 space-y-2 border-b border-line bg-bg px-4 py-3">
        <div role="tablist" className="flex w-fit rounded-md bg-surface2 p-0.5">
          {(["chat", "all"] as const).map((s) => (
            <button key={s} role="tab" aria-selected={scope === s} disabled={s === "chat" && !activeId} onClick={() => setScope(s)} className={`label-mono rounded px-2.5 py-1 disabled:opacity-40 ${scope === s ? "bg-bg text-fg shadow-sm" : "text-muted"}`}>
              {s === "chat" ? "This chat" : "Everything"}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {kinds.map((k) => (
            <button key={k} onClick={() => setKind(k)} className={`label-mono rounded-md border px-2 py-0.5 ${kind === k ? "border-accent bg-accentsoft text-accent" : "border-line text-muted hover:text-fg"}`}>
              {k}
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted">{loading ? "Loading…" : "Nothing logged yet."}</div>
      ) : (
        <ul className="divide-y divide-line font-mono text-[12px]">
          {[...shown].reverse().map((r) => (
            <li key={r.id}>
              <button onClick={() => setOpenRow(openRow === r.id ? null : r.id)} className="flex w-full items-start gap-2 px-4 py-2 text-left hover:bg-hover/60">
                <span className="mt-0.5 w-[58px] shrink-0 text-muted tabular-nums">{new Date(r.ts * 1000).toLocaleTimeString([], { hour12: false })}</span>
                <span className={`w-[78px] shrink-0 uppercase ${KIND_TONE[r.kind] ?? "text-muted"}`}>{r.kind}</span>
                <span className={`min-w-0 flex-1 break-words ${r.level === "error" ? "text-red-500" : r.level === "warning" ? "text-warn" : ""}`}>{r.message}</span>
              </button>
              {openRow === r.id && Object.keys(r.data).length > 0 && (
                <pre className="mx-4 mb-2 overflow-x-auto rounded-md bg-surface p-2 text-[11px] whitespace-pre-wrap">{JSON.stringify(r.data, null, 2)}</pre>
              )}
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
