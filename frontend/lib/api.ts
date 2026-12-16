export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const KEY = process.env.NEXT_PUBLIC_API_KEY;

export interface Conversation {
  id: string;
  title: string | null;
  model: string | null;
  head_id: string | null;
  created_at: number;
  updated_at: number;
}

export interface StoredMessage {
  id: string;
  conversation_id: string;
  message: { role: string; content: unknown; tool_calls?: unknown[]; tool_call_id?: string };
  parent_id: string | null;
  kind: "message" | "summary";
  created_at: number;
  metadata: Record<string, unknown>;
  sibling_ids: string[];
}

export interface ModelOption {
  id: string;
  label: string;
  tier: string;
  desc: string;
  context_window: number | null;
  input_per_m: number;
  output_per_m: number;
}

export interface UsageRow {
  agent: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  by_agent: UsageRow[];
  context: { window: number | null; used: number; budget?: number };
}

/** One relayed sub-agent event of a delegate call. */
export interface SubEvent {
  sub: "agent_start" | "agent_done" | "apex_start" | "apex_done" | "usage" | "spawn" | "error";
  agent: string;
  t: number;
  [k: string]: unknown;
}

export interface ArtifactVersion {
  id: string;
  version: number;
  title: string;
  kind: string;
  language: string;
  content: string;
}

export function headers(json = true): HeadersInit {
  const h: Record<string, string> = {};
  if (json) h["content-type"] = "application/json";
  if (KEY) h["x-api-key"] = KEY;
  return h;
}

export async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, { ...init, headers: { ...headers(), ...(init?.headers ?? {}) } });
  if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
  return res.json() as Promise<T>;
}

export const api = {
  models: () => req<ModelOption[]>("/api/models"),
  usage: (id: string) => req<Usage>(`/api/conversations/${id}/usage`),
  flow: (id: string) => req<Record<string, SubEvent[]>>(`/api/conversations/${id}/flow`),
  list: (q?: string) => req<Conversation[]>(`/api/conversations${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  create: (model?: string) => req<Conversation>("/api/conversations", { method: "POST", body: JSON.stringify({ model }) }),
  get: (id: string) => req<Conversation>(`/api/conversations/${id}`),
  patch: (id: string, body: { title?: string; model?: string }) =>
    req<Conversation>(`/api/conversations/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  remove: (id: string) => req<{ ok: true }>(`/api/conversations/${id}`, { method: "DELETE" }),
  messages: (id: string) => req<StoredMessage[]>(`/api/conversations/${id}/messages`),
  artifacts: (id: string) => req<(ArtifactVersion & { versions: ArtifactVersion[] })[]>(`/api/conversations/${id}/artifacts`),
  switchBranch: (id: string, message_id: string) =>
    req<Conversation>(`/api/conversations/${id}/switch-branch`, { method: "POST", body: JSON.stringify({ message_id }) }),
  fork: (id: string, message_id: string) =>
    req<Conversation>(`/api/conversations/${id}/fork`, { method: "POST", body: JSON.stringify({ message_id }) }),
  exportMd: async (id: string) => {
    const res = await fetch(`${API}/api/conversations/${id}/export?fmt=markdown`, { headers: headers(false) });
    return res.text();
  },
  thinking: () => req<ThinkingLevel[]>("/api/thinking"),
  evals: (id: string) => req<Record<string, Evaluation>>(`/api/conversations/${id}/evals`),
  evaluate: (id: string, message_id: string) =>
    req<Evaluation & { message_id: string }>(`/api/conversations/${id}/evaluate`, { method: "POST", body: JSON.stringify({ message_id }) }),
  compact: (id: string) => req<CompactResult>(`/api/conversations/${id}/compact`, { method: "POST" }),
  respond: (requestId: string, body: HitlResponse) =>
    req<{ ok: true }>(`/api/hitl/${requestId}`, { method: "POST", body: JSON.stringify(body) }),
  restore: (id: string, artifactId: string, version: number) =>
    req<ArtifactVersion>(`/api/conversations/${id}/artifacts/${artifactId}/restore`, { method: "POST", body: JSON.stringify({ version }) }),
  memories: () => req<Memory[]>("/api/memories"),
  addMemory: (text: string) => req<Memory>("/api/memories", { method: "POST", body: JSON.stringify({ text }) }),
  deleteMemory: (id: string) => req<{ ok: true }>(`/api/memories/${id}`, { method: "DELETE" }),
  log: (conversationId?: string | null, limit = 400) =>
    req<LogEntry[]>(`/api/log?limit=${limit}${conversationId ? `&conversation_id=${conversationId}` : ""}`),
};

export interface ThinkingLevel {
  id: "low" | "medium" | "high";
  label: string;
  roles: string[];
  max_parallel: number;
  effort: string;
}

export interface Evaluation {
  criteria?: Record<string, number>;
  requirements?: { req: string; met: boolean; evidence: string }[];
  iteration: number;
  score: number;
  threshold: number;
  converged: boolean;
  issues: string[];
  suggestion: string;
  model: string;
}

export interface CompactResult {
  changed: boolean;
  tokens_before: number;
  tokens_after: number;
  strategies: string[];
  summarized_count: number;
}

export interface HitlResponse {
  action: "answer" | "approve" | "revise" | "deny";
  answers?: string[];
  note?: string;
  feedback?: string;
  /** For code approvals: keep running this chat's (non-risky) code without asking again. */
  remember?: boolean;
}

export interface Memory {
  id: string;
  text: string;
  created: number;
  source: string;
}

export interface LogEntry {
  id: number;
  ts: number;
  conversation_id: string | null;
  level: string;
  kind: string;
  message: string;
  data: Record<string, unknown>;
}

/* ------------------------------ files the assistant produced ------------------------------ */

export interface FileMeta {
  filename: string;
  size: number;
  mime: string;
  path: string;
}

export type FilePreview =
  | { type: "docx"; blocks: ({ t: "h"; level: number; text: string } | { t: "p"; text: string; bold: boolean } | { t: "li"; text: string; ordered: boolean } | { t: "table"; rows: string[][] })[]; stats: { paragraphs: number; tables: number; images: number } }
  | { type: "xlsx"; sheets: { name: string; dimensions: string; rows: (string | { f: string; v: string })[][]; formulas: number; truncated: boolean }[] }
  | { type: "pptx"; slides: { n: number; title: string; lines: string[]; has_chart: boolean; has_picture: boolean }[] }
  | { type: "csv"; rows: string[][]; truncated: boolean; total_rows: number }
  | { type: "pdf"; pages: number; first_page_text: string }
  | { type: "image" }
  | { type: "text"; text: string }
  | { type: "binary" }
  | { type: "error"; message: string };

export const fileApi = {
  preview: (cid: string, aid: string, version: number) => req<FilePreview>(`/api/conversations/${cid}/files/${aid}/preview?version=${version}`),
  /** The file as a Blob (the request carries the API key header when one is configured). */
  blob: async (cid: string, aid: string, version: number, inline = false): Promise<Blob> => {
    const res = await fetch(`${API}/api/conversations/${cid}/files/${aid}?version=${version}${inline ? "&inline=1" : ""}`, { headers: headers(false) });
    if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
    return res.blob();
  },
  download: async (cid: string, aid: string, version: number, filename: string) => {
    const blob = await fileApi.blob(cid, aid, version);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },
};
