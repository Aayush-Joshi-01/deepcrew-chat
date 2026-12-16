"""Multi-agent layer: a lead agent that hands sub-tasks to a specialist team.

Two ways to delegate:
* ``delegate`` runs deepcrew's ``Orchestrator``: the NIA router picks one or several specialists, they
  run in parallel, and APEX merges their answers.
* ``delegate_parallel`` names the specialists itself and runs them all at once (asyncio.gather), then
  merges with APEX. This is how the lead gets real parallelism in a single step.

How big the team is depends on the *thinking level* (low / medium / high): more levels mean more
specialists, a higher parallel cap and a higher model reasoning effort.
"""
from __future__ import annotations

import asyncio
import json
import sqlite3
import time
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from deepcrew import (
    Agent,
    ApexConfig,
    EventType,
    Orchestrator,
    estimate_cost,
    get_tool_context,
    run_agent,
    tool,
)
from deepcrew.apex import APEXSynthesizer

# Cheap, fast model for routing; specialists use the conversation's model.
ROUTER_MODEL = "gemini/gemini-3.1-flash-lite"

# Set per request by the API layer (see main.sse): conversation, model, mode, thinking level, plan state.
RUN: ContextVar[dict[str, Any]] = ContextVar("run", default={})

_DB: Path | None = None


# ---- thinking levels ----------------------------------------------------------

@dataclass(frozen=True)
class Level:
    name: str
    roles: tuple[str, ...]  # which specialists exist at this level
    cap: int  # most specialists run at once
    effort: str  # model reasoning effort
    max_turns: int
    guide: str  # appended to the lead's system prompt


LEVELS: dict[str, Level] = {
    "low": Level(
        "low", ("researcher", "builder"), 1, "low", 8,
        "THINKING LEVEL: LOW. Be quick and economical. Answer directly. Use at most ONE specialist and only when "
        "it clearly saves effort. Skip plans for anything small; no reviews.",
    ),
    "medium": Level(
        "medium", ("researcher", "builder", "reviewer"), 3, "medium", 16,
        "THINKING LEVEL: MEDIUM. For non-trivial work use up to 3 specialists (Researcher, Builder, Reviewer). When "
        "their tasks are independent, start them TOGETHER in ONE delegate_parallel call, not one after another.",
    ),
    "high": Level(
        "high", ("researcher", "architect", "builder", "reviewer", "critic"), 5, "high", 24,
        "THINKING LEVEL: HIGH. Think carefully and aim for the best possible answer. For non-trivial work use up to "
        "5 specialists in parallel: Researcher (facts), Architect (structure), Builder (draft), Reviewer (bugs) and "
        "Critic (argues against it). Launch independent specialists TOGETHER in ONE delegate_parallel call, then "
        "synthesise their answers, run a second parallel round to check your result when it matters, and plan with "
        "6 or more steps.",
    ),
}
DEFAULT_LEVEL = "medium"


def level_of(name: str | None) -> Level:
    return LEVELS.get(name or DEFAULT_LEVEL, LEVELS[DEFAULT_LEVEL])


TEAM_PROMPTS = {
    "researcher": "You are the Researcher. Gather facts, compare options and list trade-offs. Be concise and structured; say what you are unsure about.",
    "architect": "You are the Architect. Propose the structure: components, data flow, interfaces and the key decisions with trade-offs. Be concrete and brief.",
    "builder": "You are the Builder. Produce complete, working code or content for the task. Return the full result, not a description of it.",
    "reviewer": "You are the Reviewer. Critically check the work or idea for bugs, gaps and risks, then give a prioritised list of concrete fixes.",
    "critic": "You are the Critic. Argue against the approach: edge cases, failure modes, hidden costs and simpler alternatives. Be specific, not generic.",
}


def make_specialist(role: str, model: str, level: Level) -> Agent:
    return Agent(
        name=role,
        model=model,
        system_prompt=TEAM_PROMPTS[role],
        max_turns=4,
        extra_params={"timeout": 90, "reasoning_effort": level.effort},
    )


# ---- ledger + flow recording ----------------------------------------------------

def init_ledger(path: Path) -> None:
    global _DB
    _DB = path
    with sqlite3.connect(path) as db:
        db.execute(
            """CREATE TABLE IF NOT EXISTS usage(
                 id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT, agent TEXT,
                 model TEXT, input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL, ts REAL)"""
        )
        db.execute("CREATE INDEX IF NOT EXISTS usage_conv ON usage(conversation_id)")
        db.execute(
            """CREATE TABLE IF NOT EXISTS flow(
                 id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT, tool_call_id TEXT,
                 payload TEXT, ts REAL)"""
        )
        db.execute("CREATE INDEX IF NOT EXISTS flow_conv ON flow(conversation_id)")


def record_flow(conversation_id: str, tool_call_id: str, payload: dict[str, Any]) -> None:
    if _DB is None or not conversation_id:
        return
    with sqlite3.connect(_DB) as db:
        db.execute(
            "INSERT INTO flow(conversation_id, tool_call_id, payload, ts) VALUES (?,?,?,?)",
            (conversation_id, tool_call_id.split("__thought__")[0], json.dumps(payload), time.time()),
        )


def flow_for(conversation_id: str) -> dict[str, list[dict[str, Any]]]:
    """Sub-agent events of every delegate call in a conversation, keyed by tool call id."""
    if _DB is None:
        return {}
    out: dict[str, list[dict[str, Any]]] = {}
    with sqlite3.connect(_DB) as db:
        for call_id, payload in db.execute(
            "SELECT tool_call_id, payload FROM flow WHERE conversation_id=? ORDER BY id", (conversation_id,)
        ):
            out.setdefault(call_id, []).append(json.loads(payload))
    return out


def copy_flow(source: str, target: str) -> None:
    """Give a forked chat the same sub-agent history."""
    if _DB is None:
        return
    with sqlite3.connect(_DB) as db:
        db.execute(
            "INSERT INTO flow(conversation_id, tool_call_id, payload, ts) SELECT ?, tool_call_id, payload, ts FROM flow WHERE conversation_id=? ORDER BY id",
            (target, source),
        )


def record_usage(conversation_id: str, agent: str, model: str, tin: int, tout: int, cost: float | None) -> None:
    if _DB is None or not conversation_id:
        return
    with sqlite3.connect(_DB) as db:
        db.execute(
            "INSERT INTO usage(conversation_id, agent, model, input_tokens, output_tokens, cost_usd, ts) VALUES (?,?,?,?,?,?,?)",
            (conversation_id, agent, model, tin, tout, cost or 0.0, time.time()),
        )


def ledger_totals(conversation_id: str) -> list[dict[str, Any]]:
    if _DB is None:
        return []
    with sqlite3.connect(_DB) as db:
        rows = db.execute(
            "SELECT agent, model, SUM(input_tokens), SUM(output_tokens), SUM(cost_usd) FROM usage "
            "WHERE conversation_id=? GROUP BY agent, model",
            (conversation_id,),
        ).fetchall()
    return [
        {"agent": a, "model": m, "input_tokens": i or 0, "output_tokens": o or 0, "cost_usd": c or 0.0}
        for a, m, i, o, c in rows
    ]


def _relay(ctx: Any, conv: str, body: dict[str, Any]) -> None:
    if ctx:
        ctx.emit(body)
        record_flow(conv, ctx.tool_call_id, body)


# ---- router-based delegation ------------------------------------------------------

def build_orchestrator(model: str, level: Level) -> Orchestrator:
    agents = [make_specialist(r, model, level) for r in level.roles]
    return Orchestrator(
        agents=agents,
        router_model=ROUTER_MODEL,
        apex_model=model if level.name != "low" else ROUTER_MODEL,
        apex_config=ApexConfig(cite_sources=False),
        max_parallel_agents=level.cap,
    )


_RELAY = {
    EventType.AGENT_START: "agent_start",
    EventType.AGENT_DONE: "agent_done",
    EventType.APEX_START: "apex_start",
    EventType.APEX_DONE: "apex_done",
    EventType.USAGE: "usage",
    EventType.SPAWN_AGENT: "spawn",
    EventType.ERROR: "error",
}


@tool
async def delegate(task: str) -> str:
    """Hand ONE self-contained sub-task to the specialist team. A router picks the right specialist(s) and
    runs several in parallel when useful, then merges their answers. The team cannot see this conversation, so
    describe the sub-task fully. When you have SEVERAL independent sub-tasks, do not call this repeatedly:
    use delegate_parallel instead so they run at the same time."""
    ctx = get_tool_context()
    run = RUN.get()
    model = run.get("model") or "gemini/gemini-3.5-flash-lite"
    level = level_of(run.get("thinking"))
    conv = run.get("conversation_id", "")
    final = ""
    started = time.time()
    orch = build_orchestrator(model, level)
    async for ev in orch.stream(task):
        kind = _RELAY.get(ev.event)
        if ev.event is EventType.DONE:
            final = ev.data.get("final_text", "")
        if ev.event is EventType.USAGE:
            d = ev.data
            record_usage(conv, ev.agent_id, d.get("model", model), d.get("input_tokens", 0), d.get("output_tokens", 0), d.get("cost_usd"))
        if kind:
            payload = {k: v for k, v in ev.data.items() if isinstance(v, (str, int, float, bool, type(None)))}
            _relay(ctx, conv, {"sub": kind, "agent": ev.agent_id, "t": round(time.time() - started, 2), **payload})
    return final or "(the team returned no answer)"


# ---- explicit parallel delegation ----------------------------------------------------

def _parse(assignments: list[str], level: Level) -> tuple[dict[str, str], list[str]]:
    """'role: task' items -> one merged task per allowed role (in order), plus notes about what was adjusted."""
    tasks: dict[str, str] = {}
    notes: list[str] = []
    for item in assignments:
        role, sep, task = item.partition(":")
        role = role.strip().lower()
        if not sep or not task.strip():
            notes.append(f"ignored malformed assignment: {item[:60]!r}")
            continue
        if role not in level.roles:
            notes.append(f"'{role}' is not available at thinking level {level.name} (available: {', '.join(level.roles)})")
            continue
        tasks[role] = f"{tasks[role]}\n\nAlso: {task.strip()}" if role in tasks else task.strip()
    if len(tasks) > level.cap:
        dropped = list(tasks)[level.cap:]
        tasks = dict(list(tasks.items())[: level.cap])
        notes.append(f"thinking level {level.name} runs at most {level.cap} specialists at once; dropped: {', '.join(dropped)}")
    return tasks, notes


@tool
async def delegate_parallel(assignments: list[str]) -> str:
    """Run SEVERAL specialists AT THE SAME TIME and get one merged answer. Pass one item per specialist in the
    form "role: the full task for that specialist". Roles: researcher, architect, builder, reviewer, critic
    (which exist depends on the thinking level). Each specialist works independently and cannot see this
    conversation, so write every task in full. Use this whenever sub-tasks do not depend on each other."""
    ctx = get_tool_context()
    run = RUN.get()
    model = run.get("model") or "gemini/gemini-3.5-flash-lite"
    level = level_of(run.get("thinking"))
    conv = run.get("conversation_id", "")
    tasks, notes = _parse(assignments, level)
    if not tasks:
        return "No valid assignments. " + "; ".join(notes) + f". Use the form 'role: task' with roles from: {', '.join(level.roles)}."

    started = time.time()

    async def one(role: str, task: str):
        agent = make_specialist(role, model, level)
        _relay(ctx, conv, {"sub": "agent_start", "agent": role, "t": round(time.time() - started, 2), "model": model, "task": task[:160]})
        res = await run_agent(agent, [{"role": "user", "content": task}], agent_id=role)
        cost = res.cost_usd if res.cost_usd is not None else (estimate_cost(model, res.input_tokens, res.output_tokens) or 0.0)
        record_usage(conv, role, model, res.input_tokens, res.output_tokens, cost)
        t = round(time.time() - started, 2)
        _relay(ctx, conv, {"sub": "usage", "agent": role, "t": t, "model": model, "input_tokens": res.input_tokens, "output_tokens": res.output_tokens, "cost_usd": cost})
        _relay(ctx, conv, {"sub": "agent_done", "agent": role, "t": t, "input_tokens": res.input_tokens, "output_tokens": res.output_tokens})
        return res

    # All specialists start at the same instant; a failed one is reported and the rest still count.
    settled = await asyncio.gather(*(one(r, t) for r, t in tasks.items()), return_exceptions=True)
    ok, failed = [], []
    for role, res in zip(tasks, settled):
        if isinstance(res, BaseException):
            failed.append(f"{role}: {res}")
            _relay(ctx, conv, {"sub": "error", "agent": role, "t": round(time.time() - started, 2), "message": str(res)[:200]})
        else:
            ok.append(res)
    if not ok:
        return "All specialists failed: " + "; ".join(failed)

    if len(ok) == 1:
        text = ok[0].text
    else:
        _relay(ctx, conv, {"sub": "apex_start", "agent": "apex", "t": round(time.time() - started, 2), "agents": len(ok)})
        apex_model = model if level.name != "low" else ROUTER_MODEL
        apex = APEXSynthesizer(apex_model, ApexConfig(cite_sources=False))
        synth = await apex.synthesize("\n\n".join(f"[{r}] {t}" for r, t in tasks.items()), ok)
        cost = synth.cost_usd if synth.cost_usd is not None else (estimate_cost(apex_model, synth.input_tokens, synth.output_tokens) or 0.0)
        record_usage(conv, "apex", apex_model, synth.input_tokens, synth.output_tokens, cost)
        t = round(time.time() - started, 2)
        _relay(ctx, conv, {"sub": "usage", "agent": "apex", "t": t, "model": apex_model, "input_tokens": synth.input_tokens, "output_tokens": synth.output_tokens, "cost_usd": cost})
        _relay(ctx, conv, {"sub": "apex_done", "agent": "apex", "t": t, "confidence": synth.confidence})
        text = synth.text

    extra = ""
    if notes or failed:
        extra = "\n\n(Notes: " + "; ".join([*notes, *[f"failed {f}" for f in failed]]) + ")"
    return (text or "(no answer)") + extra
