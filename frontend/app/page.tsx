"use client";
import { Download, Menu, RotateCw } from "lucide-react";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Canvas } from "@/components/Canvas";
import { Composer } from "@/components/Composer";
import { AssistantTurn, Blocks, UserBubble } from "@/components/Message";
import { Mark } from "@/components/Mark";
import { LogPanel, MemoryPanel } from "@/components/Panels";
import { Sidebar } from "@/components/Sidebar";
import { UsageBar } from "@/components/UsageBar";
import { AgentFlow } from "@/components/agent/AgentFlow";
import { AnswerSources } from "@/components/agent/AnswerSources";
import { Checkpoints } from "@/components/agent/Checkpoints";
import { api } from "@/lib/api";
import { toTurns, useChat, type Block } from "@/lib/store";

const SUGGESTIONS = [
  "Plan and build a landing page for a coffee shop",
  "Have the team compare SQLite and Postgres for a side project",
  "Explain how transformers work, simply",
  "Write a Python script that renames files by date",
];

/** One line saying what is happening, for Normal mode. */
function activity(blocks: Block[]): string {
  const last = [...blocks].reverse().find((b) => b.type === "tool" && b.result === undefined);
  if (!last || last.type !== "tool") return "Working…";
  const n = last.name;
  if (n.startsWith("delegate")) return "Consulting the team…";
  if (n === "run_python" || n === "run_shell" || n === "install_packages") return "Running code…";
  if (n === "read_code" || n === "list_dir" || n === "search_code") return "Reading files…";
  if (n.includes("artifact") || n === "export_file") return "Writing a file…";
  return "Working…";
}

function greetingFor(h: number) {
  return h < 5 ? "Burning the midnight oil" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export default function Home() {
  const s = useChat();
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const turns = useMemo(() => toTurns(s.messages, s.flow), [s.messages, s.flow]);
  const empty = turns.length === 0 && !s.pendingUser && !s.live;

  // Server/prerender gets a neutral word; the client swaps in the time-of-day greeting.
  const hello = useSyncExternalStore(
    () => () => {},
    () => greetingFor(new Date().getHours()),
    () => "Welcome",
  );

  useEffect(() => {
    s.init();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (stick.current) scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [s.messages, s.live, s.pendingUser]);

  const title = s.conversations.find((c) => c.id === s.activeId)?.title;
  const backendDown = s.error?.startsWith("Can't reach the backend");

  const errorBox = s.error && (
    <div role="alert" className="mx-auto flex w-full max-w-3xl items-start gap-3 overflow-hidden rounded-xl border border-red-400/50 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
      <span className="line-clamp-6 min-w-0 flex-1 [overflow-wrap:anywhere]" title={s.error ?? undefined}>{s.error}</span>
      {backendDown && (
        <button onClick={() => s.init()} className="flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 hover:bg-red-500/15">
          <RotateCw size={13} /> Retry
        </button>
      )}
    </div>
  );

  return (
    <div className="flex h-full">
      <Sidebar />
      <main className="flex min-w-0 flex-1">
        <section className={`flex min-w-0 flex-1 flex-col ${s.canvasId ? "hidden md:flex" : ""}`}>
          <header className="flex items-center gap-2 px-3 py-2.5">
            {!s.sidebarOpen && (
              <button aria-label="Open menu" onClick={s.toggleSidebar} className="rounded-lg p-2 text-muted hover:bg-hover hover:text-fg">
                <Menu size={20} />
              </button>
            )}
            <span className="truncate font-display text-base font-semibold">{title || ""}</span>
            <div className="flex-1" />
            {!empty && (
              <div role="tablist" aria-label="Transcript mode" className="flex rounded-md bg-surface2 p-0.5">
                {(["normal", "verbose"] as const).map((t) => (
                  <button
                    key={t}
                    role="tab"
                    aria-selected={s.transcript === t}
                    title={t === "normal" ? "Answers, files and anything that needs you" : "Every step: agents, thinking, tools and code output"}
                    onClick={() => s.setTranscript(t)}
                    className={`label-mono rounded px-2 py-1 ${s.transcript === t ? "bg-bg text-fg shadow-sm" : "text-muted hover:text-fg"}`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
            <Checkpoints />
            {s.activeId && (
              <button
                title="Export as Markdown"
                aria-label="Export"
                onClick={async () => {
                  const md = await api.exportMd(s.activeId!);
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
                  a.download = `${title || "chat"}.md`;
                  a.click();
                }}
                className="rounded-lg p-2 text-muted hover:bg-hover hover:text-fg"
              >
                <Download size={18} />
              </button>
            )}
          </header>

          {empty ? (
            <div className="grid-bg flex min-h-0 flex-1 flex-col justify-center overflow-y-auto pb-16">
              <div className="mx-auto mb-8 w-full max-w-3xl px-4">
                <div className="flex items-center gap-4">
                  <Mark size={60} />
                  <div>
                    <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">Deep Crew AI</h1>
                    <p className="label-mono mt-1.5 text-muted">
                      {hello} · lead + up to {s.levels.find((l) => l.id === s.thinking)?.max_parallel ?? 3} specialists in parallel
                    </p>
                  </div>
                </div>
              </div>
              {errorBox && <div className="mb-4 px-4">{errorBox}</div>}
              <Composer autoFocusKey={s.activeId} hero />
              <div className="mx-auto mt-4 flex max-w-3xl flex-wrap justify-center gap-2 px-4">
                {SUGGESTIONS.map((q) => (
                  <button key={q} onClick={() => s.send(q, [])} className="rounded-full border border-line px-3.5 py-1.5 text-sm text-muted hover:border-muted/60 hover:bg-hover hover:text-fg">
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              <div
                ref={scroller}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
                }}
                className="min-h-0 flex-1 overflow-y-auto"
              >
                <div className="mx-auto max-w-3xl space-y-8 px-4 py-6">
                  {turns.map((t, i) =>
                    t.kind === "user" ? (
                      <UserBubble key={t.msg.id} turn={t} />
                    ) : (
                      <AssistantTurn key={t.msgs[0].id} turn={t} isLast={i === turns.length - 1} />
                    ),
                  )}
                  {s.pendingUser && (
                    <div className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl bg-surface px-4 py-2.5 whitespace-pre-wrap">
                        {s.pendingUser.images.length > 0 && (
                          <div className="mb-2 flex flex-wrap gap-2">
                            {s.pendingUser.images.map((u, i) => (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img key={i} src={u} alt="attachment" className="max-h-48 max-w-full rounded-lg object-contain" />
                            ))}
                          </div>
                        )}
                        {s.pendingUser.text}
                      </div>
                    </div>
                  )}
                  {s.live && (
                    <div className="flex gap-3.5">
                      <div className="mt-1 shrink-0">
                        <Mark size={22} />
                      </div>
                      <div className="min-w-0 flex-1">
                        {s.transcript === "verbose" ? (
                          <>
                            <div className="mb-3">
                              <AgentFlow blocks={s.live} live lead={s.liveLead} />
                            </div>
                            <AnswerSources blocks={s.live} live />
                          </>
                        ) : (
                          <div className="label-mono mb-3 text-muted">{activity(s.live)}</div>
                        )}
                        {s.notices.map((n, i) => (
                          <div key={i} className="mb-2 text-xs text-warn">
                            ⚠ {n}
                          </div>
                        ))}
                        <Blocks blocks={s.live} streaming quiet={s.transcript === "normal"} />
                      </div>
                    </div>
                  )}
                  {errorBox}
                  {!s.streaming && s.followUps.length > 0 && (
                    <div className="flex flex-wrap gap-2 pl-9">
                      {s.followUps.map((q) => (
                        <button key={q} onClick={() => s.send(q, [])} className="rounded-full border border-line px-3.5 py-1.5 text-sm text-muted hover:border-muted/60 hover:bg-hover hover:text-fg">
                          {q}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <Composer autoFocusKey={s.activeId} />
              <UsageBar />
            </>
          )}
        </section>
        <Canvas />
      </main>
      <MemoryPanel />
      <LogPanel />
    </div>
  );
}
