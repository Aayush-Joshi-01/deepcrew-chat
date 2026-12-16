"use client";
import { Download, GitCompare, History, X } from "lucide-react";
import { useMemo, useState } from "react";
import { diffLines, foldDiff } from "@/lib/diff";
import { buildReactDoc, effectiveKind, isPreviewable, withStorageShim, type ArtifactKind } from "@/lib/preview";
import { useChat } from "@/lib/store";
import { CopyButton, Markdown } from "./Markdown";
import { MermaidView } from "./MermaidView";
import { FileView } from "./FileView";
import type { FileMeta } from "@/lib/api";

const EXT: Record<ArtifactKind, string> = { file: "bin", html: "html", svg: "svg", markdown: "md", mermaid: "mmd", react: "tsx", nextjs: "tsx", code: "txt", text: "txt" };
const KIND_LABEL: Record<ArtifactKind, string> = { file: "File", html: "HTML", svg: "SVG", markdown: "Markdown", mermaid: "Mermaid", react: "React", nextjs: "Next.js", code: "Code", text: "Text" };

type Tab = "preview" | "source" | "diff";

export function Canvas() {
  const { canvasId } = useChat();
  // Keyed by artifact so tab and comparison state reset when you switch artifacts.
  return canvasId ? <CanvasBody key={canvasId} id={canvasId} /> : null;
}

function CanvasBody({ id }: { id: string }) {
  const { canvasVersion, artifacts, closeCanvas, openArtifact, restoreArtifact, streaming, dark, send, activeId } = useChat();
  const [tab, setTab] = useState<Tab>("preview");
  const [base, setBase] = useState<number | null>(null);

  const versions = artifacts[id] ?? [];
  const latest = versions[versions.length - 1];
  const art = canvasVersion ? versions.find((v) => v.version === canvasVersion) ?? latest : latest;
  const kind = art ? effectiveKind(art.kind, art.language) : "text";
  const previewable = isPreviewable(kind);
  const isFile = kind === "file";
  const show: Tab = isFile ? "preview" : tab === "preview" && !previewable ? "source" : tab === "diff" && versions.length < 2 ? "preview" : tab;
  let fileMeta: FileMeta | null = null;
  if (isFile && art) {
    try {
      fileMeta = JSON.parse(art.content) as FileMeta;
    } catch {
      fileMeta = null;
    }
  }

  const prev = art ? versions.filter((v) => v.version < art.version).at(-1) : undefined;
  const baseArt = (base ? versions.find((v) => v.version === base && art && v.version < art.version) : null) ?? prev;
  const diff = useMemo(() => (art && baseArt && show === "diff" ? diffLines(baseArt.content, art.content) : null), [art, baseArt, show]);
  const doc = useMemo(() => {
    if (!art) return "";
    if (kind === "react" || kind === "nextjs") return buildReactDoc(art.content, dark);
    if (kind === "svg") return `<!doctype html><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:${dark ? "#0b0d11" : "#fff"}">${art.content}</body>`;
    return withStorageShim(art.content);
  }, [art, kind, dark]);

  if (!art) return null;
  const isOld = art.version !== latest.version;

  const download = () => {
    const url = URL.createObjectURL(new Blob([art.content], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${art.id}.${kind === "code" ? art.language || "txt" : EXT[kind]}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabs: { id: Tab; label: string; icon?: React.ReactNode }[] = isFile ? [] : [
    ...(previewable ? [{ id: "preview" as Tab, label: "Preview" }] : []),
    { id: "source", label: "Source" },
    ...(versions.length > 1 ? [{ id: "diff" as Tab, label: "Diff" }] : []),
  ];

  return (
    <aside className="flex h-full w-full min-w-0 flex-col border-l border-line bg-bg md:w-[52%]">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <div className="min-w-0 flex-1 basis-40">
          <div className="truncate text-sm font-medium">{art.title || art.id}</div>
          <div className="label-mono text-muted">
            {KIND_LABEL[kind]}
            {art.language && kind === "code" ? ` · ${art.language}` : ""} · {art.id}
          </div>
        </div>
        {versions.length > 1 && (
          <label className="flex items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-1 text-xs">
            <History size={12} className="text-muted" />
            <select aria-label="Version" className="bg-transparent outline-none" value={art.version} onChange={(e) => openArtifact(id, Number(e.target.value))}>
              {versions.map((v) => (
                <option key={v.version} value={v.version} className="bg-bg">
                  v{v.version}
                  {v.version === latest.version ? " (latest)" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {!isFile && <div role="tablist" className="flex rounded-md bg-surface2 p-0.5">
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={show === t.id} onClick={() => setTab(t.id)} className={`label-mono rounded px-2 py-1 ${show === t.id ? "bg-bg text-fg shadow-sm" : "text-muted hover:text-fg"}`}>
              {t.label}
            </button>
          ))}
        </div>}
        {isOld && (
          <button
            disabled={streaming}
            onClick={() => restoreArtifact(id, art.version)}
            title="Save this version as the newest one (nothing is lost)"
            className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-accentfg disabled:opacity-40"
          >
            Restore v{art.version}
          </button>
        )}
        {!isFile && <CopyButton text={art.content} />}
        {!isFile && <button aria-label="Download" title="Download" onClick={download} className="rounded-full p-1.5 text-muted hover:bg-hover hover:text-fg">
          <Download size={16} />
        </button>}
        <button aria-label="Close" title="Close" onClick={closeCanvas} className="rounded-full p-1.5 text-muted hover:bg-hover hover:text-fg">
          <X size={18} />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-auto">
        {isFile && activeId && fileMeta && <FileView key={`${art.id}-${art.version}`} cid={activeId} id={art.id} version={art.version} meta={fileMeta} />}
        {isFile && !fileMeta && <div className="p-6 text-sm text-muted">This file record is damaged.</div>}
        {show === "preview" && kind === "mermaid" && (
          <MermaidView
            code={art.content}
            dark={dark}
            busy={streaming}
            onFix={(err) => send(`The Mermaid diagram in artifact "${art.id}" has a syntax error. Update that artifact (do not create a new one) so it renders. Error:\n${err}`, [])}
          />
        )}
        {show === "preview" && kind === "markdown" && (
          <div className="p-6">
            <Markdown text={art.content} />
          </div>
        )}
        {show === "preview" && (kind === "html" || kind === "svg" || kind === "react" || kind === "nextjs") && (
          // Model output is untrusted: sandboxed without same-origin so scripts can't reach the app.
          <iframe key={`${art.version}-${dark}`} title={art.title} sandbox="allow-scripts" srcDoc={doc} className="h-full w-full bg-white" />
        )}
        {show === "source" && <pre className="p-5 font-mono text-[13px] leading-relaxed break-words whitespace-pre-wrap">{art.content}</pre>}
        {show === "diff" && baseArt && diff && (
          <div>
            <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-bg px-4 py-2 text-xs">
              <GitCompare size={14} className="text-muted" />
              <span className="text-muted">Comparing</span>
              <select
                aria-label="Compare against"
                value={baseArt.version}
                onChange={(e) => setBase(Number(e.target.value))}
                className="rounded-md border border-line bg-surface px-1.5 py-0.5 outline-none"
              >
                {versions.filter((v) => v.version < art.version).map((v) => (
                  <option key={v.version} value={v.version}>
                    v{v.version}
                  </option>
                ))}
              </select>
              <span className="text-muted">→ v{art.version}</span>
              <span className="ml-auto font-mono tabular-nums">
                <span className="text-ok">+{diff.added}</span> <span className="text-red-500">−{diff.removed}</span>
              </span>
            </div>
            {diff.coarse && <div className="px-4 py-2 text-xs text-warn">Large change: shown as one removed block and one added block.</div>}
            {diff.added === 0 && diff.removed === 0 ? (
              <div className="p-6 text-sm text-muted">These versions are identical.</div>
            ) : (
              <table className="w-full border-collapse font-mono text-[12.5px] leading-[1.55]">
                <tbody>
                  {foldDiff(diff.lines).map((l, i) =>
                    l.type === "fold" ? (
                      <tr key={i} className="bg-surface/60 text-muted">
                        <td colSpan={4} className="px-4 py-0.5 text-center text-[11px]">
                          ⋯ {l.hidden} unchanged line{l.hidden > 1 ? "s" : ""}
                        </td>
                      </tr>
                    ) : (
                      <tr key={i} className={l.type === "add" ? "bg-ok/10" : l.type === "del" ? "bg-red-500/10" : ""}>
                        <td className="w-10 pr-2 text-right text-muted/70 select-none">{l.a ?? ""}</td>
                        <td className="w-10 pr-2 text-right text-muted/70 select-none">{l.b ?? ""}</td>
                        <td className={`w-4 text-center select-none ${l.type === "add" ? "text-ok" : l.type === "del" ? "text-red-500" : "text-muted/40"}`}>{l.type === "add" ? "+" : l.type === "del" ? "−" : ""}</td>
                        <td className="pr-4 break-all whitespace-pre-wrap">{l.text || " "}</td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
