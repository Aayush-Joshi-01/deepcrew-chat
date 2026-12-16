"""LLM-graded evaluation of answers (deepcrew's Verifier) and the refine loop built on it."""
from __future__ import annotations

import json
import sqlite3
import time
from typing import Any

from deepcrew.llm_call import ask_once, parse_json_object

from app import logs

JUDGE_SYSTEM = """You are an adversarial reviewer grading an AI assistant's answer. You are hard to impress: your job is to
find what is wrong, missing or unverifiable, not to be encouraging.

Procedure:
1. List every EXPLICIT requirement in the user's request (counts, exact lengths, formats, required elements,
   scope, tone, language, "do not" rules). If there are none, list the implicit goals (what a careful expert
   would deliver).
2. Check each requirement against the answer LITERALLY. Count items, words and sentences yourself; do not
   estimate or assume. A requirement is met only if you can point to evidence.
3. Score four criteria from 0 to 10:
   - instruction_following: every requirement met exactly. Any unmet requirement caps this at 5.
   - correctness: facts, logic, code and math are right. Invented citations, studies, quotes or numbers that
     cannot be verified cap this at 5.
   - completeness: nothing important is missing; edge cases and caveats a careful expert would mention.
   - clarity: well organised, no padding, no hedging, right level of detail.
Calibration: 10 = nothing at all to improve (almost never); 8 = good with a minor flaw; 6 = acceptable but
with notable gaps; 4 or below = fails a requirement or is mostly wrong. A typical decent answer earns 6-8.
Always give at least one concrete improvement unless every requirement is verifiably met and nothing can be
better.

Reply with ONLY this JSON:
{"requirements": [{"req": "<short>", "met": true|false, "evidence": "<what you counted or saw>"}],
 "scores": {"instruction_following": 0-10, "correctness": 0-10, "completeness": 0-10, "clarity": 0-10},
 "issues": ["<specific, actionable problem>", ...],
 "suggestion": "<the single most valuable concrete change>"}"""

WEIGHTS = {"instruction_following": 0.35, "correctness": 0.30, "completeness": 0.20, "clarity": 0.15}
UNMET_CAP = 0.6  # an unmet explicit requirement can never pass a normal threshold


def _num(v: Any) -> float:
    try:
        return max(0.0, min(10.0, float(v)))
    except (TypeError, ValueError):
        return 5.0


AUTO_PREFIX = "↻ Auto-refine:"
PLAN_PREFIX = "↻ Plan mode:"


def init() -> None:
    with sqlite3.connect(logs.db_path()) as db:
        db.execute(
            """CREATE TABLE IF NOT EXISTS evals(
                 id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT, message_id TEXT, iteration INTEGER,
                 score REAL, threshold REAL, converged INTEGER, issues TEXT, suggestion TEXT, model TEXT, ts REAL)"""
        )
        db.execute("CREATE INDEX IF NOT EXISTS evals_conv ON evals(conversation_id)")
        cols = {r[1] for r in db.execute("PRAGMA table_info(evals)")}
        if "extra" not in cols:  # criteria and per-requirement evidence from the strict judge
            db.execute("ALTER TABLE evals ADD COLUMN extra TEXT")


async def evaluate(query: str, answer: str, model: str, threshold: float) -> dict[str, Any]:
    """Grade an answer strictly. The score is computed here from per-criterion marks, not taken on trust."""
    prompt = f"User's request:\n{query}\n\nAssistant's answer to grade:\n{answer}"
    raw = ""
    try:
        raw = await ask_once(model, prompt, system=JUDGE_SYSTEM, response_format={"type": "json_object"}, reasoning_effort="medium", timeout=90)
    except Exception as exc:  # the judge failing must not break a run
        logs.event(None, "eval", f"judge call failed: {exc}", level="warning")
    data = parse_json_object(raw) or {}

    scores = data.get("scores") if isinstance(data.get("scores"), dict) else {}
    marks = {k: _num(scores.get(k, 5)) for k in WEIGHTS}
    score = sum(marks[k] * w for k, w in WEIGHTS.items()) / 10.0

    issues = [str(i) for i in data.get("issues", []) if str(i).strip()] if isinstance(data.get("issues"), list) else []
    reqs = data.get("requirements") if isinstance(data.get("requirements"), list) else []
    unmet = [r for r in reqs if isinstance(r, dict) and r.get("met") is False]
    for r in unmet:
        line = f"Unmet requirement: {r.get('req', '?')} ({r.get('evidence', 'no evidence given')})"
        if line not in issues:
            issues.insert(0, line)
    if unmet:
        score = min(score, UNMET_CAP)
    if not raw or not data:
        # No usable grade: do not pretend the answer passed.
        score, issues = 0.5, issues or ["The judge returned no usable grade, so this answer is not verified."]

    score = round(score, 3)
    return {
        "score": score,
        "issues": issues,
        "suggestion": str(data.get("suggestion") or ""),
        "converged": score >= threshold,
        "threshold": threshold,
        "model": model,
        "criteria": {k: round(v, 1) for k, v in marks.items()},
        "requirements": [
            {"req": str(r.get("req", "")), "met": bool(r.get("met")), "evidence": str(r.get("evidence", ""))[:200]}
            for r in reqs[:12]
            if isinstance(r, dict)
        ],
    }


def save(conversation_id: str, message_id: str | None, iteration: int, fb: dict[str, Any]) -> None:
    with sqlite3.connect(logs.db_path()) as db:
        db.execute(
            "INSERT INTO evals(conversation_id, message_id, iteration, score, threshold, converged, issues, suggestion, model, ts, extra) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (conversation_id, message_id, iteration, fb["score"], fb["threshold"], int(fb["converged"]), json.dumps(fb["issues"]), fb["suggestion"], fb["model"], time.time(), json.dumps({"criteria": fb.get("criteria", {}), "requirements": fb.get("requirements", [])})),
        )
    logs.event(conversation_id, "eval", f"score {fb['score']:.2f} (threshold {fb['threshold']:.2f})", {"iteration": iteration, "converged": fb["converged"], "issues": fb["issues"]})


def for_conversation(conversation_id: str) -> dict[str, dict[str, Any]]:
    """Latest evaluation per assistant message id."""
    with sqlite3.connect(logs.db_path()) as db:
        rows = db.execute(
            "SELECT message_id, iteration, score, threshold, converged, issues, suggestion, model, extra FROM evals WHERE conversation_id=? ORDER BY id",
            (conversation_id,),
        ).fetchall()
    out: dict[str, dict[str, Any]] = {}
    for mid, it, score, thr, conv, issues, sug, model, extra in rows:
        if mid:
            more = json.loads(extra) if extra else {}
            out[mid] = {"iteration": it, "score": score, "threshold": thr, "converged": bool(conv), "issues": json.loads(issues or "[]"), "suggestion": sug, "model": model, "criteria": more.get("criteria", {}), "requirements": more.get("requirements", [])}
    return out
