"use client";
import { Check, Copy } from "lucide-react";
import { isValidElement, memo, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";

function textOf(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return "";
}

export function CopyButton({ text, className = "" }: { text: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      aria-label="Copy"
      title="Copy"
      className={`rounded-full p-1.5 text-muted hover:bg-hover hover:text-fg ${className}`}
      onClick={() => {
        navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check size={16} /> : <Copy size={16} />}
    </button>
  );
}

function Pre({ children }: { children?: ReactNode }) {
  const code = isValidElement(children) ? (children.props as { className?: string }) : null;
  const lang = /language-(\w+)/.exec(code?.className ?? "")?.[1] ?? "code";
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-codebg">
      <div className="flex items-center justify-between bg-surface px-4 py-1.5 text-xs text-muted">
        <span>{lang}</span>
        <CopyButton text={textOf(children)} />
      </div>
      <pre className="!m-0 !rounded-none !border-0 !bg-transparent">{children}</pre>
    </div>
  );
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="md text-[15.5px]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={{
          pre: Pre as never,
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
