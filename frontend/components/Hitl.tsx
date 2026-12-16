"use client";
// Cards for the two ways a run pauses for you: a clarifying question (ask_user) and a plan to approve
// (submit_plan). While the run is waiting they are interactive; afterwards they show what you decided.
import { Check, CircleHelp, ClipboardCheck, FileText, Hourglass, MessageSquareWarning, Send } from "lucide-react";
import { useState } from "react";
import { useChat, type ToolBlock } from "@/lib/store";
import { Markdown } from "./Markdown";

/* ----------------------------------- question ----------------------------------- */

export function AskCard({ b }: { b: ToolBlock }) {
  const { respond, streaming } = useChat();
  const question = String(b.args.question ?? b.hitl?.question ?? "");
  const options: string[] = (b.hitl?.options ?? b.args.options ?? []) as string[];
  const multiple = Boolean(b.hitl?.multiple ?? b.args.multiple);
  const rid: string | undefined = b.hitl?.request_id;
  const [picked, setPicked] = useState<string[]>([]);
  const [other, setOther] = useState("");

  const waiting = rid && b.result === undefined && !b.hitl?.answered && streaming;
  const answer = b.hitl?.answered ?? (b.result?.startsWith("User answered:") ? b.result.replace(/^User answered:\s*/, "") : null);

  const toggle = (o: string) =>
    setPicked((p) => (multiple ? (p.includes(o) ? p.filter((x) => x !== o) : [...p, o]) : p.includes(o) ? [] : [o]));
  const answers = [...picked, ...(other.trim() ? [other.trim()] : [])];

  return (
    <div className={`rise rounded-xl border p-4 ${waiting ? "border-accent/60 bg-accentsoft/40" : "border-line bg-surface/50"}`}>
      <div className="flex items-start gap-2.5">
        <CircleHelp size={17} className="mt-0.5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <div className="label-mono text-muted">{waiting ? "The team needs your input" : "Question"}</div>
          <div className="mt-0.5 text-[15px] font-medium">{question}</div>

          {waiting ? (
            <>
              <div className="mt-3 flex flex-wrap gap-2">
                {options.map((o) => {
                  const on = picked.includes(o);
                  return (
                    <button
                      key={o}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggle(o)}
                      className={`rounded-lg border px-3 py-1.5 text-left text-sm transition ${on ? "border-accent bg-accent text-accentfg" : "border-line bg-bg hover:border-muted"}`}
                    >
                      {o}
                    </button>
                  );
                })}
              </div>
              <div className="mt-3 flex gap-2">
                <input
                  value={other}
                  onChange={(e) => setOther(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && answers.length && respond(rid!, { action: "answer", answers: picked, note: other.trim() }, answers.join(", "))}
                  placeholder={options.length ? "Or type your own answer…" : "Type your answer…"}
                  className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 py-1.5 text-sm outline-none focus:border-muted"
                />
                <button
                  type="button"
                  disabled={!answers.length}
                  onClick={() => respond(rid!, { action: "answer", answers: picked, note: other.trim() }, answers.join(", "))}
                  className="flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-sm font-medium text-accentfg disabled:opacity-40"
                >
                  <Send size={14} /> Answer
                </button>
              </div>
            </>
          ) : answer ? (
            <div className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-surface2 px-2.5 py-1 text-sm">
              <Check size={14} className="text-ok" /> {answer}
            </div>
          ) : (
            <div className="mt-2 flex items-center gap-1.5 text-sm text-muted">
              <Hourglass size={14} /> No answer was given
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------- plan ------------------------------------- */

interface Step {
  phase: string;
  title: string;
  detail: string;
}

/** "Phase 1 · Discovery: do this" -> {phase, title, detail}; falls back gracefully for other shapes. */
function parseStep(input: unknown): Step {
  // Models sometimes send step objects instead of "Phase · Title: detail" strings; accept both.
  if (input && typeof input === "object") {
    const o = input as Record<string, unknown>;
    return {
      phase: String(o.phase ?? ""),
      title: String(o.title ?? o.step ?? o.name ?? o.content ?? o.text ?? ""),
      detail: String(o.detail ?? o.details ?? o.description ?? ""),
    };
  }
  const raw = String(input ?? "");
  const [head, ...rest] = raw.split("·");
  const hasPhase = rest.length > 0 && head.trim().length < 40;
  const body = hasPhase ? rest.join("·").trim() : raw.trim();
  const i = body.indexOf(":");
  const hasTitle = i > 0 && i < 90;
  return {
    phase: hasPhase ? head.trim() : "",
    title: hasTitle ? body.slice(0, i).trim() : body.slice(0, 80),
    detail: hasTitle ? body.slice(i + 1).trim() : hasPhase ? "" : "",
  };
}

export function PlanProposal({ b }: { b: ToolBlock }) {
  const { respond, streaming, openArtifact } = useChat();
  const src = (b.hitl ?? b.args) as Record<string, any>;
  const title = String(b.args.title ?? src.title ?? "Plan");
  const summary = String(b.args.summary ?? src.summary ?? "");
  const steps: Step[] = ((b.args.steps ?? src.steps ?? []) as unknown[]).map(parseStep);
  const risks: string[] = ((b.args.risks ?? src.risks ?? []) as unknown[]).map((r) => (typeof r === "string" ? r : JSON.stringify(r)));
  const details = String(b.args.details ?? src.details ?? "");
  const rid: string | undefined = b.hitl?.request_id;
  const [asking, setAsking] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [showDetails, setShowDetails] = useState(false);

  const waiting = rid && b.result === undefined && !b.hitl?.answered && streaming;
  const decided = b.hitl?.answered as string | undefined;
  const result = b.result ?? "";
  const approved = decided === "approved" || result.startsWith("PLAN APPROVED");
  const changes = decided?.startsWith("changes") || result.startsWith("CHANGES REQUESTED");
  const timedOut = result.startsWith("NOT APPROVED");

  // Group steps by phase, keeping order.
  const groups: { phase: string; items: Step[] }[] = [];
  for (const s of steps) {
    const g = groups.find((x) => x.phase === s.phase);
    if (g) g.items.push(s);
    else groups.push({ phase: s.phase, items: [s] });
  }
  let n = 0;

  return (
    <div className={`rise overflow-hidden rounded-xl border ${waiting ? "border-accent/60" : "border-line"} bg-surface/50`}>
      <div className="flex items-start gap-2.5 border-b border-line p-4">
        <ClipboardCheck size={18} className="mt-0.5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <div className="label-mono text-muted">{waiting ? "Plan awaiting your approval" : "Proposed plan"}</div>
          <h3 className="font-display text-lg leading-snug font-semibold">{title}</h3>
          {summary && <p className="mt-1 text-sm text-muted">{summary}</p>}
        </div>
        {approved && <span className="label-mono flex items-center gap-1 rounded-md bg-ok/15 px-2 py-1 text-ok"><Check size={12} /> approved</span>}
        {changes && <span className="label-mono flex items-center gap-1 rounded-md bg-warn/15 px-2 py-1 text-warn"><MessageSquareWarning size={12} /> changes requested</span>}
        {timedOut && <span className="label-mono rounded-md bg-surface2 px-2 py-1 text-muted">no decision</span>}
      </div>

      <div className="space-y-4 p-4">
        {groups.map((g, gi) => (
          <div key={gi}>
            {g.phase && <div className="label-mono mb-1.5 text-accent">{g.phase}</div>}
            <ol className="space-y-2">
              {g.items.map((s) => {
                n += 1;
                return (
                  <li key={n} className="flex gap-3">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md bg-surface2 text-[11px] font-semibold tabular-nums">{n}</span>
                    <div className="min-w-0 text-sm">
                      <div className="font-medium">{s.title}</div>
                      {s.detail && <div className="text-muted">{s.detail}</div>}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}

        {risks.length > 0 && (
          <div className="rounded-lg border border-line bg-bg/60 p-3">
            <div className="label-mono mb-1.5 text-warn">Risks and assumptions</div>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              {risks.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>
        )}

        {details.trim() && (
          <div>
            <button onClick={() => setShowDetails(!showDetails)} className="label-mono text-muted hover:text-fg">
              {showDetails ? "Hide" : "Show"} details
            </button>
            {showDetails && (
              <div className="mt-2 rounded-lg border border-line bg-bg/60 p-3">
                <Markdown text={details} />
              </div>
            )}
          </div>
        )}

        <button onClick={() => openArtifact("plan")} className="flex items-center gap-1.5 text-xs text-muted hover:text-fg">
          <FileText size={13} /> Open the plan document (versioned)
        </button>
      </div>

      {waiting && (
        <div className="border-t border-line bg-accentsoft/30 p-4">
          {asking ? (
            <div className="space-y-2.5">
              <textarea
                autoFocus
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                rows={3}
                placeholder="What should change? e.g. “Use plain HTML, add a testing step, drop the backend.”"
                className="w-full resize-none rounded-lg border border-line bg-bg p-2.5 text-sm outline-none focus:border-muted"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!feedback.trim()}
                  onClick={() => respond(rid!, { action: "revise", feedback: feedback.trim() }, `changes: ${feedback.trim()}`)}
                  className="rounded-lg bg-accent px-3.5 py-1.5 text-sm font-medium text-accentfg disabled:opacity-40"
                >
                  Send changes
                </button>
                <button type="button" onClick={() => setAsking(false)} className="rounded-lg px-3.5 py-1.5 text-sm text-muted hover:bg-hover">
                  Back
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => respond(rid!, { action: "approve", feedback: "" }, "approved")}
                className="rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-accentfg"
              >
                Approve & build
              </button>
              <button type="button" onClick={() => setAsking(true)} className="rounded-lg border border-line bg-bg px-4 py-1.5 text-sm hover:bg-hover">
                Request changes
              </button>
              <span className="text-xs text-muted">Nothing is built until you approve.</span>
            </div>
          )}
        </div>
      )}
      {changes && result && (
        <div className="border-t border-line px-4 py-2.5 text-xs text-muted">{result.replace(/^CHANGES REQUESTED by the user:\s*/, "").split("\n")[0]}</div>
      )}
    </div>
  );
}
