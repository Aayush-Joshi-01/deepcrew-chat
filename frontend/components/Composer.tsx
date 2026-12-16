"use client";
import { ArrowUp, Check, ChevronDown, Gauge, ImagePlus, ListChecks, Repeat2, Square, SquareTerminal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useChat } from "@/lib/store";

const MAX_BYTES = 8 * 1024 * 1024;
const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

function ModelPicker() {
  const { models, model, setModel, streaming } = useChat();
  const [open, setOpen] = useState(false);
  const cur = models.find((m) => m.id === model);
  return (
    <div className="relative">
      <button
        type="button"
        disabled={streaming}
        onClick={() => setOpen(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm whitespace-nowrap text-muted hover:bg-hover hover:text-fg disabled:opacity-50"
      >
        {cur ? `${cur.label}` : "Model"}
        {cur && <span className="rounded bg-surface2 px-1.5 py-px text-[10px] font-medium tracking-wide uppercase">{cur.tier}</span>}
        <ChevronDown size={14} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="listbox" className="absolute right-0 bottom-full z-40 mb-2 w-72 rounded-xl border border-line bg-bg p-1.5 shadow-xl">
            {models.length === 0 && <div className="px-3 py-2 text-sm text-muted">Models didn’t load — is the backend running?</div>}
            {models.map((m) => (
              <button
                type="button"
                role="option"
                aria-selected={m.id === model}
                key={m.id}
                onClick={() => {
                  setModel(m.id);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-hover"
              >
                <div className="flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    {m.label}
                    <span className="rounded bg-surface2 px-1.5 py-px text-[10px] font-medium tracking-wide text-muted uppercase">{m.tier}</span>
                  </div>
                  <div className="text-xs text-muted">
                    {m.desc} · ${m.input_per_m.toFixed(2)} / ${m.output_per_m.toFixed(2)} per 1M
                  </div>
                </div>
                {m.id === model && <Check size={16} className="text-accent" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const THINK_COPY: Record<string, string> = {
  low: "Quick and cheap. Answers directly, at most one specialist.",
  medium: "Balanced. Up to 3 specialists working in parallel.",
  high: "Deepest. Up to 5 specialists in parallel, high reasoning effort.",
};

function ThinkingPicker() {
  const { levels, thinking, setThinking, streaming } = useChat();
  const [open, setOpen] = useState(false);
  const cur = levels.find((l) => l.id === thinking);
  const bars = thinking === "low" ? 1 : thinking === "medium" ? 2 : 3;
  return (
    <div className="relative">
      <button
        type="button"
        disabled={streaming}
        onClick={() => setOpen(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Thinking level: how many agents work on your request and how hard they reason"
        className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm whitespace-nowrap text-muted hover:bg-hover hover:text-fg disabled:opacity-50"
      >
        <span className="flex items-end gap-px" aria-hidden>
          {[1, 2, 3].map((i) => (
            <span key={i} className="w-[3px] rounded-sm" style={{ height: 4 + i * 3, background: i <= bars ? "var(--brand)" : "var(--surface-2)" }} />
          ))}
        </span>
        <span className="hidden sm:inline">{cur?.label ?? "Medium"}</span>
        <span className="text-xs tabular-nums">· {cur?.max_parallel ?? 3}</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="listbox" className="absolute bottom-full left-0 z-40 mb-2 w-80 rounded-xl border border-line bg-bg p-1.5 shadow-xl">
            <div className="label-mono px-3 py-1.5 text-muted">Thinking level</div>
            {levels.map((l) => (
              <button
                type="button"
                role="option"
                aria-selected={l.id === thinking}
                key={l.id}
                onClick={() => {
                  setThinking(l.id);
                  setOpen(false);
                }}
                className="flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left hover:bg-hover"
              >
                <div className="flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    {l.label}
                    <span className="rounded bg-surface2 px-1.5 py-px text-[10px] font-medium tracking-wide text-muted uppercase">
                      {l.max_parallel} agent{l.max_parallel > 1 ? "s" : ""} · {l.effort}
                    </span>
                  </div>
                  <div className="text-xs text-muted">{THINK_COPY[l.id]}</div>
                  <div className="mt-1 text-[11px] text-muted/80">{l.roles.join(" · ")}</div>
                </div>
                {l.id === thinking && <Check size={16} className="mt-0.5 text-accent" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const CODE_COPY: Record<string, { label: string; text: string }> = {
  off: { label: "Off", text: "The assistant cannot run any code. It can still write code for you to read." },
  ask: { label: "Ask", text: "Every run is shown to you first. You approve, or decline, each one." },
  auto: { label: "Auto", text: "Every code request runs without asking, including reading and creating files on D:, installs and sending data. Forbidden actions still never run." },
};

function CodePicker() {
  const { execMode, setExecMode, streaming } = useChat();
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        disabled={streaming}
        onClick={() => setOpen(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Code execution: let the assistant run code on your computer in a private temp folder (Word/Excel files, scraping, APIs)"
        className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm whitespace-nowrap disabled:opacity-50 ${execMode === "off" ? "text-muted hover:bg-hover hover:text-fg" : "bg-accentsoft text-accent"}`}
      >
        <SquareTerminal size={16} />
        <span className="hidden sm:inline">Code</span>
        <span className="text-xs">· {CODE_COPY[execMode].label}</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="listbox" className="absolute bottom-full left-0 z-40 mb-2 w-80 rounded-xl border border-line bg-bg p-1.5 shadow-xl">
            <div className="label-mono px-3 py-1.5 text-muted">Run code locally</div>
            {(["off", "ask", "auto"] as const).map((m) => (
              <button
                type="button"
                role="option"
                aria-selected={m === execMode}
                key={m}
                onClick={() => {
                  setExecMode(m);
                  setOpen(false);
                }}
                className="flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left hover:bg-hover"
              >
                <div className="flex-1">
                  <div className="text-sm font-medium">{CODE_COPY[m].label}</div>
                  <div className="text-xs text-muted">{CODE_COPY[m].text}</div>
                </div>
                {m === execMode && <Check size={16} className="mt-0.5 text-accent" />}
              </button>
            ))}
            <div className="mx-1 mt-1 rounded-lg bg-surface p-2.5 text-[11px] leading-relaxed text-muted">
              Code runs in a temporary folder with no API keys. A safety policy refuses anything that touches other folders, starts other programs
              or calls local network addresses. It is not a full sandbox, so only run code you are comfortable with.
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Toggle({ on, onClick, icon, label, title }: { on: boolean; onClick: () => void; icon: React.ReactNode; label: string; title: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm ${on ? "bg-accentsoft text-accent" : "text-muted hover:bg-hover hover:text-fg"}`}
    >
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

export function Composer({ autoFocusKey, hero = false }: { autoFocusKey: string | null; hero?: boolean }) {
  const { send, stop, streaming, planMode, setPlanMode, evalOn, setEvalOn, loopOn, setLoopOn } = useChat();
  const [text, setText] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    ta.current?.focus();
  }, [autoFocusKey]);

  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  async function addFiles(list: FileList | File[] | null) {
    if (!list) return;
    setErr(null);
    const next: string[] = [];
    for (const f of Array.from(list)) {
      if (!TYPES.includes(f.type)) return setErr("Only PNG, JPEG, GIF or WebP images are supported.");
      if (f.size > MAX_BYTES) return setErr("Images must be under 8 MB.");
      next.push(await readDataUrl(f));
    }
    setImages((prev) => {
      if (prev.length + next.length > 6) setErr("You can attach up to 6 images.");
      return [...prev, ...next].slice(0, 6);
    });
  }

  // Pasting a screenshot (or any copied image) attaches it; pasted text still goes into the box.
  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.items)
      .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
      .map((it) => it.getAsFile())
      .filter((f): f is File => f !== null);
    if (files.length === 0) return;
    e.preventDefault();
    addFiles(files);
  }

  function submit() {
    const t = text.trim();
    if ((!t && images.length === 0) || streaming) return;
    send(t || "What do you see in this image?", images);
    setText("");
    setImages([]);
  }

  return (
    <div className={`mx-auto w-full max-w-3xl px-4 ${hero ? "" : "pb-1"}`}>
      <div
        className={`rounded-2xl border bg-surface/70 p-2 shadow-sm transition focus-within:shadow-md ${
          planMode ? "border-accent/60" : "border-line focus-within:border-muted/50"
        }`}
      >
        {planMode && (
          <div className="mx-2 mt-1 mb-1 flex items-center gap-1.5 text-xs font-medium text-accent">
            <ListChecks size={13} /> Plan mode — the team may ask you questions, then proposes a plan and waits for your approval before building anything.
          </div>
        )}
        {images.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pt-2">
            {images.map((src, i) => (
              <div key={i} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt="attachment" className="h-16 w-16 rounded-lg object-cover" />
                <button
                  type="button"
                  aria-label="Remove image"
                  onClick={() => setImages(images.filter((_, j) => j !== i))}
                  className="absolute -top-1.5 -right-1.5 rounded-full bg-fg p-0.5 text-bg"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={ta}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={planMode ? "Describe what you want to build…" : hero ? "How can I help you today?" : "Reply…"}
          className="max-h-[220px] w-full resize-none bg-transparent px-3 py-2.5 text-base outline-none placeholder:text-muted"
        />
        <div className="flex items-center gap-1 px-1">
          <button type="button" aria-label="Attach image" title="Attach image" onClick={() => file.current?.click()} className="rounded-lg p-2 text-muted hover:bg-hover hover:text-fg">
            <ImagePlus size={19} />
          </button>
          <input ref={file} type="file" accept={TYPES.join(",")} multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          <button
            type="button"
            aria-pressed={planMode}
            title="Plan mode: propose a plan first, build after approval"
            onClick={() => setPlanMode(!planMode)}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm ${planMode ? "bg-accentsoft text-accent" : "text-muted hover:bg-hover hover:text-fg"}`}
          >
            <ListChecks size={16} /> <span className="hidden sm:inline">Plan</span>
          </button>
          <ThinkingPicker />
          <Toggle on={evalOn || loopOn} onClick={() => (loopOn ? undefined : setEvalOn(!evalOn))} icon={<Gauge size={16} />} label="Eval" title={loopOn ? "Eval is on because Loop is on" : "Grade each answer with an LLM judge"} />
          <Toggle on={loopOn} onClick={() => setLoopOn(!loopOn)} icon={<Repeat2 size={16} />} label="Loop" title="Keep refining the answer until the judge passes it (up to 2 extra passes)" />
          <CodePicker />
          <div className="flex-1" />
          <ModelPicker />
          {streaming ? (
            <button type="button" aria-label="Stop" onClick={stop} className="rounded-lg bg-accent p-2 text-accentfg">
              <Square size={16} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              aria-label="Send"
              disabled={!text.trim() && images.length === 0}
              onClick={submit}
              className="rounded-lg bg-accent p-2 text-accentfg transition disabled:bg-surface2 disabled:text-muted"
            >
              <ArrowUp size={18} />
            </button>
          )}
        </div>
      </div>
      {err && <div className="mt-2 text-center text-sm text-red-500">{err}</div>}
    </div>
  );
}
