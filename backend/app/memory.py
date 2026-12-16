"""Long-term memory the agent recalls on every run and the user can inspect and edit."""
from __future__ import annotations

import re
import sqlite3
import time
import uuid
from pathlib import Path
from typing import Any

from deepcrew import tool
from deepcrew.memory.base import MemoryProvider

from app import logs, team

_WORD = re.compile(r"[a-z0-9]{3,}")
PREFIX = "mem:"


class UserMemory(MemoryProvider):
    """Deliberate memories only.

    deepcrew auto-stores raw tool output under ``tool:...`` keys when a memory provider is set; those are
    ignored here (they would flood the recall with noise). Only ``mem:`` keys, written by the user or the
    ``remember`` tool, are kept.
    """

    def __init__(self, path: Path) -> None:
        self._path = path
        with sqlite3.connect(path) as db:
            db.execute("CREATE TABLE IF NOT EXISTS memories(key TEXT PRIMARY KEY, value TEXT, created REAL, source TEXT)")

    # -- MemoryProvider ----------------------------------------------------
    async def store(self, key: str, value: str) -> None:
        if not key.startswith(PREFIX):
            return
        with sqlite3.connect(self._path) as db:
            db.execute("INSERT OR REPLACE INTO memories(key, value, created, source) VALUES (?,?,?,COALESCE((SELECT source FROM memories WHERE key=?),'agent'))", (key, value, time.time(), key))

    async def retrieve(self, key: str) -> str | None:
        with sqlite3.connect(self._path) as db:
            row = db.execute("SELECT value FROM memories WHERE key=?", (key,)).fetchone()
        return row[0] if row else None

    async def search(self, query: str, top_k: int = 5) -> list[tuple[str, str]]:
        rows = self.all()
        if len(rows) <= 10:  # a small personal memory is always worth showing
            return [(r["id"], r["text"]) for r in rows]
        words = set(_WORD.findall(query.lower()))
        scored = sorted(rows, key=lambda r: -len(words & set(_WORD.findall(r["text"].lower()))))
        return [(r["id"], r["text"]) for r in scored[:top_k]]

    async def clear(self) -> None:
        with sqlite3.connect(self._path) as db:
            db.execute("DELETE FROM memories")

    # -- extras for the API and tools --------------------------------------
    def all(self) -> list[dict[str, Any]]:
        with sqlite3.connect(self._path) as db:
            rows = db.execute("SELECT key, value, created, source FROM memories ORDER BY created DESC").fetchall()
        return [{"id": k, "text": v, "created": c, "source": s} for k, v, c, s in rows]

    def add(self, text: str, source: str = "user") -> dict[str, Any]:
        key = f"{PREFIX}{uuid.uuid4().hex[:8]}"
        with sqlite3.connect(self._path) as db:
            db.execute("INSERT INTO memories(key, value, created, source) VALUES (?,?,?,?)", (key, text.strip()[:500], time.time(), source))
        return {"id": key, "text": text.strip()[:500], "created": time.time(), "source": source}

    def delete(self, key: str) -> bool:
        with sqlite3.connect(self._path) as db:
            return db.execute("DELETE FROM memories WHERE key=?", (key,)).rowcount > 0


MEMORY: UserMemory | None = None


def init(data_dir: Path) -> UserMemory:
    global MEMORY
    MEMORY = UserMemory(data_dir / "memory.db")
    return MEMORY


@tool
async def remember(fact: str) -> str:
    """Save one durable fact about the user or their preferences so you recall it in future chats
    (e.g. their stack, name, tone preferences). Only when the user states it or asks you to remember.
    Never store secrets, passwords or keys. One short sentence."""
    assert MEMORY is not None
    item = MEMORY.add(fact, source="agent")
    logs.event(team.RUN.get().get("conversation_id"), "memory", "remembered", {"id": item["id"], "text": item["text"]})
    return f"Remembered ({item['id']}): {item['text']}"


@tool
async def forget(memory_id: str) -> str:
    """Delete a memory by its id (shown as [Memory] mem:xxxxxxxx in your context)."""
    assert MEMORY is not None
    ok = MEMORY.delete(memory_id)
    logs.event(team.RUN.get().get("conversation_id"), "memory", "forgot" if ok else "forget-miss", {"id": memory_id})
    return "Forgotten." if ok else "No memory with that id."
