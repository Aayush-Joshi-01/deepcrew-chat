"use client";
import { create } from "zustand";
import {
  api,
  ArtifactVersion,
  CompactResult,
  Conversation,
  Evaluation,
  HitlResponse,
  Memory,
  ModelOption,
  StoredMessage,
  SubEvent,
  ThinkingLevel,
  Usage,
} from "./api";
import { streamPost } from "./sse";

export type ToolBlock = {
  type: "tool";
  id: string;
  name: string;
  args: Record<string, any>;
  result?: string;
  isError?: boolean;
  progress: SubEvent[];
  /** A pending human-in-the-loop request (ask_user / submit_plan / code approval) while the run is paused. */
  hitl?: Record<string, any>;
  /** Live terminal for run_python / run_shell / install_packages. */
  term?: { text: string; running: boolean; exit?: number; ms?: number; timedOut?: boolean; blocked?: string[] };
};
export type Block =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "marker"; text: string }
  | ToolBlock;

export type Turn =
  | { kind: "user"; msg: StoredMessage; text: string; images: number; imageUrls: string[]; auto: boolean }
  | { kind: "assistant"; msgs: StoredMessage[]; blocks: Block[]; meta: Record<string, any> };

/** Gemini appends a long "__thought__<signature>" to tool call ids; strip it so ids match. */
export const nid = (id: string) => id.split("__thought__")[0];

/** Tools that run the specialist team. */
export const isDelegate = (name: string) => name === "delegate" || name === "delegate_parallel";

function parseArgs(raw: unknown): Record<string, any> {
  if (raw && typeof raw === "object") return raw as Record<string, any>;
  try {
    return JSON.parse(String(raw ?? "{}"));
  } catch {
    return {};
  }
}

function contentText(content: unknown): { text: string; images: number; urls: string[] } {
  if (typeof content === "string") return { text: content, images: 0, urls: [] };
  if (Array.isArray(content)) {
    let text = "";
    const urls: string[] = [];
    for (const p of content) {
      if (p?.type === "text") text += p.text ?? "";
      else if (p?.type === "image_url") {
        const u = typeof p.image_url === "string" ? p.image_url : p.image_url?.url;
        urls.push(typeof u === "string" && u.startsWith("data:image/") ? u : "");
      }
    }
    return { text, images: urls.length, urls: urls.filter(Boolean) };
  }
  return { text: "", images: 0, urls: [] };
}

/** Group the flat stored history into user turns and assistant turns (text + tool calls + results). */
export function toTurns(msgs: StoredMessage[], flow: Record<string, SubEvent[]> = {}): Turn[] {
  const turns: Turn[] = [];
  let current: Extract<Turn, { kind: "assistant" }> | null = null;
  for (const m of msgs) {
    if (m.kind === "summary") continue;
    const role = m.message.role;
    if (role === "user") {
      const { text, images, urls } = contentText(m.message.content);
      const auto = text.startsWith("↻");
      // An automatic follow-up (refine pass / plan reminder) continues the same reply visually.
      if (!auto) current = null;
      turns.push({ kind: "user", msg: m, text, images, imageUrls: urls, auto });
      if (auto) current = null;
    } else if (role === "assistant") {
      if (!current) {
        current = { kind: "assistant", msgs: [], blocks: [], meta: {} };
        turns.push(current);
      }
      current.msgs.push(m);
      current.meta = { ...current.meta, ...m.metadata };
      const { text } = contentText(m.message.content);
      if (text) current.blocks.push({ type: "text", text });
      for (const tc of (m.message.tool_calls ?? []) as any[]) {
        current.blocks.push({
          type: "tool",
          id: tc.id,
          name: tc.function?.name ?? "tool",
          args: parseArgs(tc.function?.arguments),
          progress: flow[nid(tc.id)] ?? [],
        });
      }
    } else if (role === "tool" && current) {
      const b = current.blocks.find((x) => x.type === "tool" && nid(x.id) === nid(String(m.message.tool_call_id)));
      if (b && b.type === "tool") b.result = contentText(m.message.content).text;
    }
  }
  return turns;
}

interface Live {
  input: number;
  output: number;
  cost: number;
}

export type FlowView = "log" | "lanes" | "graph" | "crew";
export type Thinking = "low" | "medium" | "high";
export type ExecMode = "off" | "ask" | "auto";
export type Transcript = "normal" | "verbose";

const loadPref = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  try {
    const v = localStorage.getItem(key);
    return allowed.includes(v as T) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
};

interface State {
  models: ModelOption[];
  levels: ThinkingLevel[];
  conversations: Conversation[];
  search: string;
  activeId: string | null;
  model: string;
  messages: StoredMessage[];
  flow: Record<string, SubEvent[]>;
  evals: Record<string, Evaluation>;
  pendingUser: { text: string; images: string[] } | null;
  live: Block[] | null;
  notices: string[];
  streaming: boolean;
  evalRunning: boolean;
  error: string | null;
  followUps: string[];
  artifacts: Record<string, ArtifactVersion[]>;
  canvasId: string | null;
  canvasVersion: number | null;
  usage: Usage | null;
  liveUsage: Live;
  liveLead: Live;
  flowView: FlowView;
  planMode: boolean;
  thinking: Thinking;
  evalOn: boolean;
  loopOn: boolean;
  execMode: ExecMode;
  transcript: Transcript;
  /** Input size of the latest model call while a run is streaming (context window use). */
  liveContext: number;
  setTranscript: (t: Transcript) => void;
  forkFrom: (messageId: string) => Promise<void>;
  forkChat: (c: Conversation) => Promise<void>;
  answered: Record<string, string>;
  memories: Memory[];
  memoryOpen: boolean;
  logOpen: boolean;
  compacting: boolean;
  compactResult: CompactResult | null;
  sidebarOpen: boolean;
  dark: boolean;

  init: () => Promise<void>;
  refreshList: () => Promise<void>;
  refreshMemories: () => Promise<void>;
  setSearch: (q: string) => Promise<void>;
  open: (id: string | null) => Promise<void>;
  send: (text: string, images: string[], mode?: "plan" | "build") => Promise<void>;
  respond: (requestId: string, body: HitlResponse, summary: string) => Promise<void>;
  edit: (messageId: string, text: string) => Promise<void>;
  regenerate: () => Promise<void>;
  stop: () => void;
  switchBranch: (messageId: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  rename: (id: string, title: string) => Promise<void>;
  setModel: (id: string) => Promise<void>;
  setFlowView: (v: FlowView) => void;
  setPlanMode: (on: boolean) => void;
  setThinking: (t: Thinking) => void;
  setEvalOn: (on: boolean) => void;
  setLoopOn: (on: boolean) => void;
  setExecMode: (m: ExecMode) => void;
  evaluateMessage: (messageId: string) => Promise<void>;
  compactNow: () => Promise<void>;
  restoreArtifact: (artifactId: string, version: number) => Promise<void>;
  openArtifact: (id: string, version?: number | null) => void;
  closeCanvas: () => void;
  setMemoryOpen: (on: boolean) => void;
  setLogOpen: (on: boolean) => void;
  toggleSidebar: () => void;
  toggleTheme: () => void;
}

let controller: AbortController | null = null;
const ZERO: Live = { input: 0, output: 0, cost: 0 };

export const useChat = create<State>((set, get) => {
  async function loadConversation(id: string) {
    const [messages, arts, conv, usage, flow, evals] = await Promise.all([
      api.messages(id),
      api.artifacts(id),
      api.get(id),
      api.usage(id).catch(() => null),
      api.flow(id).catch(() => ({})),
      api.evals(id).catch(() => ({})),
    ]);
    const map: Record<string, ArtifactVersion[]> = {};
    for (const a of arts) map[a.id] = a.versions;
    const last = [...messages].reverse().find((m) => m.message.role === "assistant");
    const fu = (last?.metadata?.follow_ups as string[] | undefined) ?? [];
    set({ messages, artifacts: map, flow, evals, usage, liveUsage: ZERO, model: conv.model ?? get().model, followUps: fu });
  }

  function bump(d: Record<string, any>) {
    const u = get().liveUsage;
    set({
      liveUsage: {
        input: u.input + (Number(d.input_tokens) || 0),
        output: u.output + (Number(d.output_tokens) || 0),
        cost: u.cost + (Number(d.cost_usd) || 0),
      },
    });
  }

  const notice = (text: string) => set({ notices: [...get().notices, text] });

  function applyEvent(ev: { event: string; data: Record<string, any> }) {
    const d = ev.data;
    const live = [...(get().live ?? [])];
    const last = live[live.length - 1];
    switch (ev.event) {
      case "text_delta":
      case "thinking_delta": {
        const type = ev.event === "text_delta" ? "text" : "thinking";
        if (last && last.type === type) live[live.length - 1] = { ...last, text: last.text + d.chunk };
        else live.push({ type, text: d.chunk } as Block);
        set({ live });
        break;
      }
      case "tool_call":
        live.push({ type: "tool", id: d.tool_call_id, name: d.tool, args: parseArgs(d.args), progress: [] });
        set({ live });
        break;
      case "tool_progress": {
        const i = live.findIndex((b) => b.type === "tool" && nid(b.id) === nid(String(d.tool_call_id)));
        if (i < 0) break;
        const b = live[i] as ToolBlock;
        if (d.hitl) {
          live[i] = { ...b, hitl: d };
          set({ live });
        } else if (d.exec) {
          const term = { ...(b.term ?? { text: "", running: true }) };
          if (d.exec === "start") Object.assign(term, { text: "", running: true });
          else if (d.exec === "output") term.text += String(d.chunk ?? "");
          else if (d.exec === "exit") Object.assign(term, { running: false, exit: d.exit_code, ms: d.duration_ms, timedOut: d.timed_out });
          else if (d.exec === "blocked") Object.assign(term, { running: false, blocked: d.reasons ?? [] });
          live[i] = { ...b, term };
          set({ live });
        } else if (d.sub) {
          live[i] = { ...b, progress: [...b.progress, d as SubEvent] };
          set({ live });
          if (d.sub === "usage") bump(d);
        }
        break;
      }
      case "tool_result": {
        const i = live.findIndex((b) => b.type === "tool" && nid(b.id) === nid(String(d.tool_call_id)));
        if (i >= 0) {
          const b = live[i] as ToolBlock;
          live[i] = { ...b, hitl: undefined, result: typeof d.result === "string" ? d.result : JSON.stringify(d.result), isError: d.is_error };
          set({ live });
        }
        break;
      }
      case "tool_denied":
        notice(`Blocked ${d.tool ?? "a tool"}: waiting for your plan approval first`);
        break;
      case "usage": {
        bump(d);
        set({ liveContext: Number(d.input_tokens) || get().liveContext });
        const l = get().liveLead;
        set({
          liveLead: {
            input: l.input + (Number(d.input_tokens) || 0),
            output: l.output + (Number(d.output_tokens) || 0),
            cost: l.cost + (Number(d.cost_usd) || 0),
          },
        });
        break;
      }
      case "artifact_created":
      case "artifact_updated": {
        const v: ArtifactVersion = {
          id: d.artifact_id, version: d.version, title: d.title, kind: d.kind, language: d.language, content: d.content,
        };
        const arts = { ...get().artifacts };
        arts[v.id] = [...(arts[v.id] ?? []).filter((x) => x.version !== v.version), v].sort((a, b) => a.version - b.version);
        set({ artifacts: arts, canvasId: v.id, canvasVersion: null });
        break;
      }
      case "memory_retrieve":
        notice(`Recalled ${d.count ?? "some"} memor${d.count === 1 ? "y" : "ies"}`);
        break;
      case "compaction_start":
        notice("Long conversation: summarising older messages…");
        break;
      case "compaction_done":
        notice(`Context compacted: ${d.tokens_before ?? "?"} → ${d.tokens_after ?? "?"} tokens`);
        break;
      case "retry_attempt":
        notice(`Model busy, retrying${d.attempt ? ` (attempt ${d.attempt})` : ""}…`);
        break;
      case "fallback_triggered":
        notice(`Switched to ${String(d.to_model ?? d.model ?? "a fallback model").split("/").pop()}`);
        break;
      case "eval_start":
        set({ evalRunning: true });
        break;
      case "eval": {
        const e = d as unknown as Evaluation & { message_id: string };
        set({ evalRunning: false, evals: e.message_id ? { ...get().evals, [e.message_id]: e } : get().evals });
        live.push({ type: "marker", text: `Evaluated ${e.score.toFixed(2)} (target ${e.threshold.toFixed(2)})${e.converged ? " ✓" : ""}` });
        set({ live });
        break;
      }
      case "loop":
        live.push({ type: "marker", text: d.reason === "plan" ? "Reminder: present the plan for approval" : `Refine pass ${d.iteration} of ${d.max}` });
        set({ live });
        break;
      case "follow_ups":
        set({ followUps: d.questions ?? [] });
        break;
      case "done":
        if (d.follow_ups) set({ followUps: d.follow_ups });
        break;
      case "error":
        set({ error: String(d.message ?? "Something went wrong") });
        break;
    }
  }

  async function run(path: string, body: Record<string, unknown>, id: string) {
    controller = new AbortController();
    set({ streaming: true, error: null, live: [], notices: [], followUps: [], liveUsage: ZERO, liveLead: ZERO, liveContext: 0, evalRunning: false });
    try {
      for await (const ev of streamPost(path, body, controller.signal)) applyEvent(ev);
    } catch (e: any) {
      if (e?.name !== "AbortError") set({ error: e?.message ?? String(e) });
    } finally {
      controller = null;
      try {
        await loadConversation(id);
      } catch {
        /* keep what we have */
      }
      set({ streaming: false, live: null, pendingUser: null, evalRunning: false });
      get().refreshList();
      get().refreshMemories();
    }
  }

  /** Options sent with every run. */
  const opts = (mode?: "plan" | "build") => {
    const s = get();
    return { mode: mode ?? (s.planMode ? "plan" : "build"), thinking: s.thinking, eval: s.evalOn || s.loopOn, loop: s.loopOn, exec: s.execMode };
  };

  return {
    models: [],
    levels: [],
    conversations: [],
    search: "",
    activeId: null,
    model: "gemini/gemini-3.5-flash-lite",
    messages: [],
    flow: {},
    evals: {},
    pendingUser: null,
    live: null,
    notices: [],
    streaming: false,
    evalRunning: false,
    error: null,
    followUps: [],
    artifacts: {},
    canvasId: null,
    canvasVersion: null,
    usage: null,
    liveUsage: ZERO,
    liveLead: ZERO,
    flowView: "log",
    planMode: false,
    thinking: "medium",
    evalOn: false,
    loopOn: false,
    execMode: "ask",
    transcript: "normal",
    liveContext: 0,
    answered: {},
    memories: [],
    memoryOpen: false,
    logOpen: false,
    compacting: false,
    compactResult: null,
    sidebarOpen: true,
    dark: true,

    init: async () => {
      set({
        dark: document.documentElement.classList.contains("dark"),
        sidebarOpen: window.innerWidth >= 768,
        flowView: loadPref("flowView", ["log", "lanes", "graph", "crew"] as const, "log"),
        thinking: loadPref("thinking", ["low", "medium", "high"] as const, "medium"),
        evalOn: localStorage.getItem("evalOn") === "1",
        loopOn: localStorage.getItem("loopOn") === "1",
        execMode: loadPref("execMode", ["off", "ask", "auto"] as const, "ask"),
        transcript: loadPref("transcript", ["normal", "verbose"] as const, "normal"),
      });
      try {
        const [models, levels] = await Promise.all([api.models(), api.thinking()]);
        set({ models, levels, model: models.find((m) => m.id === get().model) ? get().model : models[0]?.id });
        await Promise.all([get().refreshList(), get().refreshMemories()]);
        const hash = window.location.hash.slice(1);
        if (hash) await get().open(hash);
      } catch (e: any) {
        set({ error: `Can't reach the backend at ${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"} (${e?.message ?? e})` });
      }
    },

    refreshList: async () => {
      try {
        set({ conversations: await api.list(get().search || undefined) });
      } catch {
        /* ignore */
      }
    },
    refreshMemories: async () => {
      try {
        set({ memories: await api.memories() });
      } catch {
        /* ignore */
      }
    },
    setSearch: async (q) => {
      set({ search: q });
      await get().refreshList();
    },

    open: async (id) => {
      get().stop();
      set({
        messages: [], flow: {}, evals: {}, artifacts: {}, canvasId: null, followUps: [], error: null, live: null,
        pendingUser: null, activeId: id, usage: null, liveUsage: ZERO, planMode: false, compactResult: null,
      });
      window.location.hash = id ?? "";
      if (!id) return;
      try {
        await loadConversation(id);
      } catch {
        set({ activeId: null });
        window.location.hash = "";
      }
    },

    send: async (text, images, m) => {
      if (get().streaming) return;
      let id = get().activeId;
      set({ pendingUser: { text, images }, error: null });
      if (!id) {
        try {
          const c = await api.create(get().model);
          id = c.id;
          set({ activeId: id });
          window.location.hash = id;
        } catch (e: any) {
          set({ error: `Couldn't start a chat: ${e?.message ?? e}`, pendingUser: null });
          return;
        }
      }
      await run(`/api/conversations/${id}/messages`, { content: text, images, ...opts(m) }, id);
    },

    respond: async (requestId, body, summary) => {
      try {
        await api.respond(requestId, body);
        set({ answered: { ...get().answered, [requestId]: summary } });
        // The paused run continues; clear the pending card.
        set({
          live: (get().live ?? []).map((b) => (b.type === "tool" && b.hitl?.request_id === requestId ? { ...b, hitl: { ...b.hitl, answered: summary } } : b)),
        });
      } catch (e: any) {
        set({ error: `Couldn't send your answer: ${e?.message ?? e}` });
      }
    },

    edit: async (messageId, text) => {
      const id = get().activeId;
      if (!id || get().streaming) return;
      set({ pendingUser: { text, images: [] } });
      await run(`/api/conversations/${id}/edit`, { message_id: messageId, content: text, ...opts() }, id);
    },

    regenerate: async () => {
      const id = get().activeId;
      if (!id || get().streaming) return;
      await run(`/api/conversations/${id}/regenerate`, { ...opts() }, id);
    },

    stop: () => controller?.abort(),

    switchBranch: async (messageId) => {
      const id = get().activeId;
      if (!id || get().streaming) return;
      await api.switchBranch(id, messageId);
      await loadConversation(id);
    },

    remove: async (cid) => {
      await api.remove(cid);
      if (get().activeId === cid) await get().open(null);
      await get().refreshList();
    },
    rename: async (cid, title) => {
      await api.patch(cid, { title });
      await get().refreshList();
    },
    setModel: async (m) => {
      set({ model: m });
      const id = get().activeId;
      if (id) await api.patch(id, { model: m }).catch((e) => set({ error: String(e) }));
    },
    setFlowView: (v) => {
      localStorage.setItem("flowView", v);
      set({ flowView: v });
    },
    setPlanMode: (on) => set({ planMode: on }),
    setThinking: (t) => {
      localStorage.setItem("thinking", t);
      set({ thinking: t });
    },
    setEvalOn: (on) => {
      localStorage.setItem("evalOn", on ? "1" : "0");
      set({ evalOn: on });
    },
    setLoopOn: (on) => {
      localStorage.setItem("loopOn", on ? "1" : "0");
      set({ loopOn: on });
    },
    setTranscript: (t) => {
      localStorage.setItem("transcript", t);
      set({ transcript: t });
    },
    forkFrom: async (messageId) => {
      const id = get().activeId;
      if (!id || get().streaming) return;
      try {
        const fork = await api.fork(id, messageId);
        await get().refreshList();
        await get().open(fork.id);
      } catch (e: any) {
        set({ error: `Couldn't fork the chat: ${e?.message ?? e}` });
      }
    },
    forkChat: async (c) => {
      if (!c.head_id || get().streaming) return;
      try {
        const fork = await api.fork(c.id, c.head_id);
        await get().refreshList();
        await get().open(fork.id);
      } catch (e: any) {
        set({ error: `Couldn't fork the chat: ${e?.message ?? e}` });
      }
    },
    setExecMode: (m) => {
      localStorage.setItem("execMode", m);
      set({ execMode: m });
    },

    evaluateMessage: async (messageId) => {
      const id = get().activeId;
      if (!id) return;
      set({ evalRunning: true });
      try {
        const e = await api.evaluate(id, messageId);
        set({ evals: { ...get().evals, [messageId]: e } });
      } catch (err: any) {
        set({ error: `Evaluation failed: ${err?.message ?? err}` });
      } finally {
        set({ evalRunning: false });
      }
    },

    compactNow: async () => {
      const id = get().activeId;
      if (!id || get().compacting) return;
      set({ compacting: true, compactResult: null });
      try {
        const r = await api.compact(id);
        set({ compactResult: r, usage: await api.usage(id).catch(() => get().usage) });
      } catch (err: any) {
        set({ error: String(err?.message ?? err) });
      } finally {
        set({ compacting: false });
      }
    },

    restoreArtifact: async (artifactId, version) => {
      const id = get().activeId;
      if (!id) return;
      try {
        await api.restore(id, artifactId, version);
        await loadConversation(id);
        set({ canvasId: artifactId, canvasVersion: null });
      } catch (err: any) {
        set({ error: `Couldn't restore that version: ${err?.message ?? err}` });
      }
    },

    openArtifact: (id, version = null) => set({ canvasId: id, canvasVersion: version }),
    closeCanvas: () => set({ canvasId: null }),
    setMemoryOpen: (on) => set({ memoryOpen: on }),
    setLogOpen: (on) => set({ logOpen: on }),
    toggleSidebar: () => set({ sidebarOpen: !get().sidebarOpen }),
    toggleTheme: () => {
      const dark = !get().dark;
      document.documentElement.classList.toggle("dark", dark);
      localStorage.setItem("theme", dark ? "dark" : "light");
      set({ dark });
    },
  };
});
