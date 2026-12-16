"""Human-in-the-loop: tools that pause the run until the user answers, and the plan-approval gate."""
from __future__ import annotations

import asyncio
import re
import uuid
from typing import Any

from deepcrew import EventType, get_tool_context, tool

from app import logs, team

# request_id -> future resolved by POST /api/hitl/{request_id}
MIN_STEPS = 6
# Nothing that builds, writes or runs may happen until the plan is approved.
PLAN_BLOCKED = {"create_artifact", "update_artifact", "run_python", "run_shell", "install_packages", "write_file", "export_file"}
PENDING: dict[str, asyncio.Future[dict[str, Any]]] = {}
ARTIFACTS: Any = None  # set at startup: the shared FileArtifactStore
WAIT_SECONDS = 900


def resolve(request_id: str, decision: dict[str, Any]) -> bool:
    fut = PENDING.get(request_id)
    if fut is None or fut.done():
        return False
    fut.set_result(decision)
    return True


async def _ask(kind: str, payload: dict[str, Any]) -> dict[str, Any] | None:
    """Show a request in the UI and wait for the user. None when nobody answered in time."""
    ctx = get_tool_context()
    if ctx is None or ctx.queue is None:
        return None
    request_id = uuid.uuid4().hex[:12]
    fut: asyncio.Future[dict[str, Any]] = asyncio.get_running_loop().create_future()
    PENDING[request_id] = fut
    conv = team.RUN.get().get("conversation_id")
    ctx.emit({"hitl": kind, "request_id": request_id, **payload})
    logs.event(conv, "hitl", f"{kind} requested", {"request_id": request_id, **{k: v for k, v in payload.items() if k != "details"}})
    try:
        return await asyncio.wait_for(fut, WAIT_SECONDS)
    except asyncio.TimeoutError:
        logs.event(conv, "hitl", f"{kind} timed out", {"request_id": request_id}, level="warning")
        return None
    finally:
        PENDING.pop(request_id, None)


@tool
async def ask_user(question: str, options: list[str], multiple: bool = False) -> str:
    """Ask the user ONE clarifying question and wait for the answer. Use it only for real unknowns that
    change what you build (scope, stack, audience, constraints), never for things you can reasonably
    decide. Give 2-4 concrete options (the user can also type their own answer). Set multiple=true when
    several options can apply. Call it once per question."""
    answer = await _ask("ask", {"question": question, "options": options[:6], "multiple": multiple})
    conv = team.RUN.get().get("conversation_id")
    if answer is None:
        return "The user did not answer in time. Continue with sensible defaults and state your assumptions."
    picked = [str(a) for a in answer.get("answers", [])]
    note = str(answer.get("note") or "").strip()
    logs.event(conv, "hitl", "ask answered", {"question": question, "answers": picked, "note": note})
    parts = ", ".join(picked) if picked else "(no option chosen)"
    return f"User answered: {parts}" + (f"\nAdditional note: {note}" if note else "")


@tool
async def submit_plan(title: str, summary: str, steps: list[str], risks: list[str], details: str = "") -> str:
    """Present your plan to the user for approval and WAIT for the decision. Required in plan mode before
    building anything. Write a real plan, not a stub: `steps` are 6-12 items, each formatted
    "Phase · Step title: what you will do, what it produces and who does it"; `risks` lists open risks and
    assumptions; `details` is optional Markdown (architecture, acceptance criteria). If the user asks for
    changes, revise the plan and call this again."""
    ctx = get_tool_context()
    run = team.RUN.get()
    conv = run.get("conversation_id", "")

    # Models number their own steps ("1. Do x"); drop that, the UI numbers them.
    steps = [re.sub(r"^\s*(?:\d+[.)]|[-*•])\s*", "", str(s)).strip() for s in steps if str(s).strip()]
    if len(steps) < MIN_STEPS:
        logs.event(conv, "plan", f"rejected thin plan ({len(steps)} steps)", {"title": title}, level="warning")
        return (
            f"REJECTED: the plan has only {len(steps)} steps. A real plan has {MIN_STEPS}-12 specific steps, each as "
            '"Phase · Step title: what you will do, what it produces, who does it". Cover design, build, review and '
            "testing. Expand it and call submit_plan again."
        )
    run["plan_submitted"] = True

    md = [f"# {title}", "", summary.strip(), "", "## Steps"]
    md += [f"{i}. {s}" for i, s in enumerate(steps, 1)]
    if risks:
        md += ["", "## Risks and assumptions", *[f"- {r}" for r in risks]]
    if details.strip():
        md += ["", details.strip()]
    content = "\n".join(md)

    version = None
    if ARTIFACTS is not None and conv:
        art = await ARTIFACTS.scoped(conv).save("plan", content, title=f"Plan: {title}", kind="markdown")
        version = art.version
        if ctx:
            ctx.emit(
                {"artifact_id": "plan", "version": art.version, "title": art.title, "kind": "markdown", "language": "", "content": content},
                EventType.ARTIFACT_UPDATED if art.version > 1 else EventType.ARTIFACT_CREATED,
            )

    decision = await _ask(
        "plan",
        {"title": title, "summary": summary, "steps": steps, "risks": risks, "details": details, "plan_version": version},
    )
    if decision is None:
        logs.event(conv, "plan", "no decision", {"title": title}, level="warning")
        return "NOT APPROVED: the user did not respond. Do not build anything. Tell them the plan is waiting for approval."
    if decision.get("action") == "approve":
        run["plan_approved"] = True
        logs.event(conv, "plan", "approved", {"title": title, "version": version, "feedback": decision.get("feedback", "")})
        extra = f" The user added: {decision['feedback']}" if str(decision.get("feedback") or "").strip() else ""
        return f"PLAN APPROVED by the user.{extra} Start executing it now. Keep update_plan current as steps start and finish."
    feedback = str(decision.get("feedback") or "(no details given)")
    logs.event(conv, "plan", "changes requested", {"title": title, "feedback": feedback})
    return f"CHANGES REQUESTED by the user: {feedback}\nRevise the plan to address this and call submit_plan again. Do not build yet."


async def gate(tool_name: str, args: dict[str, Any]) -> bool:
    """AgentHooks.approve_tool: in plan mode nothing is built until the plan is approved."""
    run = team.RUN.get()
    if run.get("mode") == "plan" and not run.get("plan_approved"):
        # submit_plan writes the plan artifact itself, so every direct artifact write waits for approval.
        if tool_name in PLAN_BLOCKED:
            logs.event(run.get("conversation_id"), "plan", f"blocked {tool_name} before approval", {"artifact_id": args.get("artifact_id")})
            return False
    return True


@tool
async def list_artifacts() -> str:
    """List this conversation's artifacts (id, title, kind, latest version). Call it before creating an
    artifact so you UPDATE an existing one instead of making a duplicate."""
    conv = team.RUN.get().get("conversation_id")
    if ARTIFACTS is None or not conv:
        return "No artifacts."
    arts = await ARTIFACTS.scoped(conv).list_artifacts()
    if not arts:
        return "No artifacts yet."
    return "\n".join(f"- {a.id} | {a.title} | {a.kind}{('/' + a.language) if a.language else ''} | v{a.version}" for a in arts)
