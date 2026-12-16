"""FastAPI backend: HTTP/SSE layer over deepcrew's ChatSession plus a multi-agent team,
human-in-the-loop questions and plan approval, evals and refine loops, memory and an activity log."""
from __future__ import annotations

import base64
import binascii
import dataclasses
import json
import os
import re
import shutil
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator, Callable

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

from deepcrew import (  # noqa: E402
    Agent,
    AgentHooks,
    ChatSession,
    ContextConfig,
    ContextManager,
    ConversationNotFoundError,
    EventType,
    FallbackChain,
    FileArtifactStore,
    PlanningConfig,
    RetryPolicy,
    SQLiteChatStore,
    StreamPolicy,
    get_model_info,
    image,
)

from app import evals, filepreview, hitl, logs, memory, reader, sandbox, team  # noqa: E402

API_KEY = os.getenv("API_KEY", "")
CORS_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",") if o.strip()]
NO_TURN_LIMIT = 100_000  # effectively unlimited; see make_agent
# Older turns are summarised once the conversation passes this many tokens (the models allow ~1M).
CONTEXT_BUDGET = int(os.getenv("CONTEXT_BUDGET", "200000"))

# The only models the app offers (and accepts), lowest to highest capability.
MODELS = [
    {"id": "gemini/gemini-3.1-flash-lite", "label": "3.1 Flash-Lite", "tier": "Low", "desc": "Fastest and cheapest"},
    {"id": "gemini/gemini-3.5-flash-lite", "label": "3.5 Flash-Lite", "tier": "Medium", "desc": "Balanced"},
    {"id": "gemini/gemini-3.8-flash", "label": "3.8 Flash", "tier": "Highest", "desc": "Most capable"},
]
MODEL_IDS = [m["id"] for m in MODELS]
_env_default = os.getenv("DEFAULT_MODEL", "")
DEFAULT_MODEL = _env_default if _env_default in MODEL_IDS else "gemini/gemini-3.5-flash-lite"


def check_model(model: str | None) -> str | None:
    if model is not None and model not in MODEL_IDS:
        raise HTTPException(422, f"Unsupported model. Choose one of: {', '.join(MODEL_IDS)}")
    return model


LEAD_PROMPT = """You are the lead of a small agent team, working like Claude: capable, direct, honest.
Answer in clear Markdown with fenced code blocks.

How you work:
- Simple questions: just answer.
- Bigger tasks: first call update_plan with 4-8 short steps, then do them. Keep the plan live: call
  update_plan each time a step starts and finishes, and once more at the end with every step completed.
  Always send the WHOLE list as objects, never plain strings, e.g.
  {"steps": [{"content": "Research options", "status": "completed"},
             {"content": "Draft the page", "status": "in_progress"},
             {"content": "Review it", "status": "pending"}]}
  Status is exactly one of pending, in_progress, completed.
- You have a specialist team behind two tools. delegate_parallel runs several specialists AT THE SAME TIME
  (one "role: full task" item each; roles are researcher, architect, builder, reviewer, critic, limited by
  your thinking level) and returns one merged answer. Prefer it whenever sub-tasks are independent, in ONE
  call, never a chain of single delegations. delegate hands one task to a router that picks the specialist.
  Write every task in full: specialists cannot see this conversation.
- If you are truly blocked by an unknown that changes the result, call ask_user (one question per call,
  2-4 concrete options). Do not ask about things you can reasonably decide.

Artifacts (substantial standalone deliverables go here, not in the chat):
- ALWAYS call list_artifacts first when the conversation might already have one. If the user asks to change,
  fix or extend something you already made, UPDATE that artifact: update_artifact for targeted edits
  (old_text must match exactly once), or create_artifact with the SAME artifact_id for a rewrite. That
  makes a new version of the same artifact. Never create a second artifact for the same thing.
- kind "html": a full self-contained page (inline CSS/JS; CDN scripts allowed).
- kind "react": ONE self-contained React component file with a default export. Use hooks via
  `import { useState } from "react"`. Style with Tailwind classes or inline styles. No other npm packages.
- kind "nextjs": like react, may start with "use client" and may import from next/link, next/image and
  next/navigation. It renders in a sandbox preview, so avoid server-only code and data fetching.
- kind "mermaid": raw Mermaid diagram source only, with no code fences (flowchart, sequenceDiagram,
  classDiagram, stateDiagram-v2, erDiagram, gantt ...). Keep labels simple: if a label has punctuation or
  parentheses wrap it in double quotes, A["Label (x)"], and NEVER put double quotes inside a label (use
  single quotes). Give every node a short id.
- kind "markdown" for documents, "svg" for graphics, "code" with a language for scripts.
Then summarise what you made in a few lines; do not paste it again.

Existing code: when the request concerns code or files on the user's drive, explore before you answer or plan:
list_dir for the layout, search_code to find things, read_code to read every file that matters (whole files, not
snippets). These are read-only and work in plan mode. Name the real files and functions in what you write.

Code and files (Word, Excel, PDF, PowerPoint, scraping, APIs, data):
- You can run code on the user's computer in a private temp workspace with run_python, run_shell (the shell here is
  {shell}), install_packages, write_file, read_file and list_files. The user approves each run unless they chose
  Auto, and may have turned code off (then say how to enable it). Network access works from code.
- READ THE MATCHING SKILL FIRST (call its tool, no arguments needed), then follow its recipe:
{catalog}
- Flow: skill guide -> build with run_python (print what you verify) -> fix any error -> export_file to hand the
  result to the user. Never say a file exists until export_file succeeded. Re-export with the SAME artifact_id when
  revising so it becomes a new version. Do not use code for things you can simply answer.
- Never put secrets in code. Do not run destructive or system-wide commands; stay inside the workspace.
- You may create and copy files, but never delete, move or rename existing ones (those are refused). To revise a
  workspace file, overwrite it or save a new copy.
- With run_python (not run_shell or write_file) you can also read, create and copy files on D:\\\\ when the user asks.
  Write the D:\\\\ path literally in the code so the user sees it when approving. Existing files there can never be
  overwritten, so choose a new name and tell the user the full path you created.

Memory: when the user states a lasting preference or fact about themselves, or asks you to remember
something, call remember (one short sentence). Never store secrets. Memories appear in your context as
[Memory] lines; call forget to delete one.
Be upfront about uncertainty."""

PLAN_PROMPT = LEAD_PROMPT + """

YOU ARE IN PLAN MODE. The user must approve a plan before anything is built. NEVER write the plan as an
artifact or as chat text: the ONLY way to present it is the submit_plan tool (it creates the plan artifact
and waits for approval). Do not finish your turn without calling submit_plan. Follow this workflow:
1. EXPLORE: if existing code or files are involved, read them first with list_dir, search_code and read_code (as much
   as it takes to be accurate). Use delegate for research when it will sharpen the plan.
2. CLARIFY: if the request leaves real unknowns (scope, stack, audience, constraints, must-haves), call
   ask_user with 1-4 questions, ONE per call, each with concrete options. Skip it if the request is fully
   specified. Never ask more than 4.
3. PROPOSE: call submit_plan. Write a real plan like a senior engineer would: 6-12 steps, each
   "Phase · Step title: what you will do, what it produces, who does it" (specialists: Researcher, Builder,
   Reviewer). Include risks and assumptions, and put acceptance criteria in `details`. submit_plan waits
   for the user's decision.
4. If the user requests changes, revise and call submit_plan again. Repeat until approved.
5. EXECUTE after approval: build with delegate and artifacts, keep update_plan current, finish with a short
   summary. Building tools are blocked until the plan is approved, so do not try earlier."""

LEAD_PROMPT = LEAD_PROMPT.replace("{shell}", sandbox.SHELL_NAME).replace("{catalog}", sandbox.catalog())
PLAN_PROMPT = PLAN_PROMPT.replace("{shell}", sandbox.SHELL_NAME).replace("{catalog}", sandbox.catalog())

state: dict[str, Any] = {}

# What the UI is allowed to see live. Includes tools, artifacts, usage and recovery events.
UI_EVENTS = frozenset(
    {
        EventType.TEXT_DELTA,
        EventType.THINKING_DELTA,
        EventType.TOOL_CALL,
        EventType.TOOL_RESULT,
        EventType.TOOL_PROGRESS,
        EventType.TOOL_DENIED,
        EventType.ARTIFACT_CREATED,
        EventType.ARTIFACT_UPDATED,
        EventType.PLAN_UPDATED,
        EventType.USAGE,
        EventType.FOLLOW_UPS,
        EventType.RETRY_ATTEMPT,
        EventType.FALLBACK_TRIGGERED,
        EventType.COMPACTION_START,
        EventType.COMPACTION_DONE,
        EventType.MEMORY_RETRIEVE,
        EventType.DONE,
        EventType.ERROR,
        EventType.CANCELLED,
    }
)
POLICY = StreamPolicy(include=UI_EVENTS)


def make_agent(name: str, prompt: str, plan: bool, level: team.Level) -> Agent:
    return Agent(
        name=name,
        model=DEFAULT_MODEL,
        system_prompt=f"{prompt}\n\n{level.guide}",
        tools=[team.delegate, team.delegate_parallel, hitl.ask_user, hitl.submit_plan, hitl.list_artifacts, memory.remember, memory.forget, *sandbox.EXEC_TOOLS, *reader.TOOLS],
        skills=sandbox.guide_skills(),
        planning=PlanningConfig(),
        artifacts=state["artifacts"],
        memory=state["memory"],
        context=ContextManager(ContextConfig(max_context_tokens=CONTEXT_BUDGET, trigger_ratio=0.75, target_ratio=0.5)),
        hooks=AgentHooks(approve_tool=hitl.gate) if plan else None,
        follow_up_questions=3 if not plan else 0,
        # No practical turn limit: the run ends when the model answers. The guard below softly refuses a tool
        # call repeated with identical arguments, so a stuck loop cannot run away (it never raises).
        max_turns=NO_TURN_LIMIT,
        max_identical_tool_calls=6,
        # Fail fast on a busy model, then fall back to cheaper ones rather than hanging.
        retry_policy=RetryPolicy(max_retries=1, backoff_seconds=1.0),
        fallback_chain=FallbackChain(models=["gemini/gemini-3.5-flash-lite", "gemini/gemini-3.1-flash-lite"]),
        # The thinking level sets how hard the model reasons (and, via the guide above, how big the team is).
        extra_params={"timeout": 120, "reasoning_effort": level.effort},
    )


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    data = BASE_DIR / "data"
    data.mkdir(exist_ok=True)
    logs.init(data)
    evals.init()
    team.init_ledger(data / "usage.db")
    sandbox.init(data)
    state["artifacts"] = FileArtifactStore(data / "artifacts")
    state["memory"] = memory.init(data)
    hitl.ARTIFACTS = state["artifacts"]
    store = SQLiteChatStore(data / "chat.db")
    # One session per (mode, thinking level) over one store: plan mode adds the approval workflow and gate,
    # and each level gets its own team size and reasoning effort. Any of them can continue any conversation.
    state["sessions"] = {
        (mode, lvl): ChatSession(make_agent("planner" if mode == "plan" else "lead", PLAN_PROMPT if mode == "plan" else LEAD_PROMPT, mode == "plan", level), store)
        for mode in ("build", "plan")
        for lvl, level in team.LEVELS.items()
    }
    logs.event(None, "system", "backend started", {"models": MODEL_IDS, "context_budget": CONTEXT_BUDGET})
    yield


app = FastAPI(title="Deep Crew AI", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    # Any local dev origin (localhost / 127.0.0.1 on any port) so the UI works however it is opened.
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?",
    allow_methods=["*"],
    allow_headers=["*"],
)


def require_key(x_api_key: str | None = Header(default=None)) -> None:
    if API_KEY and x_api_key != API_KEY:
        raise HTTPException(401, "Invalid API key")


def chat(mode: str = "build", thinking: str = team.DEFAULT_LEVEL) -> ChatSession:
    lvl = thinking if thinking in team.LEVELS else team.DEFAULT_LEVEL
    return state["sessions"][("plan" if mode == "plan" else "build", lvl)]


def dump(obj: Any) -> dict[str, Any]:
    return dataclasses.asdict(obj)


async def get_conv(conversation_id: str):
    try:
        return await chat().get(conversation_id)
    except ConversationNotFoundError:
        raise HTTPException(404, "Conversation not found") from None


def text_of(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") == "text")
    return ""


# ---- schemas ---------------------------------------------------------------

DATA_URL = re.compile(r"^data:(image/(?:png|jpeg|gif|webp));base64,(.+)$", re.DOTALL)
MAX_IMAGE_BYTES = 8 * 1024 * 1024


class RunOpts(BaseModel):
    mode: str = "build"
    thinking: str = Field(team.DEFAULT_LEVEL, pattern="^(low|medium|high)$")  # team size + reasoning effort
    exec: str = Field("ask", pattern="^(off|ask|auto)$")  # running code: off, ask before each run, or auto
    eval: bool = False  # grade the finished answer
    loop: bool = False  # keep refining until the grade passes (implies eval)
    max_loops: int = Field(2, ge=1, le=3)
    threshold: float = Field(0.8, ge=0.3, le=0.99)


class SendBody(RunOpts):
    content: str = Field(min_length=1, max_length=100_000)
    images: list[str] = Field(default_factory=list, max_length=6)


class EditBody(RunOpts):
    message_id: str
    content: str = Field(min_length=1, max_length=100_000)


class RegenBody(RunOpts):
    pass


class CreateBody(BaseModel):
    title: str | None = None
    model: str | None = None


class PatchBody(BaseModel):
    title: str | None = None
    model: str | None = None


class MessageIdBody(BaseModel):
    message_id: str


class HitlBody(BaseModel):
    action: str = "answer"  # answer | approve | revise | deny
    answers: list[str] = Field(default_factory=list, max_length=8)
    note: str = Field("", max_length=4000)
    feedback: str = Field("", max_length=4000)
    remember: bool = False  # code approvals: stop asking for this chat


class MemoryBody(BaseModel):
    text: str = Field(min_length=1, max_length=500)


class RestoreBody(BaseModel):
    version: int = Field(ge=1)


class EvaluateBody(BaseModel):
    message_id: str
    threshold: float = Field(0.8, ge=0.3, le=0.99)


def to_attachments(urls: list[str]):
    parts = []
    for url in urls:
        m = DATA_URL.match(url)
        if not m:
            raise HTTPException(422, "Images must be base64 data URLs (png, jpeg, gif, webp)")
        try:
            raw = base64.b64decode(m.group(2), validate=True)
        except binascii.Error:
            raise HTTPException(422, "Invalid base64 image") from None
        if len(raw) > MAX_IMAGE_BYTES:
            raise HTTPException(413, "Image too large (8 MB max)")
        parts.append(image(raw, mime=m.group(1)))
    return parts


def raw_event(name: str, payload: dict[str, Any]) -> str:
    return f"event: {name}\ndata: {json.dumps(payload, default=str)}\n\n"


def short(value: Any, n: int = 300) -> str:
    return (value if isinstance(value, str) else json.dumps(value, default=str))[:n]


def note(cid: str, ev: Any) -> None:
    """Write the interesting stream events to the activity log (text deltas are skipped)."""
    e, d = ev.event, ev.data
    if e is EventType.TOOL_CALL:
        logs.event(cid, "tool", f"{d.get('tool')} called", {"args": short(d.get("args"))})
    elif e is EventType.TOOL_RESULT:
        failed = bool(d.get("is_error"))
        logs.event(cid, "tool", f"{d.get('tool')} {'failed' if failed else 'finished'}", {"ms": d.get("duration_ms"), "result": short(d.get("result"), 200)}, "error" if failed else "info")
    elif e is EventType.TOOL_DENIED:
        logs.event(cid, "tool", f"{d.get('tool')} denied", {"reason": d.get("reason")}, "warning")
    elif e is EventType.TOOL_PROGRESS and d.get("sub") in ("agent_start", "agent_done", "apex_start", "apex_done"):
        logs.event(cid, "agent", f"{d.get('agent')} {d.get('sub')}", {"t": d.get("t")})
    elif e is EventType.USAGE:
        logs.event(cid, "usage", f"{d.get('model', '').split('/')[-1]} {d.get('input_tokens', 0)} in / {d.get('output_tokens', 0)} out", {"cost_usd": d.get("cost_usd"), "latency_ms": d.get("latency_ms")})
    elif e in (EventType.ARTIFACT_CREATED, EventType.ARTIFACT_UPDATED):
        logs.event(cid, "artifact", f"{d.get('artifact_id')} v{d.get('version')} {'created' if e is EventType.ARTIFACT_CREATED else 'updated'}", {"title": d.get("title"), "kind": d.get("kind")})
    elif e in (EventType.RETRY_ATTEMPT, EventType.FALLBACK_TRIGGERED):
        logs.event(cid, "reliability", e.value, d, "warning")
    elif e in (EventType.COMPACTION_START, EventType.COMPACTION_DONE):
        logs.event(cid, "compaction", e.value, d)
    elif e in (EventType.MEMORY_RETRIEVE, EventType.MEMORY_STORE):
        logs.event(cid, "memory", e.value, d)
    elif e is EventType.ERROR:
        logs.event(cid, "error", short(d.get("message"), 400), level="error")


def sse(cid: str, factory: Callable[[], Any], opts: RunOpts, query_fn: Callable[[], Any]) -> StreamingResponse:
    """Stream a turn. The run context is set inside the generator so tools running in tasks spawned by
    ChatSession inherit it. Afterwards the answer is optionally graded and refined in a loop."""

    async def gen() -> AsyncIterator[str]:
        try:
            conv = await chat().get(cid)
            model = conv.model or DEFAULT_MODEL
            team.RUN.set({"conversation_id": cid, "model": model, "mode": opts.mode, "thinking": opts.thinking, "exec": opts.exec, "plan_approved": False})
            query = await query_fn()
            logs.event(cid, "run", f"started ({opts.mode}, thinking {opts.thinking}, code {opts.exec})", {"model": model, "eval": opts.eval, "loop": opts.loop})

            final, message_id, failed = "", None, False
            async for ev in factory():
                note(cid, ev)
                if ev.event is EventType.DONE:
                    final, message_id = ev.data.get("final_text", ""), ev.data.get("message_id")
                elif ev.event is EventType.ERROR:
                    failed = True
                yield ev.to_sse()

            run = team.RUN.get()
            if opts.mode == "plan" and not failed and not run.get("plan_submitted"):
                # The model ended its turn without presenting a plan: remind it once.
                nudge = (
                    f"{evals.PLAN_PREFIX} you have not called submit_plan yet. Ask any real clarifying questions with "
                    "ask_user (one per call), then present the plan with submit_plan and wait for my decision. "
                    "Do not write the plan anywhere else."
                )
                logs.event(cid, "plan", "nudged: no submit_plan", level="warning")
                yield raw_event("loop", {"iteration": 0, "max": 0, "reason": "plan"})
                final, message_id = "", None
                async for ev in chat("plan", opts.thinking).stream(cid, nudge, policy=POLICY):
                    note(cid, ev)
                    if ev.event is EventType.DONE:
                        final, message_id = ev.data.get("final_text", ""), ev.data.get("message_id")
                    elif ev.event is EventType.ERROR:
                        failed = True
                    yield ev.to_sse()

            if (opts.eval or opts.loop) and final and not failed:
                total = opts.max_loops if opts.loop else 1
                for it in range(1, total + 1):
                    yield raw_event("eval_start", {"iteration": it})
                    fb = await evals.evaluate(query, final, model, opts.threshold)
                    evals.save(cid, message_id, it, fb)
                    yield raw_event("eval", {"iteration": it, "message_id": message_id, **fb})
                    if fb["converged"] or not opts.loop or it >= total or (opts.mode == "plan" and not team.RUN.get().get("plan_approved")):
                        break
                    refine = (
                        f"{evals.AUTO_PREFIX} your answer scored {fb['score']:.2f} (target {opts.threshold:.2f}).\n"
                        f"Issues: {'; '.join(fb['issues']) or 'none listed'}\nSuggestion: {fb['suggestion'] or 'none'}\n"
                        "Improve the previous answer accordingly. If an artifact is involved, update it rather than creating a new one."
                    )
                    logs.event(cid, "loop", f"refine pass {it + 1}/{total}", {"score": fb["score"]})
                    yield raw_event("loop", {"iteration": it + 1, "max": total, "score": fb["score"]})
                    final, message_id, failed = "", None, False
                    async for ev in chat("build", opts.thinking).stream(cid, refine, policy=POLICY):
                        note(cid, ev)
                        if ev.event is EventType.DONE:
                            final, message_id = ev.data.get("final_text", ""), ev.data.get("message_id")
                        elif ev.event is EventType.ERROR:
                            failed = True
                        yield ev.to_sse()
                    if failed or not final:
                        break
            logs.event(cid, "run", "finished")
        except Exception as exc:  # surface failures to the client as a normal event
            logs.event(cid, "error", short(str(exc), 400), level="error")
            yield raw_event(EventType.ERROR.value, {"message": str(exc)})

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ---- routes ----------------------------------------------------------------

api = Depends(require_key)


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "has_key": bool(os.getenv("GEMINI_API_KEY")), "default_model": DEFAULT_MODEL}


@app.get("/api/models", dependencies=[api])
async def models() -> list[dict[str, Any]]:
    out = []
    for m in MODELS:
        info = get_model_info(m["id"])
        out.append(
            {
                **m,
                "context_window": info.context_window,
                "input_per_m": (info.input_cost_per_token or 0) * 1_000_000,
                "output_per_m": (info.output_cost_per_token or 0) * 1_000_000,
            }
        )
    return out


@app.get("/api/thinking", dependencies=[api])
async def thinking_levels() -> list[dict[str, Any]]:
    """The thinking levels: how many specialists can run at once and how hard the model reasons."""
    return [
        {"id": l.name, "label": l.name.capitalize(), "roles": list(l.roles), "max_parallel": l.cap, "effort": l.effort}
        for l in team.LEVELS.values()
    ]


@app.get("/api/conversations", dependencies=[api])
async def list_conversations(q: str | None = None, limit: int = 50, offset: int = 0):
    convs = await chat().list_conversations(query=q or None, limit=min(limit, 200), offset=offset)
    return [dump(c) for c in convs]


@app.post("/api/conversations", dependencies=[api])
async def create_conversation(body: CreateBody):
    conv = await chat().create(title=body.title, model=check_model(body.model) or DEFAULT_MODEL)
    logs.event(conv.id, "conversation", "created", {"model": conv.model})
    return dump(conv)


@app.get("/api/conversations/{cid}", dependencies=[api])
async def get_conversation(cid: str):
    return dump(await get_conv(cid))


@app.patch("/api/conversations/{cid}", dependencies=[api])
async def patch_conversation(cid: str, body: PatchBody):
    await get_conv(cid)
    if body.title is not None:
        await chat().rename(cid, body.title.strip()[:200] or "New chat")
    if body.model is not None:
        await chat().set_model(cid, check_model(body.model))
        logs.event(cid, "conversation", "model changed", {"model": body.model})
    return dump(await chat().get(cid))


@app.delete("/api/conversations/{cid}", dependencies=[api])
async def delete_conversation(cid: str):
    await get_conv(cid)
    await chat().delete(cid)
    await sandbox.cleanup(cid)
    logs.event(cid, "conversation", "deleted", level="warning")
    return {"ok": True}


@app.get("/api/conversations/{cid}/messages", dependencies=[api])
async def messages(cid: str):
    """Current branch, each message annotated with its sibling ids for the < 2/3 > pager."""
    await get_conv(cid)
    out = []
    for msg in await chat().history(cid):
        d = dump(msg)
        sibs = await chat().siblings(cid, msg.id)
        d["sibling_ids"] = [s.id for s in sibs]
        out.append(d)
    return out


@app.get("/api/conversations/{cid}/usage", dependencies=[api])
async def usage(cid: str):
    """Tokens and cost for the whole conversation, every branch and every sub-agent included."""
    conv = await get_conv(cid)
    store = chat().store
    by: dict[tuple[str, str], dict[str, Any]] = {}

    def add(agent: str, model: str, tin: int, tout: int, cost: float) -> None:
        row = by.setdefault((agent, model), {"agent": agent, "model": model, "input_tokens": 0, "output_tokens": 0, "cost_usd": 0.0})
        row["input_tokens"] += tin
        row["output_tokens"] += tout
        row["cost_usd"] += cost

    for m in await store.get_messages(cid):
        md = m.metadata or {}
        if md.get("output_tokens") is not None:
            add("lead", md.get("model") or conv.model or DEFAULT_MODEL, md.get("input_tokens") or 0, md.get("output_tokens") or 0, md.get("cost_usd") or 0.0)
    for r in team.ledger_totals(cid):
        add(r["agent"], r["model"], r["input_tokens"], r["output_tokens"], r["cost_usd"])

    rows = list(by.values())
    info = get_model_info(conv.model or DEFAULT_MODEL)
    return {
        "input_tokens": sum(r["input_tokens"] for r in rows),
        "output_tokens": sum(r["output_tokens"] for r in rows),
        "cost_usd": sum(r["cost_usd"] for r in rows),
        "by_agent": rows,
        "context": {"window": info.context_window, "used": logs.last_request_tokens(cid), "budget": CONTEXT_BUDGET},
    }


@app.get("/api/conversations/{cid}/flow", dependencies=[api])
async def flow(cid: str):
    """What the specialist team did for each delegate call (for redrawing the agent flow)."""
    await get_conv(cid)
    return team.flow_for(cid)


@app.get("/api/conversations/{cid}/evals", dependencies=[api])
async def conversation_evals(cid: str):
    await get_conv(cid)
    return evals.for_conversation(cid)


@app.post("/api/conversations/{cid}/evaluate", dependencies=[api])
async def evaluate_message(cid: str, body: EvaluateBody):
    """Grade one finished answer on demand."""
    conv = await get_conv(cid)
    msgs = await chat().store.get_messages(cid)
    by_id = {m.id: m for m in msgs}
    target = by_id.get(body.message_id)
    if target is None or target.message.get("role") != "assistant":
        raise HTTPException(404, "Assistant message not found")
    # The graded answer is the assistant text on this branch up to the target; the question is the nearest user turn.
    query, cur = "", target
    while cur is not None:
        if cur.message.get("role") == "user":
            query = text_of(cur.message.get("content"))
            break
        cur = by_id.get(cur.parent_id) if cur.parent_id else None
    answer = text_of(target.message.get("content"))
    if not answer:
        raise HTTPException(422, "That message has no text to grade")
    fb = await evals.evaluate(query, answer, conv.model or DEFAULT_MODEL, body.threshold)
    evals.save(cid, body.message_id, 1, fb)
    return {"message_id": body.message_id, "iteration": 1, **fb}


@app.post("/api/conversations/{cid}/compact", dependencies=[api])
async def compact_conversation(cid: str):
    """Summarise older messages now (nothing is deleted from the stored history)."""
    await get_conv(cid)
    try:
        res = await chat().compact(cid)
    except Exception as exc:
        logs.event(cid, "compaction", "manual compaction failed", {"error": str(exc)}, "warning")
        raise HTTPException(422, f"Nothing to compact yet: {exc}") from None
    out = {
        "changed": res.changed,
        "tokens_before": res.tokens_before,
        "tokens_after": res.tokens_after,
        "strategies": list(res.strategies),
        "summarized_count": res.summarized_count,
    }
    logs.event(cid, "compaction", "manual compaction", out)
    return out


@app.post("/api/conversations/{cid}/messages", dependencies=[api])
async def send_message(cid: str, body: SendBody):
    await get_conv(cid)
    atts = to_attachments(body.images) or None
    logs.event(cid, "user", short(body.content, 200), {"mode": body.mode, "images": len(body.images), "eval": body.eval, "loop": body.loop})

    async def query() -> str:
        return body.content

    return sse(cid, lambda: chat(body.mode, body.thinking).stream(cid, body.content, attachments=atts, policy=POLICY), body, query)


@app.post("/api/conversations/{cid}/edit", dependencies=[api])
async def edit_message(cid: str, body: EditBody):
    await get_conv(cid)
    logs.event(cid, "user", "edited: " + short(body.content, 200), {"mode": body.mode})

    async def query() -> str:
        return body.content

    return sse(cid, lambda: chat(body.mode, body.thinking).edit(cid, body.message_id, body.content, policy=POLICY), body, query)


@app.post("/api/conversations/{cid}/regenerate", dependencies=[api])
async def regenerate(cid: str, body: RegenBody | None = None):
    await get_conv(cid)
    opts = body or RegenBody()
    logs.event(cid, "user", "regenerate", {"mode": opts.mode})

    async def query() -> str:
        for m in reversed(await chat().history(cid)):
            if m.role == "user":
                return text_of(m.message.get("content"))
        return ""

    return sse(cid, lambda: chat(opts.mode, opts.thinking).regenerate(cid, policy=POLICY), opts, query)


@app.post("/api/hitl/{request_id}", dependencies=[api])
async def hitl_respond(request_id: str, body: HitlBody):
    """The user's answer to an ask_user question or a plan approval (the paused run continues)."""
    if body.action not in ("answer", "approve", "revise", "deny"):
        raise HTTPException(422, "action must be answer, approve, revise or deny")
    if not hitl.resolve(request_id, body.model_dump()):
        raise HTTPException(404, "That request is no longer waiting (it was answered or timed out)")
    logs.event(None, "hitl", f"user {body.action}", {"request_id": request_id})
    return {"ok": True}


@app.post("/api/conversations/{cid}/switch-branch", dependencies=[api])
async def switch_branch(cid: str, body: MessageIdBody):
    await get_conv(cid)
    return dump(await chat().switch_branch(cid, body.message_id))


@app.post("/api/conversations/{cid}/fork", dependencies=[api])
async def fork(cid: str, body: MessageIdBody):
    await get_conv(cid)
    source = await get_conv(cid)
    new = await chat().fork(cid, body.message_id)
    src, dst = state["artifacts"].scoped(cid), state["artifacts"].scoped(new.id)
    for art in await src.list_artifacts():
        for v in await src.versions(art.id):
            await dst.save(art.id, v.content, title=v.title, kind=v.kind, language=v.language)
    files = sandbox.FILES_DIR / re.sub(r"[^A-Za-z0-9_-]", "", cid)
    if files.is_dir():
        shutil.copytree(files, sandbox.FILES_DIR / re.sub(r"[^A-Za-z0-9_-]", "", new.id), dirs_exist_ok=True)
    team.copy_flow(cid, new.id)
    await chat().rename(new.id, f"Fork of {source.title or 'chat'}"[:200])
    logs.event(new.id, "conversation", "forked", {"from": cid, "at": body.message_id})
    return dump(await chat().get(new.id))


@app.get("/api/conversations/{cid}/export", dependencies=[api])
async def export(cid: str, fmt: str = "markdown"):
    await get_conv(cid)
    if fmt not in ("markdown", "json"):
        raise HTTPException(422, "fmt must be markdown or json")
    return PlainTextResponse(await chat().export(cid, fmt=fmt))


@app.get("/api/conversations/{cid}/artifacts", dependencies=[api])
async def artifacts(cid: str):
    await get_conv(cid)
    store = state["artifacts"].scoped(cid)
    out = []
    for art in await store.list_artifacts():
        versions = await store.versions(art.id)
        out.append({**dump(art), "versions": [dump(v) for v in versions]})
    return out


@app.post("/api/conversations/{cid}/artifacts/{artifact_id}/restore", dependencies=[api])
async def restore_artifact(cid: str, artifact_id: str, body: RestoreBody):
    """Make an old version current again by saving its content as a new version (history is kept)."""
    await get_conv(cid)
    store = state["artifacts"].scoped(cid)
    old = await store.get(artifact_id, body.version)
    if old is None:
        raise HTTPException(404, "No such artifact version")
    new = await store.save(artifact_id, old.content)
    logs.event(cid, "artifact", f"{artifact_id} restored v{body.version} as v{new.version}")
    return dump(new)



async def _published(cid: str, artifact_id: str, version: int | None):
    """The stored file behind a file artifact version: (meta, absolute path)."""
    await get_conv(cid)
    art = await state["artifacts"].scoped(cid).get(artifact_id, version)
    if art is None or art.kind != "file":
        raise HTTPException(404, "No such file")
    meta = json.loads(art.content)
    root = (sandbox.FILES_DIR / re.sub(r"[^A-Za-z0-9_-]", "", cid)).resolve()
    path = (root / meta["path"]).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise HTTPException(404, "The file is no longer on disk")
    return meta, path


@app.get("/api/conversations/{cid}/files/{artifact_id}", dependencies=[api])
async def download_file(cid: str, artifact_id: str, version: int | None = None, inline: bool = False):
    meta, path = await _published(cid, artifact_id, version)
    # Only PDFs and raster images may render inline; everything else is a download, so a generated HTML/SVG file can
    # never run scripts on the API's origin.
    can_inline = inline and path.suffix.lower() in (".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp")
    return FileResponse(
        path,
        media_type=meta.get("mime") or "application/octet-stream",
        filename=meta["filename"],
        content_disposition_type="inline" if can_inline else "attachment",
        headers={"X-Content-Type-Options": "nosniff"},
    )


@app.get("/api/conversations/{cid}/files/{artifact_id}/preview", dependencies=[api])
async def preview_file(cid: str, artifact_id: str, version: int | None = None):
    import asyncio

    _, path = await _published(cid, artifact_id, version)
    return await asyncio.to_thread(filepreview.preview, path)


@app.get("/api/memories", dependencies=[api])
async def list_memories():
    return state["memory"].all()


@app.post("/api/memories", dependencies=[api])
async def add_memory(body: MemoryBody):
    item = state["memory"].add(body.text, source="user")
    logs.event(None, "memory", "added by user", {"id": item["id"]})
    return item


@app.delete("/api/memories/{memory_id}", dependencies=[api])
async def delete_memory(memory_id: str):
    if not state["memory"].delete(memory_id):
        raise HTTPException(404, "No such memory")
    logs.event(None, "memory", "deleted by user", {"id": memory_id})
    return {"ok": True}


@app.get("/api/log", dependencies=[api])
async def read_log(conversation_id: str | None = None, kind: str | None = None, limit: int = 300):
    return logs.read(conversation_id, kind, limit)
