const COLORS: Record<string, string> = {
  lead: "var(--a-lead)",
  planner: "var(--a-lead)",
  researcher: "var(--a-researcher)",
  builder: "var(--a-builder)",
  reviewer: "var(--a-reviewer)",
  architect: "var(--a-architect)",
  critic: "var(--a-critic)",
  apex: "var(--a-apex)",
  orchestrator: "var(--a-apex)",
  router: "var(--a-apex)",
};

export const agentColor = (a: string) => COLORS[a] ?? "var(--muted-text)";

export const agentLabel = (a: string) =>
  a === "orchestrator" ? "Router" : a === "planner" ? "Planner" : a.charAt(0).toUpperCase() + a.slice(1);
