// Builds a self-contained HTML document that renders a React or Next.js component artifact inside a
// sandboxed iframe: React + Babel (with TypeScript) + Tailwind from CDNs, and small stand-ins for the
// next/* modules a component is likely to import. The model's code never touches the host app.

export type ArtifactKind = "html" | "svg" | "markdown" | "mermaid" | "react" | "nextjs" | "code" | "text" | "file";

export function effectiveKind(kind: string, language: string): ArtifactKind {
  const k = kind.toLowerCase();
  const l = language.toLowerCase();
  if (k === "mermaid" || l === "mermaid" || l === "mmd") return "mermaid";
  if (k === "nextjs" || k === "next" || l === "nextjs") return "nextjs";
  if (k === "react" || k === "jsx" || k === "tsx" || l === "jsx" || l === "tsx" || l === "react") return "react";
  if (k === "file") return "file";
  if (k === "html" || k === "svg" || k === "markdown" || k === "code" || k === "text") return k;
  return "text";
}


/** Sandboxed iframes may not touch localStorage. Apps that use it get an in-memory stand-in (kept while the preview is open). */
export const STORAGE_SHIM = `<script>(function(){function mk(){var m=new Map();return{getItem:function(k){return m.has(k)?m.get(k):null},setItem:function(k,v){m.set(String(k),String(v))},removeItem:function(k){m.delete(k)},clear:function(){m.clear()},key:function(i){return Array.from(m.keys())[i]||null},get length(){return m.size}}}try{void window.localStorage}catch(e){try{Object.defineProperty(window,"localStorage",{value:mk(),configurable:true});Object.defineProperty(window,"sessionStorage",{value:mk(),configurable:true})}catch(_){}}})();</script>`;

/** Adds the storage stand-in near the top of an HTML document without disturbing its doctype. */
export function withStorageShim(html: string): string {
  const head = /<head[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + STORAGE_SHIM + html.slice(head.index + head[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) return html.slice(0, doctype[0].length) + STORAGE_SHIM + html.slice(doctype[0].length);
  return STORAGE_SHIM + html;
}

export const isPreviewable = (k: ArtifactKind) => k !== "code" && k !== "text";

const NEXT_PROVIDED = new Set(["next/link", "next/image", "next/navigation", "next/router", "next/head", "next/script", "next/dynamic"]);

/** Rewrites imports/exports into plain scripts the in-iframe runtime can run. Throws a readable error for unsupported imports. */
export function prepareComponent(src: string): { code: string; tail?: string; error?: string } {
  const lines: string[] = [];
  let defaultName = "";
  const importRe = /^\s*import\s+(?:type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["'];?\s*$|^\s*import\s+["']([^"']+)["'];?\s*$/;

  // Join multi-line imports onto one line first.
  const joined = src.replace(/import\s+(?:type\s+)?[\s\S]*?\sfrom\s+["'][^"']+["'];?/g, (m) => m.replace(/\s*\n\s*/g, " "));
  for (const raw of joined.split("\n")) {
    const m = importRe.exec(raw);
    if (!m) {
      lines.push(raw);
      continue;
    }
    if (raw.trimStart().startsWith("import type")) continue;
    if (m[3]) continue; // side-effect import such as a CSS file
    const clause = m[1].trim();
    const mod = m[2];
    const names = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean).map((x) => x.replace(/\s+as\s+/, ": "));
    const named = /\{([\s\S]*)\}/.exec(clause);
    const def = clause.replace(/\{[\s\S]*\}/, "").replace(/,\s*$/, "").trim();
    const star = /^\*\s+as\s+(\w+)$/.exec(def);

    if (mod === "react" || mod === "react-dom") {
      if (named) lines.push(`const { ${names(named[1]).join(", ")} } = React;`);
      // `React` itself is already in scope (it is a parameter of the wrapper function).
      if (star && star[1] !== "React") lines.push(`const ${star[1]} = React;`);
      if (def && !star && def !== "React") lines.push(`const ${def} = React;`);
    } else if (mod === "lucide-react") {
      // Icons render as simple placeholder glyphs; the layout stays intact.
      if (named) lines.push(`const { ${names(named[1]).join(", ")} } = __Icons;`);
    } else if (mod === "framer-motion" || mod === "motion/react") {
      if (named) lines.push(`const { ${names(named[1]).join(", ")} } = __FM;`);
    } else if (mod === "clsx" || mod === "classnames") {
      if (def) lines.push(`const ${def} = __clsx;`);
      if (named) lines.push(`const { ${names(named[1]).join(", ")} } = { clsx: __clsx };`);
    } else if (mod === "next/link") {
      if (def) lines.push(`const ${def} = __Next.Link;`);
    } else if (mod === "next/image") {
      if (def) lines.push(`const ${def} = __Next.Image;`);
    } else if (mod === "next/navigation" || mod === "next/router") {
      if (named) lines.push(`const { ${names(named[1]).join(", ")} } = __Next.nav;`);
    } else if (mod === "next/head" || mod === "next/script") {
      if (def) lines.push(`const ${def} = () => null;`);
    } else if (mod === "next/dynamic") {
      if (def) lines.push(`const ${def} = (f) => (p) => null;`);
    } else if (mod.startsWith("next/font/")) {
      if (named) for (const n of named[1].split(",").map((x) => x.trim().split(/\s+as\s+/).pop()!).filter(Boolean)) lines.push(`const ${n} = () => ({ className: "", style: {}, variable: "" });`);
    } else if (mod.startsWith(".") || mod.startsWith("@/")) {
      return { code: "", error: `Can't import "${mod}": a preview is one self-contained file. Ask for everything in a single component.` };
    } else if (!NEXT_PROVIDED.has(mod)) {
      return { code: "", error: `Can't import "${mod}": the preview has react, next/*, lucide-react (icons as placeholders), framer-motion (animations ignored) and clsx.` };
    }
  }

  let out = lines.join("\n");
  out = out.replace(/^\s*["']use (client|server)["'];?\s*$/gm, "");
  // export default function Name(  /  export default function (  /  export default class Name
  out = out.replace(/export\s+default\s+(async\s+)?function\s+(\w+)\s*\(/, (_m, a, n) => {
    defaultName = n;
    return `${a ?? ""}function ${n}(`;
  });
  out = out.replace(/export\s+default\s+(async\s+)?function\s*\(/, (_m, a) => `const __Default = ${a ?? ""}function (`);
  out = out.replace(/export\s+default\s+class\s+(\w+)/, (_m, n) => {
    defaultName = n;
    return `class ${n}`;
  });
  out = out.replace(/export\s+default\s+(\w+)\s*;?\s*$/m, (_m, n) => {
    defaultName = n;
    return "";
  });
  out = out.replace(/export\s+default\s+/, "const __Default = ");
  out = out.replace(/^export\s+(?=(const|let|var|function|class|async|type|interface|enum)\b)/gm, "");
  // Appended after compiling (a bare `return` is not valid for Babel's module parser).
  const tail = `;return (typeof __Default !== "undefined" ? __Default : ${defaultName ? defaultName : "(typeof App !== 'undefined' ? App : typeof Page !== 'undefined' ? Page : null)"});`;
  return { code: out, tail };
}

export function buildReactDoc(src: string, dark: boolean): string {
  const { code, tail, error } = prepareComponent(src);
  const payload = JSON.stringify({ code, tail: tail ?? "", error: error ?? null }).replace(/</g, "\\u003c");
  const bg = dark ? "#0b0d11" : "#ffffff";
  const fg = dark ? "#e7e9ee" : "#0e1217";
  return `<!doctype html><html${dark ? ' class="dark"' : ""}><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${STORAGE_SHIM}
<script src="https://cdn.tailwindcss.com"></script>
<script>tailwind.config = { darkMode: "class" }</script>
<script crossorigin src="https://unpkg.com/react@18/umd/react.development.js"></script>
<script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.development.js"></script>
<script src="https://unpkg.com/@babel/standalone@7.26.4/babel.min.js"></script>
<style>html,body{margin:0;background:${bg};color:${fg};font-family:system-ui,sans-serif}
#err{display:none;margin:12px;padding:12px;border:1px solid #f87171;background:#7f1d1d33;color:#fca5a5;font:12px/1.5 ui-monospace,monospace;white-space:pre-wrap;border-radius:8px}</style>
</head><body><div id="root"></div><pre id="err"></pre>
<script>
const __P = ${payload};
const errBox = document.getElementById("err");
function fail(e) { errBox.style.display = "block"; errBox.textContent = String((e && e.message) || e); }
window.addEventListener("error", (ev) => fail(ev.error || ev.message));
window.addEventListener("unhandledrejection", (ev) => fail(ev.reason));
const __Icons = new Proxy({}, { get: (_, name) => (p) => React.createElement("svg", { width: p.size || 24, height: p.size || 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: p.strokeWidth || 2, className: p.className, style: p.style, "aria-label": String(name) }, React.createElement("circle", { cx: 12, cy: 12, r: 9 }), React.createElement("path", { d: "M8 12h8" })) });
const __FM = {
  motion: new Proxy({}, { get: (_, tag) => React.forwardRef(({ initial, animate, exit, transition, whileHover, whileTap, whileInView, variants, layout, layoutId, ...p }, ref) => React.createElement(String(tag), { ...p, ref })) }),
  AnimatePresence: ({ children }) => children,
  useAnimation: () => ({ start() {}, stop() {} }),
};
const __clsx = (...a) => a.flat(Infinity).filter((x) => typeof x === "string" && x).join(" ");
const __Next = {
  Link: ({ href, children, ...p }) => React.createElement("a", { href: "#", onClick: (e) => e.preventDefault(), "data-href": href, ...p }, children),
  Image: ({ src, alt, fill, priority, ...p }) => React.createElement("img", { src: typeof src === "string" ? src : src && src.src, alt: alt || "", style: fill ? { objectFit: "cover", width: "100%", height: "100%" } : undefined, ...p }),
  nav: {
    useRouter: () => ({ push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch() {} }),
    usePathname: () => "/", useSearchParams: () => new URLSearchParams(), useParams: () => ({}),
    notFound() { throw new Error("notFound()"); }, redirect() {},
  },
};
class Boundary extends React.Component {
  constructor(p) { super(p); this.state = { e: null }; }
  static getDerivedStateFromError(e) { return { e }; }
  componentDidCatch(e) { fail(e); }
  render() { return this.state.e ? null : this.props.children; }
}
try {
  if (__P.error) throw new Error(__P.error);
  const out = Babel.transform(__P.code, { presets: [["typescript", { isTSX: true, allExtensions: true }], ["react", { runtime: "classic" }]], filename: "artifact.tsx" }).code;
  const Component = new Function("React", "__Next", "__Icons", "__FM", "__clsx", out + "\\n" + __P.tail)(React, __Next, __Icons, __FM, __clsx);
  if (!Component) throw new Error("No component found. Add a default export, e.g. export default function App() { ... }");
  ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(Boundary, null, React.createElement(Component)));
} catch (e) { fail(e); }
</script></body></html>`;
}
