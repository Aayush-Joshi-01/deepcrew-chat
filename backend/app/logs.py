"""Structured activity log (SQLite) plus a rotating text log file."""
from __future__ import annotations

import json
import logging
import logging.handlers
import sqlite3
import time
from pathlib import Path
from typing import Any

_DB: Path | None = None
log = logging.getLogger("crew")


def init(data_dir: Path) -> Path:
    """Create tables and wire the text log. Returns the shared app database path."""
    global _DB
    _DB = data_dir / "app.db"
    with sqlite3.connect(_DB) as db:
        db.execute(
            """CREATE TABLE IF NOT EXISTS log(
                 id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, conversation_id TEXT,
                 level TEXT, kind TEXT, message TEXT, data TEXT)"""
        )
        db.execute("CREATE INDEX IF NOT EXISTS log_conv ON log(conversation_id, id)")
    if not log.handlers:
        log.setLevel(logging.INFO)
        handler = logging.handlers.RotatingFileHandler(data_dir / "app.log", maxBytes=2_000_000, backupCount=3, encoding="utf-8")
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        log.addHandler(handler)
    return _DB


def db_path() -> Path:
    assert _DB is not None, "logs.init() has not run"
    return _DB


def event(conversation_id: str | None, kind: str, message: str, data: dict[str, Any] | None = None, level: str = "info") -> None:
    """Record one thing that happened. Never raises: logging must not break a run."""
    try:
        log.log(getattr(logging, level.upper(), logging.INFO), "[%s] %s %s %s", (conversation_id or "-")[:8], kind, message, json.dumps(data or {}, default=str)[:400])
        if _DB is None:
            return
        with sqlite3.connect(_DB) as db:
            db.execute(
                "INSERT INTO log(ts, conversation_id, level, kind, message, data) VALUES (?,?,?,?,?,?)",
                (time.time(), conversation_id, level, kind, message[:500], json.dumps(data or {}, default=str)[:4000]),
            )
    except Exception:  # pragma: no cover - logging is best effort
        pass


def last_request_tokens(conversation_id: str) -> int:
    """Input size of the most recent single model call: how full the context window really is."""
    if _DB is None:
        return 0
    with sqlite3.connect(_DB) as db:
        row = db.execute("SELECT message FROM log WHERE conversation_id=? AND kind='usage' ORDER BY id DESC LIMIT 1", (conversation_id,)).fetchone()
    parts = row[0].split() if row else []
    return int(parts[1]) if len(parts) > 2 and parts[1].isdigit() else 0


def read(conversation_id: str | None = None, kind: str | None = None, limit: int = 300) -> list[dict[str, Any]]:
    if _DB is None:
        return []
    sql = "SELECT id, ts, conversation_id, level, kind, message, data FROM log"
    where, args = [], []
    if conversation_id:
        where.append("conversation_id=?")
        args.append(conversation_id)
    if kind:
        where.append("kind=?")
        args.append(kind)
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += " ORDER BY id DESC LIMIT ?"
    args.append(min(limit, 1000))
    with sqlite3.connect(_DB) as db:
        rows = db.execute(sql, args).fetchall()
    return [
        {"id": i, "ts": ts, "conversation_id": c, "level": lv, "kind": k, "message": m, "data": json.loads(d or "{}")}
        for i, ts, c, lv, k, m, d in reversed(rows)
    ]
