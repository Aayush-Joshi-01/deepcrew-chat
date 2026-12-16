"use client";
import { Download, FileSpreadsheet, FileText, Image as ImageIcon, Loader2, Presentation } from "lucide-react";
import { useEffect, useState } from "react";
import { fileApi, type FileMeta, type FilePreview } from "@/lib/api";

function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Preview and download of a file the assistant produced (docx, xlsx, pptx, csv, pdf, images, text). */
export function FileView({ cid, id, version, meta }: { cid: string; id: string; version: number; meta: FileMeta }) {
  const [data, setData] = useState<FilePreview | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sheet, setSheet] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let off = false;
    let url: string | null = null;
    (async () => {
      try {
        const p = await fileApi.preview(cid, id, version);
        if (off) return;
        setData(p);
        setSheet(0);
        if (p.type === "pdf" || p.type === "image") {
          url = URL.createObjectURL(await fileApi.blob(cid, id, version, true));
          if (!off) setBlobUrl(url);
        }
      } catch (e: any) {
        if (!off) setErr(String(e?.message ?? e));
      }
    })();
    return () => {
      off = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [cid, id, version]);

  const Icon = data?.type === "xlsx" || data?.type === "csv" ? FileSpreadsheet : data?.type === "pptx" ? Presentation : data?.type === "image" ? ImageIcon : FileText;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-accentsoft text-accent">
          <Icon size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{meta.filename}</div>
          <div className="label-mono text-muted">
            {kb(meta.size)} · v{version}
          </div>
        </div>
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await fileApi.download(cid, id, version, meta.filename);
            } finally {
              setBusy(false);
            }
          }}
          className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-accentfg disabled:opacity-50"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} Download
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {err && <div className="m-4 rounded-lg border border-red-400/50 bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-300">{err}</div>}
        {!data && !err && (
          <div className="grid h-40 place-items-center text-muted">
            <Loader2 className="animate-spin" size={20} />
          </div>
        )}

        {data?.type === "docx" && (
          <div className="mx-auto my-5 max-w-[680px] rounded-sm bg-white p-10 text-[13.5px] leading-relaxed text-[#1a1a1a] shadow-md" style={{ fontFamily: "Calibri, Carlito, system-ui, sans-serif" }}>
            {data.blocks.map((b, i) => {
              if (b.t === "h") {
                const size = b.level === 0 ? 28 : b.level === 1 ? 20 : 16;
                return (
                  <div key={i} className="mt-4 mb-1.5 font-bold text-[#1f3a5f]" style={{ fontSize: size }}>
                    {b.text}
                  </div>
                );
              }
              if (b.t === "li")
                return (
                  <div key={i} className="ml-5 flex gap-2">
                    <span>{b.ordered ? "–" : "•"}</span>
                    <span>{b.text}</span>
                  </div>
                );
              if (b.t === "table")
                return (
                  <table key={i} className="my-3 w-full border-collapse text-[12.5px]">
                    <tbody>
                      {b.rows.map((r, ri) => (
                        <tr key={ri}>
                          {r.map((c, ci) => (
                            <td key={ci} className={`border border-[#c8c8c8] px-2 py-1 ${ri === 0 ? "bg-[#e8eef7] font-semibold" : ""}`}>
                              {c}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              return (
                <p key={i} className={`my-1.5 ${b.bold ? "font-semibold" : ""}`}>
                  {b.text}
                </p>
              );
            })}
            <div className="mt-6 border-t border-[#ddd] pt-2 text-[11px] text-[#777]">
              {data.stats.paragraphs} paragraphs · {data.stats.tables} tables · {data.stats.images} images
            </div>
          </div>
        )}

        {data?.type === "xlsx" && (
          <div>
            <div className="flex gap-1 border-b border-line bg-surface/60 px-3 pt-2">
              {data.sheets.map((s, i) => (
                <button key={s.name} onClick={() => setSheet(i)} className={`rounded-t-md px-3 py-1.5 text-xs ${i === sheet ? "bg-bg font-medium text-fg" : "text-muted hover:text-fg"}`}>
                  {s.name}
                </button>
              ))}
            </div>
            {data.sheets[sheet] && (
              <div className="overflow-auto">
                <table className="border-collapse font-mono text-[12px]">
                  <thead>
                    <tr>
                      <th className="sticky top-0 w-8 border border-line bg-surface2 px-1" />
                      {Array.from({ length: Math.max(...data.sheets[sheet].rows.map((r) => r.length), 1) }).map((_, c) => (
                        <th key={c} className="sticky top-0 min-w-[84px] border border-line bg-surface2 px-2 py-0.5 text-[11px] font-medium text-muted">
                          {colName(c)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.sheets[sheet].rows.map((r, ri) => (
                      <tr key={ri}>
                        <td className="border border-line bg-surface2 px-1 text-center text-[11px] text-muted">{ri + 1}</td>
                        {r.map((c, ci) => (
                          <td key={ci} className={`max-w-[260px] truncate border border-line px-2 py-0.5 ${ri === 0 ? "bg-surface font-semibold" : ""}`} title={typeof c === "string" ? c : c.f}>
                            {typeof c === "string" ? c : c.v !== "" ? c.v : <span className="text-accent">{c.f}</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="px-4 py-2 text-[11px] text-muted">
                  {data.sheets[sheet].dimensions} · {data.sheets[sheet].formulas} formulas
                  {data.sheets[sheet].formulas > 0 ? " (formulas show as text until the file is opened in Excel, which calculates them)" : ""}
                  {data.sheets[sheet].truncated ? " · preview shows the first rows and columns only" : ""}
                </div>
              </div>
            )}
          </div>
        )}

        {data?.type === "pptx" && (
          <div className="grid gap-3 p-4 sm:grid-cols-2">
            {data.slides.map((s) => (
              <div key={s.n} className="flex aspect-video flex-col rounded-lg border border-line bg-white p-4 text-[#1a1a1a] shadow-sm">
                <div className="mb-1 text-[11px] text-[#888]">Slide {s.n}</div>
                <div className="text-[15px] leading-tight font-bold text-[#1f3a5f]">{s.title || "(untitled)"}</div>
                <ul className="mt-2 space-y-0.5 overflow-hidden text-[11.5px]">
                  {s.lines.slice(0, 6).map((l, i) => (
                    <li key={i} className="truncate">• {l}</li>
                  ))}
                </ul>
                {(s.has_chart || s.has_picture) && <div className="mt-auto text-[10px] text-[#888]">{s.has_chart ? "chart" : ""} {s.has_picture ? "picture" : ""}</div>}
              </div>
            ))}
          </div>
        )}

        {data?.type === "csv" && (
          <div className="overflow-auto">
            <table className="border-collapse font-mono text-[12px]">
              <tbody>
                {data.rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((c, ci) => (
                      <td key={ci} className={`max-w-[260px] truncate border border-line px-2 py-0.5 ${ri === 0 ? "bg-surface font-semibold" : ""}`}>
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-2 text-[11px] text-muted">
              {data.total_rows} rows{data.truncated ? " · preview shows the first 100" : ""}
            </div>
          </div>
        )}

        {data?.type === "pdf" &&
          (blobUrl ? <iframe title={meta.filename} src={blobUrl} className="h-full min-h-[480px] w-full" /> : <div className="p-4 text-sm text-muted">{data.pages} pages</div>)}
        {data?.type === "image" && blobUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={blobUrl} alt={meta.filename} className="mx-auto max-h-full max-w-full p-4" />
        )}
        {data?.type === "text" && <pre className="p-5 font-mono text-[12.5px] whitespace-pre-wrap">{data.text}</pre>}
        {data?.type === "binary" && <div className="p-6 text-sm text-muted">No preview for this file type. Use Download.</div>}
        {data?.type === "error" && <div className="m-4 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm text-warn">{data.message} You can still download it.</div>}
      </div>
    </div>
  );
}
