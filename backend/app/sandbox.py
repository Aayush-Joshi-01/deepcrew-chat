"""Run code the assistant writes, locally, in a throwaway per-conversation workspace in the system temp folder.

Built on deepcrew's ``LocalSandbox`` (scratch folder, scrubbed environment, timeouts, output caps, process-tree
kill). **This is not a security boundary**: code can read and change anything your user account can, and reach
the network. So every run is shown to you first (Ask mode), risky commands always need a click, API keys are
never passed to the child process, and Off disables the lot.

Files the code produces (Word, Excel, PDF, PowerPoint, CSV, images, ...) are published with ``export_file`` as
versioned *file artifacts* you can preview and download.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import mimetypes
import os
import re
import shutil
import sys
import time
from pathlib import Path
from typing import Any

from deepcrew import EventType, Skill, get_tool_context, tool
from deepcrew.sandbox import LocalSandbox, SandboxManager
from deepcrew.sandbox.local import _PASSED_THROUGH
from deepcrew.sandbox.process import ProcessSpec

from app import guard, hitl, logs, team

import tempfile

WORK_ROOT = Path(tempfile.gettempdir()) / "deepcrew-work"
SKILLS_DIR = Path(__file__).resolve().parent.parent / "skills"
KIT_DIR = Path(__file__).resolve().parent.parent / "sandbox_lib"  # officekit: professional Word/Excel/PowerPoint styling
FILES_DIR: Path = Path("data/files")  # set by init()
MAX_EXPORT_BYTES = 25 * 1024 * 1024
MAX_TIMEOUT = 300
MAX_OUTPUT = 60_000
BLOCKED_EXPORT = {".exe", ".bat", ".cmd", ".ps1", ".sh", ".dll", ".msi", ".com", ".scr", ".vbs", ".jar"}

# Conversations where the user chose "Run & allow for this chat" (risky commands still ask). Resets on restart.
ALLOW: set[str] = set()


def _find_bash() -> str | None:
    if os.name != "nt":
        return shutil.which("bash") or shutil.which("sh")
    candidates = [
        Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Git" / "bin" / "bash.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "Git" / "bin" / "bash.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "Git" / "usr" / "bin" / "bash.exe",
    ]
    found = shutil.which("bash")
    # Avoid C:\Windows\System32\bash.exe, which launches WSL with a different filesystem.
    if found and "system32" not in found.lower():
        candidates.insert(0, Path(found))
    return next((str(p) for p in candidates if p.is_file()), None)


BASH = _find_bash()
SHELL_NAME = "bash (Git Bash)" if BASH and os.name == "nt" else ("bash" if BASH else "the Windows command shell (cmd)")


class WorkspaceSandbox(LocalSandbox):
    """LocalSandbox that reuses the backend's Python (python-docx, openpyxl, pandas ... are already installed)."""

    def __init__(self, root: Path, **kw: Any) -> None:
        super().__init__(allow_unsafe=True, root=root, **kw)
        self._runs = 0

    def _create(self) -> None:  # no per-conversation virtualenv
        self._given_root.mkdir(parents=True, exist_ok=True)  # type: ignore[union-attr]
        self.root = self._given_root.resolve()  # type: ignore[union-attr]
        (self.root / ".pylibs").mkdir(exist_ok=True)

    def _python(self) -> str:
        return sys.executable

    def _env(self) -> dict[str, str]:
        env = {k: os.environ[k] for k in _PASSED_THROUGH if k in os.environ}
        for proxy in ("HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy"):
            if proxy in os.environ:
                env[proxy] = os.environ[proxy]
        dirs = [str(Path(sys.executable).parent)]
        if BASH:
            dirs.append(str(Path(BASH).parent))
        env["PATH"] = os.pathsep.join([*dirs, env.get("PATH", "")])
        for name in ("HOME", "USERPROFILE", "TMP", "TEMP", "TMPDIR"):
            env[name] = str(self.root)
        env.update(
            PYTHONIOENCODING="utf-8",
            PYTHONUTF8="1",
            PYTHONDONTWRITEBYTECODE="1",
            MPLBACKEND="Agg",
            MPLCONFIGDIR=str(self.root / ".mpl"),
            PYTHONPATH=os.pathsep.join([str(self.root / ".pylibs"), str(KIT_DIR)]),
            **guard.runtime_env(self.root, guard.DISK_OK.get()),
        )
        return env

    async def _run_python(self, code: str, timeout: float, on_output: Any) -> Any:
        # Run from a real file so tracebacks show line numbers, under the runtime safety guard (an audit hook
        # installed before the script starts; the script cannot remove it).
        self._runs += 1
        script = self.root / ".runs" / f"run_{self._runs}.py"
        script.parent.mkdir(exist_ok=True)
        script.write_text(code, encoding="utf-8")
        spec = ProcessSpec(argv=[self._python(), "-u", "-X", "utf8", "-c", guard.GUARD_BOOT, str(script)])
        return await self._run(spec, timeout, on_output)

    async def _exec(self, command: str, timeout: float, on_output: Any) -> Any:
        spec = ProcessSpec(argv=[BASH, "-c", command]) if BASH else ProcessSpec(command_line=command)
        return await self._run(spec, timeout, on_output)

    async def _install(self, packages: list[str], on_output: Any) -> Any:
        # Into the workspace only, never into the app's own environment.
        argv = [self._python(), "-m", "pip", "install", "--no-input", "--disable-pip-version-check", "--target", str(self.root / ".pylibs"), *packages]
        return await self._run(ProcessSpec(argv=argv), 600, on_output)

    async def _list_files(self, path: str) -> list[str]:
        names = await super()._list_files(path)
        return [n for n in names if not n.startswith(".") and not n.startswith("__pycache__")]


MANAGER = SandboxManager(lambda: WorkspaceSandbox(workspace_for(team.RUN.get().get("conversation_id", "default")), max_output_chars=MAX_OUTPUT), idle_timeout=1800)


def workspace_for(conversation_id: str) -> Path:
    safe = re.sub(r"[^A-Za-z0-9_-]", "", conversation_id) or "default"
    return WORK_ROOT / safe


def init(data_dir: Path) -> None:
    global FILES_DIR
    FILES_DIR = data_dir / "files"
    FILES_DIR.mkdir(parents=True, exist_ok=True)
    WORK_ROOT.mkdir(parents=True, exist_ok=True)
    cutoff = time.time() - 7 * 86400  # tidy up old scratch workspaces
    for d in WORK_ROOT.iterdir():
        try:
            if d.is_dir() and d.stat().st_mtime < cutoff:
                shutil.rmtree(d, ignore_errors=True)
        except OSError:
            pass


async def cleanup(conversation_id: str) -> None:
    """Remove a conversation's workspace and its published files."""
    ALLOW.discard(conversation_id)
    await MANAGER.close(conversation_id)
    shutil.rmtree(workspace_for(conversation_id), ignore_errors=True)
    shutil.rmtree(FILES_DIR / re.sub(r"[^A-Za-z0-9_-]", "", conversation_id), ignore_errors=True)


# ---- risk detection ---------------------------------------------------------------------------------------
# A speed bump, not a sandbox: anything matching still needs your click, even in Auto mode.

_RISKY: list[tuple[str, str]] = [
    (r"\brm\s+(-[a-zA-Z]*[rf][a-zA-Z]*\s+)+(/|~|\$HOME|\*|\.\.|[A-Za-z]:)", "deletes files outside the workspace"),
    (r"\bsudo\b|\bsu\s+-", "runs with elevated privileges"),
    (r"\b(shutdown|reboot|halt|poweroff)\b", "shuts down the machine"),
    (r"\b(mkfs|fdisk|diskpart|dd\s+if=)", "touches disks"),
    (r"(curl|wget|iwr|Invoke-WebRequest)[^|\n]*\|\s*(sh|bash|zsh|python|iex|powershell)", "downloads and runs code"),
    (r"\bRemove-Item\b[^\n]*-Recurse|\bdel\s+/[sfq]|\brmdir\s+/s|\bformat\s+[A-Za-z]:", "deletes files recursively"),
    (r"\breg(\.exe)?\s+(add|delete|import)|\bschtasks\b|\bcrontab\b|\bsetx?\s", "changes system settings"),
    (r"\bnet\s+(user|localgroup)|\bnetsh\b|\bicacls\b|\bchmod\s+-R\s+7", "changes users, permissions or the network setup"),
    (r"shutil\.rmtree\(\s*['\"]?(/|~|[A-Za-z]:|\.\.)|os\.removedirs|os\.system\(|subprocess[^\n]*(rm|del|rmdir|format)\b", "may delete outside the workspace or shell out"),
    (r"open\(\s*r?['\"](/|[A-Za-z]:\\|~)[^'\"]*['\"]\s*,\s*['\"][wax]", "writes a file outside the workspace"),
    (r"\.env\b|id_rsa|\.ssh|\.aws|credentials|\.npmrc|\.pypirc|Login Data|Cookies", "reads files that commonly hold secrets"),
    (r"\bkeyring\b|\bgetpass\b|os\.environ\b", "inspects environment or secrets"),
]


def risk_reasons(text: str) -> list[str]:
    return sorted({why for pat, why in _RISKY if re.search(pat, text, re.IGNORECASE)})


# ---- the tools --------------------------------------------------------------------------------------------

def _mode() -> str:
    return team.RUN.get().get("exec", "ask")


def _conv() -> str:
    return team.RUN.get().get("conversation_id", "default")


_OFF = (
    "Code execution is turned off. Tell the user to switch the Code control in the message box to Ask or Auto, "
    "then try again. Do not retry until they do."
)


def _emit(payload: dict[str, Any]) -> None:
    ctx = get_tool_context()
    if ctx:
        ctx.emit(payload)


async def _approve(kind: str, label: str, body: str, timeout: int, always_ask: list[str] | None = None) -> str | None:
    """Returns None when allowed, else the message to give the model."""
    guard.DISK_OK.set(False)
    cid = _conv()
    if _mode() == "auto":
        # The user chose Auto: run everything the safety policy does not block, including work on the extra drive.
        guard.DISK_OK.set(kind == "python")
        return None
    risky = (always_ask or []) + risk_reasons(body)
    needs = bool(risky) or cid not in ALLOW
    if not needs:
        return None
    decision = await hitl._ask("exec", {"kind": kind, "label": label, "code": body, "risky": risky, "timeout": timeout, "shell": SHELL_NAME, "disk": guard.EXTRA_ROOT if kind == "python" else None})
    if decision is None:
        return "The user did not respond, so nothing was run."
    if decision.get("action") != "approve":
        logs.event(cid, "exec", f"declined {kind}", {"label": label})
        return "The user declined to run this. Do not try the same thing again; ask what they would like instead."
    guard.DISK_OK.set(kind == "python")
    if decision.get("remember") and not risky:
        ALLOW.add(cid)
        logs.event(cid, "exec", "auto-allowed for this chat")
    return None



def _blocked(kind: str, verdict: guard.Verdict, what: str) -> str:
    """Refuse without asking: the policy says this must never run."""
    cid = _conv()
    logs.event(cid, "exec", f"BLOCKED {kind}", {"reasons": verdict.block, "what": what[:300]}, "warning")
    _emit({"exec": "blocked", "kind": kind, "reasons": verdict.block})
    return (
        "BLOCKED by the safety policy; nothing was run and the user was not asked. Reasons: "
        + "; ".join(verdict.block)
        + ". Do not try to get around this with a different trick. Use a permitted approach (run_python for files and data, "
        "run_shell only for simple utilities inside the workspace, nothing that touches other folders, other programs or "
        "local/private network addresses), or explain to the user why this cannot be done."
    )


def _scan(root: Path, limit: int = 40) -> str:
    rows = []
    for p in sorted(root.rglob("*")):
        rel = p.relative_to(root)
        if p.is_file() and not any(part.startswith(".") or part == "__pycache__" for part in rel.parts):
            rows.append(f"{rel.as_posix()} ({p.stat().st_size / 1024:.1f} KB)")
    if not rows:
        return "Workspace files: (none)"
    more = f" … +{len(rows) - limit} more" if len(rows) > limit else ""
    return "Workspace files: " + ", ".join(rows[:limit]) + more


async def _run(kind: str, label: str, body: str, timeout: int, runner: Any) -> str:
    cid = _conv()
    t0 = time.time()
    _emit({"exec": "start", "kind": kind, "label": label})
    logs.event(cid, "exec", f"{kind} started", {"label": label[:200], "timeout": timeout})

    def on_output(stream: str, text: str) -> None:
        _emit({"exec": "output", "stream": stream, "chunk": text})

    async with MANAGER.use(cid) as sandbox:
        result = await runner(sandbox, on_output)
        files = _scan(sandbox.root)  # type: ignore[attr-defined]
    ms = int((time.time() - t0) * 1000)
    _emit({"exec": "exit", "exit_code": result.exit_code, "timed_out": result.timed_out, "duration_ms": ms})
    logs.event(cid, "exec", f"{kind} exit {result.exit_code}{' (timed out)' if result.timed_out else ''}", {"ms": ms}, "info" if result.ok else "warning")
    return f"{result.render()}\n\n{files}"


def _clamp(t: int) -> int:
    return max(1, min(int(t), MAX_TIMEOUT))


@tool(
    description=(
        "Run Python code on the user's computer in a private temp workspace (the current directory) and return its output. "
        "Installed: python-docx, openpyxl, xlsxwriter, pandas, matplotlib, requests, httpx, beautifulsoup4, lxml, reportlab, "
        "python-pptx, pypdf, resvg-py, and officekit (professional themes plus SVG diagrams for pptx/docx/xlsx: read the skill). Save every file you create in the current directory, print what you need to see, then call "
        "export_file to hand a result to the user. The user approves each run unless they chose Auto. Network access works "
        "(public APIs, scraping). Secrets are not available. Default timeout 60s. SAFETY: the code runs under a guard: it cannot read or "
        "write outside the workspace (except: in a run the user approves, you may READ, CREATE and COPY files on D:\\\\ using literal D:\\\\ paths; "
        "never overwrite, move or delete there, so pick new file names), delete or move existing files (create and copy only), start other programs (no subprocess/os.system; use run_shell), use ctypes, eval/exec, or call "
        "localhost or private network addresses. Blocked code is refused without asking the user."
    )
)
async def run_python(code: str, timeout: int = 60) -> str:
    if _mode() == "off":
        return _OFF
    t = _clamp(timeout)
    verdict = guard.check_python(code, workspace_for(_conv()).resolve())
    if verdict.blocked:
        return _blocked("python", verdict, code)
    blocked = await _approve("python", "Python", code, t, always_ask=verdict.confirm)
    if blocked:
        return blocked
    return await _run("python", "Python script", code, t, lambda sb, out: sb.run_python(code, timeout=t, on_output=out))


@tool(
    description=(
        f"Run a shell command (sh/bash syntax; this machine uses {SHELL_NAME}) in the private temp workspace and return its output. "
        "Good for quick file operations, curl, zip/unzip, git clone of small repos, running a script you wrote. "
        "Only simple utilities are allowed (ls cat head tail wc grep sort uniq cut tr find cp mkdir touch tee zip unzip tar jq curl wget git-clone ...); "
        "deleting, moving and renaming files are refused (copy instead); "
        "no python/pip/bash/sudo/xargs, no command substitution, and only relative paths inside the workspace. Anything else is refused without "
        "asking the user: use run_python. The user approves each run unless they chose Auto. Default timeout 60s."
    )
)
async def run_shell(command: str, timeout: int = 60) -> str:
    if _mode() == "off":
        return _OFF
    t = _clamp(timeout)
    if not BASH:
        return "No POSIX shell is available on this machine, so run_shell is disabled. Use run_python instead."
    verdict = guard.check_shell(command)
    if verdict.blocked:
        return _blocked("shell", verdict, command)
    blocked = await _approve("shell", SHELL_NAME, command, t, always_ask=verdict.confirm)
    if blocked:
        return blocked
    return await _run("shell", command, command, t, lambda sb, out: sb.exec(command, timeout=t, on_output=out))


@tool
async def install_packages(packages: list[str]) -> str:
    """Install extra Python packages (pip) into the private workspace only, e.g. ["seaborn"]. Needs the user's approval unless they chose Auto. Check the already-installed list in run_python's description first."""
    if _mode() == "off":
        return _OFF
    if not packages or any(not re.fullmatch(r"[A-Za-z0-9_.\-\[\]]+([<>=!~]=?[A-Za-z0-9_.*]+)?", p.strip()) for p in packages):
        return "Give plain package names or version specifiers, for example ['seaborn', 'pillow>=10']."
    label = "pip install " + " ".join(packages)
    blocked = await _approve("install", label, label, 600, always_ask=["installs packages from the internet"])
    if blocked:
        return blocked
    return await _run("install", label, label, 600, lambda sb, out: sb.install(packages, on_output=out))


@tool
async def write_file(path: str, content: str) -> str:
    """Create or replace a TEXT file (script, CSV, JSON, Markdown, HTML) in the workspace. path is relative to the
    workspace. For Word/Excel/PDF/PowerPoint write Python code with run_python instead."""
    if _mode() == "off":
        return _OFF
    async with MANAGER.use(_conv()) as sb:
        await sb.write_file(path, content)
    return f"Wrote {len(content)} characters to {path}."


@tool
async def read_file(path: str) -> str:
    """Read a text file from the workspace (relative path)."""
    if _mode() == "off":
        return _OFF
    async with MANAGER.use(_conv()) as sb:
        return (await sb.read_file(path))[:60000]


@tool
async def list_files() -> str:
    """List the files currently in the workspace, with sizes."""
    if _mode() == "off":
        return _OFF
    async with MANAGER.use(_conv()) as sb:
        return _scan(sb.root)  # type: ignore[attr-defined]


def _slug(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return (s or "file")[:60]


@tool
async def export_file(path: str, title: str = "", artifact_id: str = "") -> str:
    """Publish a finished file from the workspace to the user as a downloadable, previewable artifact (docx, xlsx, pdf,
    pptx, csv, png, txt ...). Re-exporting to the same artifact_id adds a new version instead of a new file: use that when
    you revise a document. Call it once the file is verified."""
    cid = _conv()
    root = workspace_for(cid).resolve()
    target = (root / path).resolve()
    if not target.is_relative_to(root) or not target.is_file():
        return f"No file {path!r} in the workspace. Use list_files to see what exists."
    if target.suffix.lower() in BLOCKED_EXPORT:
        return "Executable and script files are not published. Export documents, data or images."
    size = target.stat().st_size
    if size == 0 or size > MAX_EXPORT_BYTES:
        return f"The file is {size} bytes; it must be between 1 byte and {MAX_EXPORT_BYTES // (1024 * 1024)} MB."

    store = hitl.ARTIFACTS.scoped(cid)
    aid = _slug(artifact_id or target.stem)
    prev = await store.get(aid)
    if prev is not None and prev.kind != "file":
        return f"The id {aid!r} is already used by a {prev.kind} artifact. Pass a different artifact_id."
    version = (prev.version + 1) if prev else 1
    rel = f"{aid}/v{version}/{target.name}"
    dest = FILES_DIR / re.sub(r"[^A-Za-z0-9_-]", "", cid) / rel
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(target, dest)
    meta = {
        "filename": target.name,
        "size": size,
        "mime": mimetypes.guess_type(target.name)[0] or "application/octet-stream",
        "sha256": hashlib.sha256(dest.read_bytes()).hexdigest()[:16],
        "path": rel,
    }
    content = json.dumps(meta)
    art = await store.save(aid, content, title=title or target.name, kind="file", language=target.suffix.lstrip(".").lower())
    ctx = get_tool_context()
    if ctx:
        ctx.emit(
            {"artifact_id": aid, "version": art.version, "title": art.title, "kind": "file", "language": art.language, "content": content},
            EventType.ARTIFACT_UPDATED if art.version > 1 else EventType.ARTIFACT_CREATED,
        )
    logs.event(cid, "artifact", f"{aid} v{art.version} file published", {"file": target.name, "bytes": size})
    return f"Published {target.name} ({size / 1024:.1f} KB) as artifact '{aid}' v{art.version}. The user can preview and download it in the canvas."


# ---- deepcrew Skills: how-to guides the model reads before it writes code ------------------------------------

SKILL_INFO: dict[str, str] = {
    "docx": "Create or edit Word documents (.docx) with python-docx: reports, letters, contracts, resumes, memos.",
    "xlsx": "Create or edit Excel workbooks (.xlsx) with openpyxl: tables, formulas, formatting, charts, multiple sheets.",
    "pdf": "Create PDFs with reportlab, and read, merge, split or extract text from PDFs with pypdf.",
    "pptx": "Create PowerPoint decks (.pptx) with python-pptx: slides, text, images, tables, charts.",
    "web-scraping": "Fetch and extract data from web pages politely with requests + BeautifulSoup, and save it as CSV/JSON.",
    "api-requests": "Call HTTP/REST APIs from code: auth, pagination, retries, error handling, saving results.",
    "data-analysis": "Analyse data with pandas and draw charts with matplotlib; export tables and PNG charts.",
}


class GuideSkill(Skill):
    """A deepcrew Skill whose result is a short how-to guide. The model reads it, then writes and runs code."""

    parameters = {
        "type": "object",
        "properties": {"focus": {"type": "string", "description": "What you are about to build (optional)"}},
    }

    def __init__(self, key: str) -> None:
        self.key = key
        self.name = "skill_" + key.replace("-", "_")
        self.description = f"READ FIRST. {SKILL_INFO[key]} Returns a how-to guide with a code recipe, pitfalls and a verification checklist."

    async def execute(self, **_: Any) -> str:
        path = SKILLS_DIR / self.key / "SKILL.md"
        logs.event(team.RUN.get().get("conversation_id"), "skill", f"read {self.key}")
        return path.read_text(encoding="utf-8") if path.is_file() else f"No guide for {self.key}."


def guide_skills() -> list[Skill]:
    return [GuideSkill(k) for k in SKILL_INFO if (SKILLS_DIR / k / "SKILL.md").is_file()]


def catalog() -> str:
    return "\n".join(f"- skill_{k.replace('-', '_')}: {v}" for k, v in SKILL_INFO.items())


EXEC_TOOLS = [run_python, run_shell, install_packages, write_file, read_file, list_files, export_file]
EXEC_TOOL_NAMES = {"run_python", "run_shell", "install_packages", "write_file", "export_file"}

_ = asyncio  # keep the import for type checkers that look for async helpers
