"use client";
import { AlertTriangle, Loader2, Wand2 } from "lucide-react";
import { useEffect, useId, useState } from "react";

/** Models often put double quotes inside a label (A["Click "Go""]), which Mermaid rejects; use single quotes there. */
export function repairMermaid(code: string): string {
  return code
    .split("\n")
    .map((line) =>
      line.replace(/([[({>])([^[\](){}]*?"[^[\](){}]*?)([\])}])/g, (_m, open: string, inner: string, close: string) => {
        // A label fully wrapped in quotes is valid ["text"]; only touch quotes that sit inside the text.
        const wrapped = /^".*"$/.test(inner.trim());
        const body = wrapped ? inner.trim().slice(1, -1).replace(/"/g, "'") : inner.replace(/"/g, "'");
        return open + (wrapped ? `"${body}"` : body) + close;
      }),
    )
    .join("\n");
}

type Result = { svg: string; repaired: boolean; original?: string } | { error: string };

/** Renders Mermaid source as SVG, in the current theme. Mermaid runs with its strict security level. */
export function MermaidView({ code, dark, onFix, busy }: { code: string; dark: boolean; onFix?: (error: string) => void; busy?: boolean }) {
  const id = "mmd" + useId().replace(/:/g, "");
  const [res, setRes] = useState<Result | null>(null);

  useEffect(() => {
    let off = false;
    (async () => {
      const mermaid = (await import("mermaid")).default;
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default", fontFamily: "inherit" });
      const clean = code.replace(/^```(?:mermaid)?\s*\n?|\n?```\s*$/g, "").trim();
      // parse() throws on bad syntax without touching the page; render() on a bad diagram would leave
      // Mermaid's own error graphic stuck in <body>, so only render what already parsed.
      const draw = async (src: string, key: string) => {
        await mermaid.parse(src);
        return (await mermaid.render(key, src)).svg;
      };
      let out: Result;
      try {
        out = { svg: await draw(clean, id), repaired: false };
      } catch (first: any) {
        const fixed = repairMermaid(clean);
        try {
          if (fixed === clean) throw first;
          out = { svg: await draw(fixed, id + "r"), repaired: true, original: String(first?.message ?? first).split("\n").slice(0, 6).join("\n") };
        } catch {
          out = { error: String(first?.message ?? first).split("\n").slice(0, 6).join("\n") };
        }
      }
      if (!off) setRes(out);
    })();
    return () => {
      off = true;
    };
  }, [code, dark, id]);

  if (!res)
    return (
      <div className="grid h-40 place-items-center text-muted">
        <Loader2 className="animate-spin" size={20} />
      </div>
    );
  if ("error" in res)
    return (
      <div className="m-4 rounded-lg border border-red-400/50 bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-300">
        <div className="mb-1 flex items-center gap-1.5 font-medium">
          <AlertTriangle size={15} /> The diagram has a syntax error
        </div>
        <pre className="font-mono text-xs whitespace-pre-wrap">{res.error}</pre>
        {onFix && (
          <button
            disabled={busy}
            onClick={() => onFix(res.error)}
            className="mt-3 flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accentfg disabled:opacity-40"
          >
            <Wand2 size={13} /> Ask the assistant to fix it
          </button>
        )}
      </div>
    );
  return (
    <div>
      {res.repaired && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 text-xs text-warn">
          <span className="min-w-0 flex-1">The saved source has a syntax error. It is shown with its label quotes fixed, but the artifact itself is unchanged.</span>
          {onFix && (
            <button
              disabled={busy}
              onClick={() => onFix(res.original ?? "Syntax error in a label")}
              className="flex shrink-0 items-center gap-1.5 rounded-md bg-accent px-2.5 py-1 font-medium text-accentfg disabled:opacity-40"
            >
              <Wand2 size={12} /> Fix with AI
            </button>
          )}
        </div>
      )}
      <div className="flex min-h-full items-start justify-center overflow-auto p-6 [&_svg]:h-auto [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: res.svg }} />
    </div>
  );
}
