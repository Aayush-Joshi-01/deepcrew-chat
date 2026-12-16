"use client";
import {
  Brain, Check, ChevronDown, ChevronLeft, ChevronRight, CircleDashed, FileText, Gauge, Loader2, Pencil,
  RefreshCw, ThumbsDown, ThumbsUp, Wrench, ListChecks, BookmarkPlus, Repeat2, BookOpen, FileDown, GitFork,
} from "lucide-react";
import { Component, useState, type ReactNode } from "react";
import { fmtCost, fmtTokens, normSteps } from "@/lib/format";
import { isDelegate, useChat, type Block, type ToolBlock, type Turn } from "@/lib/store";
import type { Evaluation } from "@/lib/api";
import { AgentFlow } from "./agent/AgentFlow";
import { AnswerSources } from "./agent/AnswerSources";
import { AskCard, PlanProposal } from "./Hitl";
import { ExecCard } from "./Exec";
import { CopyButton, Markdown } from "./Markdown";
import { Mark } from "./Mark";

function Pager({ ids, current, onGo }: { ids: string[]; current: string; onGo: (id: string) => void }) {
  if (ids.length < 2) return null;
  const i = Math.max(0, ids.indexOf(current));
  return (
    <span className="flex items-center text-xs text-muted tabular-nums">
      <button disabled={i === 0} onClick={() => onGo(ids[i - 1])} className="rounded-md p-1 hover:bg-hover disabled:opacity-30" aria-label="Previous version">
        <ChevronLeft size={14} />
      </button>
      {i + 1}/{ids.length}
      <button disabled={i === ids.length - 1} onClick={() => onGo(ids[i + 1])} className="rounded-md p-1 hover:bg-hover disabled:opacity-30" aria-label="Next version">
        <ChevronRight size={14} />
      </button>
    </span>
  );
}

export function PlanCard({ steps }: { steps: { content: string; status: string }[] }) {
  const done = steps.filter((s) => s.status === "completed").length;
  return (
    <div className="rounded-xl border border-line bg-surface/60 p-4">
      <div className="mb-2.5 flex items-center gap-2 text-sm font-medium">
        <ListChecks size={16} className="text-accent" /> Progress
        <span className="text-xs font-normal text-muted tabular-nums">
          {done}/{steps.length} done
        </span>
      </div>
      <ul className="space-y-1.5 text-sm">
        {steps.map((s, i) => (
          <li key={i} className="flex items-start gap-2.5">
            {s.status === "completed" ? (
              <Check size={16} className="mt-0.5 shrink-0 text-ok" />
            ) : s.status === "in_progress" ? (
              <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-accent" />
            ) : (
              <CircleDashed size={16} className="mt-0.5 shrink-0 text-muted" />
            )}
            <span className={s.status === "completed" ? "text-muted line-through" : ""}>{s.content}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ToolCard({ b }: { b: ToolBlock }) {
  const { openArtifact, artifacts } = useChat();
  const [open, setOpen] = useState(false);

  if (b.name === "create_artifact" || b.name === "update_artifact") {
    const id = String(b.args.artifact_id ?? "");
    const v = artifacts[id]?.at(-1);
    const title = b.args.title || v?.title || id;
    const verb = b.name === "create_artifact" ? (v && v.version > 1 ? `New version v${v.version}` : "Created") : "Edited";
    return (
      <button onClick={() => openArtifact(id)} className="flex w-full items-center gap-3 rounded-xl border border-line bg-surface/60 px-4 py-3 text-left hover:border-accent">
        <FileText size={20} className="text-accent" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{String(title)}</div>
          <div className="text-xs text-muted">
            {b.result === undefined ? "Writing…" : `${verb} · ${v?.kind ?? "artifact"} · open in canvas`}
          </div>
        </div>
        {b.result === undefined && <Loader2 size={16} className="animate-spin text-muted" />}
      </button>
    );
  }

  if (b.name === "export_file") {
    const id = /artifact '([^']+)'/.exec(b.result ?? "")?.[1] ?? String(b.args.artifact_id ?? "");
    const v = artifacts[id]?.at(-1);
    const name = String(b.args.path ?? "file").split("/").pop();
    const failed = b.result !== undefined && !b.result.startsWith("Published");
    if (failed)
      return (
        <div className="rounded-lg border border-dashed border-warn/50 px-3 py-2 text-sm text-warn">Couldn&apos;t publish {name}: {b.result}</div>
      );
    return (
      <button disabled={!v} onClick={() => openArtifact(id)} className="flex w-full items-center gap-3 rounded-xl border border-line bg-surface/60 px-4 py-3 text-left hover:border-accent">
        <FileDown size={20} className="text-accent" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{String(b.args.title || v?.title || name)}</div>
          <div className="text-xs text-muted">{b.result === undefined ? "Publishing…" : `${name}${v ? ` · v${v.version}` : ""} · preview and download`}</div>
        </div>
        {b.result === undefined && <Loader2 size={16} className="animate-spin text-muted" />}
      </button>
    );
  }

  if (b.name.startsWith("skill_")) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-dashed border-line px-3 py-2 text-sm text-muted">
        <BookOpen size={15} className="shrink-0 text-accent" />
        <span className="label-mono">Read skill</span>
        <span className="text-fg">{b.name.replace("skill_", "").replace(/_/g, " ")}</span>
      </div>
    );
  }

  if (b.name === "remember") {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-dashed border-line px-3 py-2 text-sm text-muted">
        <BookmarkPlus size={15} className="shrink-0 text-accent" />
        <span className="label-mono">Remembered</span>
        <span className="min-w-0 truncate text-fg">{String(b.args.fact ?? "")}</span>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-line">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3.5 py-2.5 text-sm text-muted">
        <Wrench size={15} />
        <span className="font-mono text-[13px]">{b.name}</span>
        {b.result === undefined ? <Loader2 size={14} className="animate-spin" /> : b.isError ? <span className="text-red-500">failed</span> : <Check size={14} />}
        <ChevronDown size={14} className={`ml-auto transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <pre className="max-h-64 overflow-auto border-t border-line px-3.5 py-2.5 font-mono text-xs whitespace-pre-wrap">
          {JSON.stringify(b.args, null, 2)}
          {b.result !== undefined ? `\n→ ${b.result.slice(0, 4000)}` : ""}
        </pre>
      )}
    </div>
  );
}

function Thinking({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button onClick={() => setOpen(!open)} className="flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <Brain size={15} /> Thinking <ChevronDown size={14} className={open ? "rotate-180" : ""} />
      </button>
      {open && (
        <div className="mt-2 border-l-2 border-line pl-3 text-muted [&_.md]:text-sm">
          <Markdown text={text} />
        </div>
      )}
    </div>
  );
}

/** Keeps one card that fails to render from taking the whole page down. */
class Guard extends Component<{ children: ReactNode; label: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <div className="rounded-lg border border-dashed border-line px-3 py-2 text-xs text-muted">This {this.props.label} couldn&apos;t be displayed.</div>
    ) : (
      this.props.children
    );
  }
}

/** Body of an assistant reply. Delegate calls live in the agent flow, not here. */
/** Tools whose cards are part of the answer; everything else is "execution detail" hidden in Normal mode. */
const ANSWER_TOOLS = new Set(["ask_user", "submit_plan", "update_plan", "create_artifact", "update_artifact", "export_file"]);

const needsYou = (b: ToolBlock) =>
  Boolean(b.hitl && b.result === undefined && !b.hitl.answered) || Boolean(b.term?.blocked) || Boolean(b.result?.startsWith("BLOCKED"));

export function Blocks({ blocks, streaming, quiet }: { blocks: Block[]; streaming?: boolean; quiet?: boolean }) {
  const lastPlan = blocks.map((b) => b.type === "tool" && b.name === "update_plan").lastIndexOf(true);
  return (
    <div className="space-y-4">
      {blocks.map((b, i) => {
        if (quiet && (b.type === "thinking" || (b.type === "tool" && !ANSWER_TOOLS.has(b.name) && !needsYou(b)))) return null;
        if (b.type === "text") return <Markdown key={i} text={b.text} />;
        if (b.type === "thinking") return <Thinking key={i} text={b.text} />;
        if (b.type === "marker")
          return (
            <div key={i} className="label-mono flex items-center gap-2 text-muted">
              <span className="h-px flex-1 bg-line" />
              <Repeat2 size={12} /> {b.text}
              <span className="h-px flex-1 bg-line" />
            </div>
          );
        if (isDelegate(b.name)) return null;
        if (b.name === "run_python" || b.name === "run_shell" || b.name === "install_packages" || b.hitl?.hitl === "exec") return <Guard key={b.id} label="code run"><ExecCard b={b} /></Guard>;
        if (b.name === "ask_user") return <Guard key={b.id} label="question"><AskCard b={b} /></Guard>;
        if (b.name === "submit_plan") {
          // A plan the server turned away for being too thin is not shown to you; the team is expanding it.
          if (b.result?.startsWith("REJECTED"))
            return (
              <div key={b.id} className="label-mono flex items-center gap-2 text-muted">
                <Repeat2 size={12} /> Draft plan was too thin, expanding it…
              </div>
            );
          return <Guard key={b.id} label="plan"><PlanProposal b={b} /></Guard>;
        }
        if (b.name === "update_plan") return i === lastPlan ? <PlanCard key={b.id} steps={normSteps(b.args.steps)} /> : null;
        return <ToolCard key={b.id} b={b} />;
      })}
      {streaming && (
        <div className="flex gap-1 py-1" aria-label="Generating">
          {[0, 1, 2].map((i) => (
            <span key={i} className="dot h-1.5 w-1.5 rounded-full bg-accent" style={{ animationDelay: `${i * 0.2}s` }} />
          ))}
        </div>
      )}
    </div>
  );
}

export function UserBubble({ turn }: { turn: Extract<Turn, { kind: "user" }> }) {
  const { edit, switchBranch, streaming, forkFrom } = useChat();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(turn.text);

  // Automatic follow-ups (refine passes, plan reminders) are shown as a quiet divider, not a chat bubble.
  if (turn.auto) {
    return (
      <div className="label-mono flex items-center gap-2 text-muted" title={turn.text}>
        <span className="h-px flex-1 bg-line" />
        <Repeat2 size={12} /> {turn.text.startsWith("↻ Plan") ? "Plan reminder" : "Auto-refine pass"}
        <span className="h-px flex-1 bg-line" />
      </div>
    );
  }

  return (
    <div className="group flex flex-col items-end gap-1">
      {editing ? (
        <div className="w-full max-w-[85%] rounded-2xl border border-line bg-surface p-3">
          <textarea
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={Math.min(8, draft.split("\n").length + 1)}
            className="w-full resize-none bg-transparent p-2 outline-none"
          />
          <div className="flex justify-end gap-2">
            <button onClick={() => setEditing(false)} className="rounded-lg px-3.5 py-1.5 text-sm hover:bg-hover">
              Cancel
            </button>
            <button
              disabled={!draft.trim()}
              onClick={() => {
                setEditing(false);
                edit(turn.msg.id, draft.trim());
              }}
              className="rounded-lg bg-accent px-3.5 py-1.5 text-sm text-accentfg disabled:opacity-40"
            >
              Save & resend
            </button>
          </div>
        </div>
      ) : (
        <div className="max-w-[85%] rounded-2xl bg-surface px-4 py-2.5 whitespace-pre-wrap">
          {turn.imageUrls.length > 0 ? (
            <div className="mb-2 flex flex-wrap gap-2">
              {turn.imageUrls.map((u, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={i} src={u} alt="attachment" className="max-h-48 max-w-full rounded-lg object-contain" />
              ))}
            </div>
          ) : (
            turn.images > 0 && <div className="mb-1 text-xs text-muted">{turn.images} image{turn.images > 1 ? "s" : ""} attached</div>
          )}
          {turn.text}
        </div>
      )}
      {!editing && !streaming && (
        <div className="flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
          <Pager ids={turn.msg.sibling_ids} current={turn.msg.id} onGo={switchBranch} />
          <button aria-label="Edit" title="Edit" onClick={() => setEditing(true)} className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-fg">
            <Pencil size={14} />
          </button>
          <CopyButton text={turn.text} />
          <button aria-label="Fork chat from here" title="Fork chat from here" onClick={() => forkFrom(turn.msg.id)} className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-fg">
            <GitFork size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

/** Thumbs up/down on a reply; a second press clears it. Kept in this browser only. */
function Feedback({ id }: { id: string }) {
  const key = `fb:${id}`;
  const [v, setV] = useState<string | null>(() => (typeof window === "undefined" ? null : localStorage.getItem(key)));
  const set = (next: "up" | "down") => {
    const val = v === next ? null : next;
    if (val) localStorage.setItem(key, val);
    else localStorage.removeItem(key);
    setV(val);
  };
  return (
    <>
      <button aria-label="Good answer" aria-pressed={v === "up"} title="Good answer" onClick={() => set("up")} className={`rounded-md p-1.5 hover:bg-hover ${v === "up" ? "text-accent" : "text-muted hover:text-fg"}`}>
        <ThumbsUp size={15} />
      </button>
      <button aria-label="Bad answer" aria-pressed={v === "down"} title="Bad answer" onClick={() => set("down")} className={`rounded-md p-1.5 hover:bg-hover ${v === "down" ? "text-red-500" : "text-muted hover:text-fg"}`}>
        <ThumbsDown size={15} />
      </button>
    </>
  );
}

/** The LLM judge's grade for a reply: score against the target, what was wrong, and how to fix it. */
export function EvalBadge({ e }: { e: Evaluation }) {
  const [open, setOpen] = useState(false);
  const tone = e.converged ? "text-ok" : e.score >= e.threshold - 0.15 ? "text-warn" : "text-red-500";
  return (
    <div className="mt-2">
      <button onClick={() => setOpen(!open)} className="label-mono flex items-center gap-1.5 rounded-md border border-line px-2 py-1 hover:bg-hover">
        <Gauge size={12} className={tone} />
        <span className={tone}>eval {e.score.toFixed(2)}</span>
        <span className="text-muted">/ target {e.threshold.toFixed(2)}</span>
        <ChevronDown size={12} className={`text-muted transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="rise mt-2 rounded-lg border border-line bg-surface/60 p-3 text-sm">
          <div className="mb-2 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface2">
              <div className="h-full rounded-full" style={{ width: `${Math.round(e.score * 100)}%`, background: e.converged ? "var(--ok)" : "var(--warn)" }} />
            </div>
            <span className="text-xs text-muted tabular-nums">{e.converged ? "passed" : "below target"}</span>
          </div>
          {e.criteria && Object.keys(e.criteria).length > 0 && (
            <div className="mb-3 grid grid-cols-2 gap-x-4 gap-y-1.5">
              {Object.entries(e.criteria).map(([k, v]) => (
                <div key={k}>
                  <div className="flex justify-between text-[11px] text-muted">
                    <span>{k.replace("_", " ")}</span>
                    <span className="tabular-nums">{v}/10</span>
                  </div>
                  <div className="h-1 overflow-hidden rounded-full bg-surface2">
                    <div className="h-full rounded-full" style={{ width: `${v * 10}%`, background: v >= 8 ? "var(--ok)" : v >= 6 ? "var(--warn)" : "#ef4444" }} />
                  </div>
                </div>
              ))}
            </div>
          )}
          {e.requirements && e.requirements.length > 0 && (
            <ul className="mb-2 space-y-1 text-[13px]">
              {e.requirements.map((r, i) => (
                <li key={i} className="flex gap-2">
                  <span className={r.met ? "text-ok" : "text-red-500"}>{r.met ? "✓" : "✗"}</span>
                  <span>
                    {r.req}
                    <span className="text-muted"> · {r.evidence}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {e.issues.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5 text-muted">
              {e.issues.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          ) : (
            <div className="text-muted">No issues found.</div>
          )}
          {e.suggestion && (
            <div className="mt-2 border-t border-line pt-2">
              <span className="label-mono text-muted">Suggestion </span>
              {e.suggestion}
            </div>
          )}
          <div className="mt-2 text-[11px] text-muted">
            Graded by {e.model.split("/").pop()}
            {e.iteration > 1 ? ` · refine pass ${e.iteration}` : ""}
          </div>
        </div>
      )}
    </div>
  );
}

export function AssistantTurn({ turn, isLast }: { turn: Extract<Turn, { kind: "assistant" }>; isLast: boolean }) {
  const { regenerate, switchBranch, streaming, evals, evaluateMessage, evalRunning, transcript, forkFrom } = useChat();
  const [showWork, setShowWork] = useState(false);
  const quiet = transcript === "normal" && !showWork;
  const steps = turn.blocks.filter((b) => b.type === "tool" && !ANSWER_TOOLS.has(b.name)).length;
  const text = turn.blocks.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n\n");
  const first = turn.msgs[0];
  const lastMsg = turn.msgs[turn.msgs.length - 1];
  const m = turn.meta as Record<string, any>;
  const ev = evals[lastMsg.id];
  const subCost = turn.blocks.reduce(
    (s, b) => (b.type === "tool" ? s + b.progress.filter((p) => p.sub === "usage").reduce((x, p) => x + (Number(p.cost_usd) || 0), 0) : s),
    0,
  );
  const cost = (Number(m.cost_usd) || 0) + subCost;
  return (
    <div className="group flex gap-3.5">
      <div className="mt-1 shrink-0">
        <Mark size={22} animate={false} />
      </div>
      <div className="min-w-0 flex-1">
        {transcript === "normal" && steps > 0 && (
          <button onClick={() => setShowWork(!showWork)} className="mb-3 flex items-center gap-1.5 text-sm text-muted hover:text-fg">
            <Wrench size={14} /> Worked through {steps} step{steps > 1 ? "s" : ""}
            <ChevronDown size={14} className={`transition ${showWork ? "rotate-180" : ""}`} />
          </button>
        )}
        {!quiet && (
          <>
            <div className="mb-3">
              <AgentFlow blocks={turn.blocks} lead={{ input: Number(m.input_tokens) || 0, output: Number(m.output_tokens) || 0, cost: Number(m.cost_usd) || 0 }} />
            </div>
            <AnswerSources blocks={turn.blocks} />
          </>
        )}
        <Blocks blocks={turn.blocks} quiet={quiet} />
        {ev && <EvalBadge e={ev} />}
        {!streaming && (
          <div className="mt-2 flex flex-wrap items-center gap-0.5">
            <Pager ids={first.sibling_ids} current={first.id} onGo={switchBranch} />
            <CopyButton text={text} />
            <Feedback id={lastMsg.id} />
            <button aria-label="Fork chat from here" title="Fork chat from here" onClick={() => forkFrom(lastMsg.id)} className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-fg">
              <GitFork size={15} />
            </button>
            {!ev && text && (
              <button
                aria-label="Evaluate this answer"
                title="Grade this answer with an LLM judge"
                disabled={evalRunning}
                onClick={() => evaluateMessage(lastMsg.id)}
                className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-fg disabled:opacity-40"
              >
                {evalRunning ? <Loader2 size={15} className="animate-spin" /> : <Gauge size={15} />}
              </button>
            )}
            {isLast && (
              <button aria-label="Regenerate" title="Regenerate" onClick={regenerate} className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-fg">
                <RefreshCw size={15} />
              </button>
            )}
            {m.model && (
              <span className="ml-2 text-xs text-muted tabular-nums">
                {String(m.model).split("/").pop()}
                {m.output_tokens ? ` · ${fmtTokens((m.input_tokens ?? 0) + m.output_tokens)} tok` : ""}
                {cost > 0 ? ` · ${fmtCost(cost)}` : ""}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
