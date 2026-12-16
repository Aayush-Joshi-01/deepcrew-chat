"use client";
// How running code looks: an approval card with the exact code (you decide), then a live terminal.
import { Ban, Check, ChevronDown, Play, ShieldAlert, SquareTerminal, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useChat, type ToolBlock } from "@/lib/store";

const KIND: Record<string, string> = { run_python: "Python", run_shell: "Shell", install_packages: "pip install", list_dir: "Read files", read_code: "Read files", search_code: "Read files" };

export function ExecCard({ b }: { b: ToolBlock }) {
  const { respond, streaming } = useChat();
  const [showCode, setShowCode] = useState(false);
  const term = b.term;
  const termRef = useRef<HTMLPreElement>(null);

  const code = String(b.args.code ?? b.args.command ?? (Array.isArray(b.args.packages) ? `pip install ${(b.args.packages as string[]).join(" ")}` : b.hitl?.code ?? b.args.path ?? ""));
  const rid: string | undefined = b.hitl?.request_id;
  const risky: string[] = (b.hitl?.risky ?? []) as string[];
  const waiting = Boolean(rid && b.result === undefined && !b.hitl?.answered && streaming);
  const decision = b.hitl?.answered as string | undefined;
  const result = b.result ?? "";

  const blockedReasons = term?.blocked ?? (result.startsWith("BLOCKED by the safety policy") ? [result.replace(/^BLOCKED by the safety policy[^:]*:\s*Reasons:\s*/, "").split(". Do not try")[0]] : null);
  const declined = decision === "denied" || result.startsWith("The user declined");
  const off = result.startsWith("Code execution is turned off");
  const output = term ? term.text : blockedReasons || declined || off ? "" : result;
  const running = term?.running && b.result === undefined;

  useEffect(() => {
    if (running && termRef.current) termRef.current.scrollTop = termRef.current.scrollHeight;
  }, [term?.text, running]);

  const tone = blockedReasons ? "border-red-400/60" : waiting ? "border-accent/60 bg-accentsoft/30" : "border-line bg-surface/50";
  return (
    <div className={`rise overflow-hidden rounded-xl border ${tone}`}>
      <div className="flex items-center gap-2.5 px-3.5 py-2.5">
        {blockedReasons ? <ShieldAlert size={16} className="text-red-500" /> : <SquareTerminal size={16} className="text-accent" />}
        <span className="text-sm font-medium">{KIND[b.name] ?? b.name}</span>
        {waiting && <span className="label-mono text-accent">needs your approval</span>}
        {running && <span className="label-mono flex items-center gap-1.5 text-accent"><span className="dot h-1.5 w-1.5 rounded-full bg-accent" /> running</span>}
        {term && !term.running && !blockedReasons && (
          <span className={`label-mono ${term.exit === 0 ? "text-ok" : "text-red-500"}`}>
            {term.timedOut ? "timed out" : `exit ${term.exit ?? 0}`}
            {term.ms !== undefined ? ` · ${(term.ms / 1000).toFixed(1)}s` : ""}
          </span>
        )}
        {declined && <span className="label-mono text-muted">you declined</span>}
        {blockedReasons && <span className="label-mono text-red-500">blocked by safety policy</span>}
        {code && !waiting && (
          <button onClick={() => setShowCode(!showCode)} className="ml-auto flex items-center gap-1 text-xs text-muted hover:text-fg">
            code <ChevronDown size={13} className={`transition ${showCode ? "rotate-180" : ""}`} />
          </button>
        )}
      </div>

      {(waiting || showCode) && code && (
        <pre className="max-h-72 overflow-auto border-t border-line bg-codebg px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap">{code}</pre>
      )}

      {blockedReasons && (
        <div className="border-t border-red-400/40 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300">
          <div className="flex items-center gap-1.5 font-medium">
            <Ban size={14} /> This was refused and nothing ran. You were not asked.
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[13px]">
            {blockedReasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      {waiting && (
        <div className="space-y-2.5 border-t border-line p-3.5">
          {risky.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
              <TriangleAlert size={15} className="mt-0.5 shrink-0" />
              <span>Needs a fresh approval every time: {risky.join("; ")}.</span>
            </div>
          )}
          <p className="text-xs text-muted" hidden={b.hitl?.kind === "read"}>
            This runs on your computer in a temporary workspace ({String(b.hitl?.shell ?? "Python")}). {b.hitl?.disk ? `If you approve, it can also read, create and copy files on ${b.hitl.disk} (never overwrite, move or delete them). Check the paths in the code first.` : "It cannot read or change files outside that folder, but check the code first."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => respond(rid!, { action: "approve" }, "approved")} className="flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-sm font-medium text-accentfg">
              <Play size={14} /> {b.hitl?.kind === "read" ? "Allow" : "Run"}
            </button>
            {risky.length === 0 && b.hitl?.kind !== "read" && (
              <button onClick={() => respond(rid!, { action: "approve", remember: true }, "approved")} className="rounded-lg border border-line bg-bg px-3.5 py-1.5 text-sm hover:bg-hover">
                Run and don’t ask again in this chat
              </button>
            )}
            <button onClick={() => respond(rid!, { action: "deny" }, "denied")} className="rounded-lg px-3.5 py-1.5 text-sm text-muted hover:bg-hover hover:text-fg">
              {b.hitl?.kind === "read" ? "Don’t allow" : "Don’t run"}
            </button>
          </div>
        </div>
      )}

      {output && (
        <pre ref={termRef} className="max-h-72 overflow-auto border-t border-line bg-[#0b0d11] px-3.5 py-2.5 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-[#d7dae0]">
          {output.trimEnd() || (running ? "…" : "(no output)")}
        </pre>
      )}
      {!output && running && <div className="border-t border-line bg-[#0b0d11] px-3.5 py-2 font-mono text-[12px] text-[#8a93a5]">starting…</div>}
      {decision === "approved" && b.result === undefined && !term && streaming && (
        <div className="flex items-center gap-1.5 border-t border-line px-3.5 py-2 text-xs text-muted">
          <Check size={13} className="text-ok" /> Approved, starting…
        </div>
      )}
    </div>
  );
}
