"""Read-only access to code on the extra drive (default D:\\), so plans rest on the real files.

Nothing here writes, so it also works in plan mode. The same protections as code execution apply: secret files and
this app's own folder are never read. Code control: Off disables it, Ask approves once per top folder per chat,
Auto just reads.
"""
from __future__ import annotations

import fnmatch
import os
import re
from pathlib import Path

from deepcrew import tool

from app import guard, hitl, logs, team

SKIP_DIRS = {"node_modules", ".git", ".venv", "venv", "__pycache__", ".next", "dist", "build", "target", "bin", "obj", "coverage", "$recycle.bin"}
MAX_CHARS = 80_000
MAX_FILE_BYTES = 2_000_000

# (conversation id, top folder) pairs the user approved in Ask mode. Resets on restart.
_ALLOWED: set[tuple[str, str]] = set()


def _resolve(path: str) -> Path:
    """The real path, if it may be read. Raises ValueError with the reason otherwise."""
    if not guard.EXTRA_ROOT:
        raise ValueError("Reading files is turned off (EXTRA_WRITE_ROOT is empty).")
    root = Path(guard.EXTRA_ROOT).resolve()
    target = Path(path if Path(path).is_absolute() else root / path).resolve()
    if not target.is_relative_to(root):
        raise ValueError(f"Only paths under {guard.EXTRA_ROOT} can be read.")
    if target.is_relative_to(guard.APP_DIR.parent) or guard.SECRET_NAMES.search(str(target)):
        raise ValueError("That file or folder is protected.")
    return target


async def _permit(target: Path) -> str | None:
    """None when reading is allowed, else the message for the model."""
    run = team.RUN.get()
    mode, cid = run.get("exec", "ask"), run.get("conversation_id", "")
    if mode == "off":
        return "Code access is turned off. Ask the user to switch the Code control to Ask or Auto."
    root = Path(guard.EXTRA_ROOT).resolve()
    parts = target.relative_to(root).parts
    top = str(root / parts[0]) if parts else str(root)
    if mode == "auto" or (cid, top) in _ALLOWED:
        return None
    decision = await hitl._ask("exec", {"kind": "read", "label": "Read files", "code": f"Read files under {top}\n(read-only; their contents are sent to the model)", "risky": [], "timeout": 0, "shell": "read-only", "disk": None})
    if decision is None or decision.get("action") != "approve":
        return "The user did not allow reading those files."
    _ALLOWED.add((cid, top))
    return None


def _walk(folder: Path):
    for base, dirs, files in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if d.lower() not in SKIP_DIRS and not guard.SECRET_NAMES.search(d))
        for name in sorted(files):
            p = Path(base) / name
            if not guard.SECRET_NAMES.search(name) and not p.resolve().is_relative_to(guard.APP_DIR.parent):
                yield p


async def _open(path: str) -> tuple[Path | None, str | None]:
    try:
        target = _resolve(path)
    except (ValueError, OSError) as exc:
        return None, str(exc)
    return target, await _permit(target)


@tool
async def list_dir(path: str, depth: int = 3) -> str:
    """List a folder on the user's D: drive as a tree (dependency and build folders are skipped). Use it first to learn
    a project's layout before planning changes."""
    target, error = await _open(path)
    if error or target is None:
        return error or "Not readable."
    if not target.is_dir():
        return f"{path} is not a folder."
    rows: list[str] = []
    for p in _walk(target):
        rel = p.relative_to(target)
        if len(rel.parts) > max(1, min(depth, 8)):
            continue
        rows.append(f"{rel.as_posix()}  ({p.stat().st_size / 1024:.1f} KB)")
        if len(rows) >= 600:
            rows.append("… more files; list a subfolder")
            break
    logs.event(team.RUN.get().get("conversation_id"), "read", f"listed {target}", {"files": len(rows)})
    return f"{target}\n" + ("\n".join(rows) or "(empty)")


@tool
async def read_code(path: str, start_line: int = 1, max_lines: int = 1500) -> str:
    """Read a text/source file on the user's D: drive with line numbers. Read whole files that matter before writing a
    plan; page through long ones with start_line."""
    target, error = await _open(path)
    if error or target is None:
        return error or "Not readable."
    if not target.is_file():
        return f"{path} is not a file."
    if target.stat().st_size > MAX_FILE_BYTES:
        return "That file is too large to read."
    data = target.read_bytes()
    if b"\0" in data[:4000]:
        return "That looks like a binary file."
    lines = data.decode("utf-8", errors="replace").splitlines()
    start = max(1, start_line)
    out, size = [], 0
    for n in range(start, min(len(lines), start - 1 + max(1, min(max_lines, 4000))) + 1):
        row = f"{n}\t{lines[n - 1]}"
        size += len(row) + 1
        if size > MAX_CHARS:
            break
        out.append(row)
    end = start + len(out) - 1
    logs.event(team.RUN.get().get("conversation_id"), "read", f"read {target}", {"lines": len(out)})
    more = f"\n… lines {end + 1}-{len(lines)} not shown; call again with start_line={end + 1}" if end < len(lines) else ""
    return f"{target} (lines {start}-{end} of {len(lines)})\n" + "\n".join(out) + more


@tool
async def search_code(path: str, pattern: str, files: str = "*") -> str:
    """Search file contents under a folder on the D: drive with a regular expression. `files` is a filename glob such as
    "*.py" or "*.tsx". Returns path:line: text."""
    target, error = await _open(path)
    if error or target is None:
        return error or "Not readable."
    try:
        rx = re.compile(pattern, re.IGNORECASE)
    except re.error as exc:
        return f"Bad pattern: {exc}"
    hits: list[str] = []
    for p in _walk(target) if target.is_dir() else [target]:
        if not fnmatch.fnmatch(p.name, files) or p.stat().st_size > MAX_FILE_BYTES:
            continue
        data = p.read_bytes()
        if b"\0" in data[:4000]:
            continue
        for n, line in enumerate(data.decode("utf-8", errors="replace").splitlines(), 1):
            if rx.search(line):
                hits.append(f"{p}:{n}: {line.strip()[:200]}")
                if len(hits) >= 200:
                    break
        if len(hits) >= 200:
            break
    logs.event(team.RUN.get().get("conversation_id"), "read", f"searched {target}", {"pattern": pattern, "hits": len(hits)})
    return "\n".join(hits) or "No matches."


TOOLS = [list_dir, read_code, search_code]
