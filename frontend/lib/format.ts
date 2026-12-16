export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function fmtCost(usd: number): string {
  if (usd === 0) return "$0.00";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

export interface PlanStep {
  content: string;
  status: "pending" | "in_progress" | "completed" | string;
}

/** Plan steps arrive either as plain strings or as {content, status} objects. */
export function normSteps(raw: unknown): PlanStep[] {
  if (!Array.isArray(raw)) return [];
  const steps = parseSteps(raw);
  // Plans run in order: if a later step is finished or under way, every step before it is done.
  let lastActive = -1;
  steps.forEach((s, i) => {
    if (s.status === "completed" || s.status === "in_progress") lastActive = i;
  });
  return steps.map((s, i) => (i < lastActive ? { ...s, status: "completed" } : s));
}

function parseSteps(raw: any[]): PlanStep[] {
  return raw.map((s) => {
    if (typeof s === "string") {
      // Models often write the status into the text: "Do the thing (completed)".
      const m = /\s*[(\[](pending|in[_ ]progress|completed|done)[)\]]\s*$/i.exec(s);
      const tag = m?.[1].toLowerCase().replace(" ", "_");
      return {
        content: m ? s.slice(0, m.index) : s,
        status: tag === "done" ? "completed" : (tag ?? "pending"),
      };
    }
    return { content: String(s?.content ?? s?.title ?? s?.step ?? s?.text ?? ""), status: String(s?.status ?? "pending") };
  });
}
