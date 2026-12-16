"""Safety policy for code the assistant wants to run on this machine.

Three tiers, applied in order:

* BLOCK   – never runs and you are not even asked. Deleting or moving files (creating and copying are fine), destructive, system-wide, credential-reading, process-spawning
            from Python, anything outside the workspace, and any request to localhost / private networks (so
            generated code cannot call this app's own API or cloud metadata endpoints).
* CONFIRM – legitimate but with side effects (pip installs, outbound POST/PUT/DELETE). Always asks, even in Auto.
* OK      – runs (after your approval in Ask mode).

Python is checked twice: statically (AST) before it starts, and at runtime by an audit hook inside the child
process, which code cannot remove and which also catches obfuscated attempts. Shell commands are checked against
an allowlist of safe utilities. This is defence in depth, not an OS-level sandbox: for untrusted code use Docker.
"""
from __future__ import annotations

import ast
import ipaddress
import os
import re
import shlex
import socket
import sys
from contextvars import ContextVar
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

APP_DIR = Path(__file__).resolve().parent.parent  # backend/: holds .env, data/, the venv

# A drive where approved Python runs may also CREATE and COPY files (never overwrite, move or delete existing ones).
EXTRA_ROOT = os.environ.get("EXTRA_WRITE_ROOT", "D:\\")
# Set for a single run, only when the user clicked approve for it.
DISK_OK: ContextVar[bool] = ContextVar("disk_ok", default=False)
SECRET_NAMES = re.compile(r"(^|[\\/])(\.env[^\\/]*|\.ssh|\.aws|\.git|\.gnupg|\.netrc|\.npmrc|\.pypirc|\.git-credentials|id_rsa[^\\/]*|id_ed25519[^\\/]*|[^\\/]*\.(pem|pfx|key|kdbx))($|[\\/])", re.IGNORECASE)


def on_extra_drive(value: str) -> bool:
    return bool(EXTRA_ROOT) and value.strip().lower().replace("/", "\\").startswith(EXTRA_ROOT.lower().replace("/", "\\"))


@dataclass
class Verdict:
    block: list[str] = field(default_factory=list)
    confirm: list[str] = field(default_factory=list)

    @property
    def blocked(self) -> bool:
        return bool(self.block)


# ---------------------------------------------------------------------------------------------------------
# Networks
# ---------------------------------------------------------------------------------------------------------

def _ip_is_private(ip: ipaddress._BaseAddress) -> bool:
    return ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified


def host_is_private(host: str) -> bool:
    """True for loopback, private, link-local (cloud metadata) and local-name hosts, including obfuscated forms."""
    h = host.strip().strip("[]").lower().rstrip(".")
    if not h:
        return False
    if h in ("localhost", "ip6-localhost", "metadata.google.internal") or h.endswith((".local", ".localhost", ".internal", ".lan", ".home", ".corp")):
        return True
    try:
        return _ip_is_private(ipaddress.ip_address(h))
    except ValueError:
        pass
    try:  # 2130706433, 0x7f000001, 127.1 and other legacy spellings
        return _ip_is_private(ipaddress.ip_address(socket.inet_ntoa(socket.inet_aton(h))))
    except (OSError, ValueError):
        pass
    try:
        return any(_ip_is_private(ipaddress.ip_address(info[4][0])) for info in socket.getaddrinfo(h, None))
    except (OSError, ValueError):
        return False  # unresolvable: the request itself will fail


def _url_block_reason(url: str) -> str | None:
    try:
        parsed = urlparse(url)
    except ValueError:
        return None
    if parsed.scheme in ("file", "ftp", "gopher", "ldap", "dict", "tftp", "smb"):
        return f"uses the {parsed.scheme}:// scheme (only http and https are allowed)"
    if parsed.scheme in ("http", "https") and parsed.hostname and host_is_private(parsed.hostname):
        return f"calls a local or private network address ({parsed.hostname})"
    return None


# ---------------------------------------------------------------------------------------------------------
# Python: static analysis
# ---------------------------------------------------------------------------------------------------------

FORBIDDEN_MODULES = {
    "ctypes": "loads native code",
    "winreg": "reads or changes the Windows registry",
    "_winreg": "reads or changes the Windows registry",
    "msvcrt": "low-level console and system access",
    "pty": "spawns terminals",
    "subprocess": "starts other programs (use run_shell for shell commands)",
    "multiprocessing": "starts other processes",
    "socketserver": "opens a network server",
    "smtplib": "sends email",
    "ftplib": "uses FTP",
    "telnetlib": "uses Telnet",
    "paramiko": "uses SSH",
    "pexpect": "controls other programs",
    "keyring": "reads stored credentials",
    "getpass": "asks for passwords",
    "webbrowser": "opens a browser",
    "pdb": "debugger",
    "code": "interactive interpreter",
    "xmlrpc": "remote procedure calls",
    "http.server": "opens a network server",
    "importlib": "imports modules by computed name, which can hide forbidden ones",
    "pkgutil": "imports modules by computed name",
    "runpy": "runs other scripts",
    "imp": "imports modules by computed name",
    "builtins": "reaches the raw interpreter internals",
    "_ctypes": "loads native code",
    "win32api": "calls Windows APIs",
    "win32com": "controls Windows applications",
    "pythoncom": "controls Windows applications",
}
FORBIDDEN_CALLS = {"eval", "exec", "compile", "__import__", "breakpoint", "input", "globals", "locals", "vars", "memoryview"}
FORBIDDEN_ATTRS = {
    "system", "popen", "execv", "execve", "execl", "execle", "execlp", "execvp", "execvpe", "spawnl", "spawnv", "spawnle", "spawnve",
    "startfile", "kill", "killpg", "fork", "forkpty", "chown", "setuid", "setgid", "chroot", "putenv", "unsetenv", "add_dll_directory",
    "windll", "cdll", "oledll", "WinDLL", "CDLL", "ctypeslib", "modules", "kernel32", "user32", "shell32", "advapi32",
    "__subclasses__", "__globals__", "__builtins__", "__code__", "__closure__", "f_globals", "f_builtins", "gi_frame", "tb_frame",
}
SENSITIVE_PATH_PARTS = (
    ".env", ".ssh", ".aws", ".azure", ".gnupg", ".kube", ".docker", ".npmrc", ".pypirc", ".netrc", ".git-credentials", "id_rsa", "id_ed25519",
    "appdata", "system32", "syswow64", "ntuser", "\\windows\\", "/windows/", "program files", "programdata", "login data", "cookies",
    "/etc/", "/root", "/home/", "/usr/", "/var/", "/proc/", "/sys/", "/boot", "/bin/", "/sbin/", "c:\\users", "c:/users", "~",
    "chat.db", "usage.db", "app.db", "memory.db", "deepcrew-chat", str(APP_DIR).lower(), str(APP_DIR).lower().replace("\\", "/"),
)
_PATHISH = re.compile(r"(^|[\\/])\.\.([\\/]|$)")


def _literal_problems(value: str, workspace: Path | None) -> list[str]:
    out: list[str] = []
    v = value.strip()
    if not v or len(v) > 600:
        return out
    low = v.lower()
    if "://" in v:
        why = _url_block_reason(v.split()[0])
        if why:
            out.append(why)
        return out
    if _PATHISH.search(v):
        out.append("uses ../ to leave the workspace")
    ws = str(workspace).lower() if workspace else ""
    if ws and (low.startswith(ws) or low.replace("\\", "/").startswith(ws.replace("\\", "/"))):
        return out  # a path inside the workspace is fine
    if on_extra_drive(v):
        if str(APP_DIR.parent).lower().replace("\\", "/") in low.replace("\\", "/"):
            out.append("touches this app's own folder")
        elif SECRET_NAMES.search(v):
            out.append("touches a protected file or folder")
        return out
    if len(v) < 300 and ("/" in v or "\\" in v or low.startswith((".", "~")) or "." in v):
        for part in SENSITIVE_PATH_PARTS:
            if part and part in low:
                out.append(f"touches a protected location ({part.strip(chr(92) + '/')})")
                break
    return out


def check_python(code: str, workspace: Path | None = None) -> Verdict:
    v = Verdict()
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return v  # let Python report the syntax error itself
    seen: set[str] = set()

    def add(msg: str) -> None:
        if msg not in seen:
            seen.add(msg)
            v.block.append(msg)

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for a in node.names:
                root = a.name.split(".")[0]
                for mod in (a.name, root):
                    if mod in FORBIDDEN_MODULES:
                        add(f"imports {a.name}, which {FORBIDDEN_MODULES[mod]}")
        elif isinstance(node, ast.ImportFrom) and node.module:
            root = node.module.split(".")[0]
            for mod in (node.module, root):
                if mod in FORBIDDEN_MODULES:
                    add(f"imports from {node.module}, which {FORBIDDEN_MODULES[mod]}")
            if node.module == "os" and any(a.name in FORBIDDEN_ATTRS for a in node.names):
                add("imports an os function that starts programs or changes the system")
        elif isinstance(node, ast.Call):
            fn = node.func
            if isinstance(fn, ast.Name) and fn.id in FORBIDDEN_CALLS:
                add(f"calls {fn.id}(), which can run arbitrary code")
            if isinstance(fn, ast.Name) and fn.id == "getattr" and len(node.args) >= 2 and not isinstance(node.args[1], ast.Constant):
                add("uses getattr() with a computed name, a common way to hide forbidden calls")
        elif isinstance(node, ast.Attribute):
            if node.attr in FORBIDDEN_ATTRS:
                add(f"uses .{node.attr}, which starts programs, changes the system or escapes the sandbox")
        elif isinstance(node, ast.Constant) and isinstance(node.value, str):
            if on_extra_drive(node.value):
                note = f"reads or creates files on {EXTRA_ROOT}"
                if note not in v.confirm:
                    v.confirm.append(note)
            for why in _literal_problems(node.value, workspace):
                add(f"{why}: {node.value[:60]!r}")
        elif isinstance(node, ast.Name) and node.id in ("__builtins__", "__loader__", "__spec__"):
            add(f"touches {node.id}")
    return v


# ---------------------------------------------------------------------------------------------------------
# Python: runtime enforcement (runs inside the child process, before the user's script)
# ---------------------------------------------------------------------------------------------------------

GUARD_BOOT = r'''
import sys, os, re, socket, ipaddress, runpy
_ROOT = os.path.normcase(os.path.realpath(os.environ["DC_ROOT"]))
_DENY = [os.path.normcase(os.path.realpath(p)) for p in os.environ.get("DC_DENY", "").split(os.pathsep) if p]
_READ = [_ROOT] + [os.path.normcase(os.path.realpath(p)) for p in {sys.prefix, sys.base_prefix, sys.exec_prefix, os.environ.get("SYSTEMROOT", ""), os.environ.get("WINDIR", "")} if p]
_READ += [os.path.normcase(os.path.realpath(p)) for p in sys.path if p and os.path.isdir(p)]
_DISK = os.path.normcase(os.path.realpath(os.environ["DC_DISK"])) if os.environ.get("DC_DISK") else None
_APP = os.path.normcase(os.path.realpath(os.environ["DC_APP"]))
_SECRET = re.compile(os.environ["DC_SECRET"], re.IGNORECASE)
_BAD_EXT = (".exe", ".bat", ".cmd", ".ps1", ".vbs", ".dll", ".scr", ".msi", ".lnk", ".com", ".jar", ".pth")
_MADE = set()  # files and folders this run created on the extra drive

def _norm(p):
    try:
        if isinstance(p, bytes): p = os.fsdecode(p)
        return os.path.normcase(os.path.realpath(os.fspath(p)))
    except Exception:
        return None

def _under(p, roots):
    return any(p == r or p.startswith(r.rstrip(os.sep) + os.sep) for r in roots)

def _deny(msg):
    raise PermissionError("[safety guard] " + msg)

def _write_ok(p, what, new_only=True):
    n = _norm(p)
    if n is None: return
    if _under(n, [_ROOT]): return
    if _under(n, _DENY) or _under(n, [_APP]): _deny(f"{what} a protected location is not allowed: {p}")
    if _DISK is None or not _under(n, [_DISK]): _deny(f"{what} outside the workspace is not allowed: {p}")
    if _SECRET.search(n): _deny(f"{what} a protected file or folder is not allowed: {p}")
    if n.lower().endswith(_BAD_EXT): _deny(f"creating programs or scripts outside the workspace is not allowed: {p}")
    if new_only and n not in _MADE:
        if os.path.exists(n): _deny(f"changing an existing file outside the workspace is not allowed, save under a new name: {p}")
        _MADE.add(n)

def _read_ok(p):
    n = _norm(p)
    if n is None: return
    if _under(n, _DENY): _deny(f"reading a protected location is not allowed: {p}")
    if _under(n, _READ): return
    if _DISK and _under(n, [_DISK]) and not _SECRET.search(n) and not _under(n, [_APP]): return
    _deny(f"reading outside the workspace is not allowed: {p}")

def _priv(host):
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        try: ip = ipaddress.ip_address(socket.inet_ntoa(socket.inet_aton(host)))
        except Exception:
            return str(host).lower().rstrip(".") in ("localhost", "ip6-localhost") or str(host).lower().endswith((".local", ".localhost", ".internal"))
    return ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified

def _snapshot():
    found = set()
    for base, dirs, files in os.walk(_ROOT):
        dirs[:] = [d for d in dirs if d not in (".runs", ".mpl", ".pylibs", "__pycache__")]
        for name in dirs + files:
            found.add(os.path.normcase(os.path.realpath(os.path.join(base, name))))
    return frozenset(found)

# Everything already in the workspace when the script starts. Temporary files a library makes and removes
# during this run are not in it, so they still work.
_KEEP = _snapshot()

def _keep(p):
    n = _norm(p)
    if n is None: return
    if not _under(n, [_ROOT]): _deny(f"deleting or moving files outside the workspace is never allowed: {p}")
    if n in _KEEP or (os.path.isdir(n) and any(k.startswith(n.rstrip(os.sep) + os.sep) for k in _KEEP)):
        _deny(f"deleting or moving existing files is not allowed (copy them instead): {p}")

def _hook(event, args):
    if event == "open":
        path, mode, flags = args
        if isinstance(path, int): return
        n = _norm(path)
        if n is None: return
        writing = (isinstance(mode, str) and any(c in mode for c in "wax+")) or (isinstance(flags, int) and flags & (os.O_WRONLY | os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_TRUNC))
        if writing: _write_ok(path, "writing")
        else: _read_ok(path)
    elif event in ("os.remove", "os.rmdir", "os.truncate"):
        _write_ok(args[0], "deleting files")
        _keep(args[0])
    elif event == "os.mkdir":
        n = _norm(args[0])
        if n and not os.path.exists(n): _write_ok(args[0], "creating a folder")
    elif event in ("os.chmod", "os.utime", "os.mkfifo", "os.mknod"):
        _write_ok(args[0], "changing files")
    elif event == "sqlite3.connect":
        db = args[0]
        if isinstance(db, (str, bytes, os.PathLike)) and os.fsdecode(db) not in (":memory:", ""):
            n = _norm(db)
            if n and not _under(n, [_ROOT]): _deny(f"opening a database outside the workspace is not allowed: {db}")
    elif event in ("shutil.copyfile", "_winapi.CopyFile2"):
        # copying: read the source, and the destination must be new (outside the workspace)
        _read_ok(args[0])
        _write_ok(args[1], "writing")
    elif event in ("shutil.copymode", "shutil.copystat"):
        _write_ok(args[1], "changing files")
    elif event in ("os.rename", "os.link", "os.symlink", "shutil.move"):
        for p in args[:2]:
            if isinstance(p, (str, bytes, os.PathLike)):
                n = _norm(p)
                if n and not _under(n, [_ROOT]): _deny(f"moving or linking files outside the workspace is never allowed: {p}")
                if event in ("os.rename", "shutil.move"): _keep(p)
    elif event == "shutil.rmtree":
        _write_ok(args[0], "deleting files")
        _keep(args[0])
    elif event in ("subprocess.Popen", "os.system", "os.exec", "os.posix_spawn", "os.spawn", "os.startfile", "os.fork", "os.forkpty", "os.kill", "os.killpg"):
        _deny("starting other programs from Python is not allowed (use run_shell for shell commands)")
    elif event.startswith("winreg."):
        # Libraries read the registry (mimetypes does); only changes are refused.
        op = event.split(".", 1)[1].split("/")[0]
        if op == "ConnectRegistry":
            if args and args[0]: _deny("connecting to a remote registry is not allowed")
        elif op not in ("OpenKey", "OpenKeyEx", "EnumKey", "EnumValue", "QueryValue", "QueryValueEx", "QueryInfoKey", "ExpandEnvironmentStrings"):
            _deny("changing the Windows registry is not allowed")
    elif event in ("socket.bind", "socket.listen"):
        _deny("opening a network server is not allowed")
    elif event == "socket.connect":
        addr = args[1]
        if isinstance(addr, tuple) and addr and isinstance(addr[0], str) and _priv(addr[0]):
            _deny(f"connecting to a local or private network address is not allowed: {addr[0]}")
        if isinstance(addr, str): _deny("connecting to local sockets is not allowed")
    elif event == "socket.getaddrinfo":
        host = args[0]
        if isinstance(host, (str, bytes)):
            h = host.decode() if isinstance(host, bytes) else host
            if _priv(h): _deny(f"looking up a local or private address is not allowed: {h}")

sys.addaudithook(_hook)
script = sys.argv[1]
sys.argv = sys.argv[1:]
runpy.run_path(script, run_name="__main__")
'''


def runtime_env(workspace: Path, disk: bool = False) -> dict[str, str]:
    """Environment variables the runtime guard reads."""
    # Only the sensitive parts of the app. The Python environment inside backend/.venv must stay readable for imports;
    # everything outside the workspace and the interpreter is already refused by the read allowlist.
    deny = [APP_DIR / ".env", APP_DIR / ".env.example", APP_DIR / "data", APP_DIR / "app", APP_DIR / "skills"]
    env = {"DC_ROOT": str(workspace), "DC_DENY": os.pathsep.join(str(p) for p in deny), "DC_APP": str(APP_DIR.parent), "DC_SECRET": SECRET_NAMES.pattern}
    if disk and EXTRA_ROOT and os.path.isdir(EXTRA_ROOT):
        env["DC_DISK"] = EXTRA_ROOT
    return env


# ---------------------------------------------------------------------------------------------------------
# Shell: allowlist
# ---------------------------------------------------------------------------------------------------------

SAFE_COMMANDS = {
    "ls", "pwd", "cd", "cat", "head", "tail", "wc", "grep", "egrep", "fgrep", "sort", "uniq", "cut", "tr", "nl", "diff", "cmp", "echo", "printf",
    "mkdir", "touch", "cp", "tee", "find", "du", "file", "stat", "basename", "dirname", "realpath", "date", "sleep", "seq",
    "true", "false", "test", "[", "expr", "base64", "md5sum", "sha1sum", "sha256sum", "zip", "unzip", "tar", "gzip", "gunzip", "jq", "curl", "wget", "git",
    "column", "paste", "tac", "rev", "fold", "xxd", "od", "which", "whoami_never",
}
EXPLAIN = {
    "rm": "deleting files is not allowed", "rmdir": "deleting folders is not allowed", "del": "deleting files is not allowed",
    "mv": "moving or renaming removes the original (copy with cp instead)", "shred": "deleting files is not allowed", "unlink": "deleting files is not allowed",
    "truncate": "destroys file contents",
    "python": "use run_python so the safety guard applies", "python3": "use run_python so the safety guard applies",
    "pip": "use install_packages", "pip3": "use install_packages", "sudo": "elevated privileges", "su": "elevated privileges",
    "bash": "nested shells", "sh": "nested shells", "zsh": "nested shells", "powershell": "PowerShell", "pwsh": "PowerShell", "cmd": "cmd",
    "node": "other interpreters", "npm": "package managers", "npx": "package managers", "ruby": "other interpreters", "perl": "other interpreters",
    "eval": "dynamic evaluation", "exec": "replaces the shell", "source": "runs another script", ".": "runs another script",
    "xargs": "runs arbitrary commands", "nohup": "background processes", "env": "dumps the environment", "printenv": "dumps the environment",
    "set": "dumps the environment", "export": "changes the environment", "kill": "stops processes", "pkill": "stops processes", "taskkill": "stops processes",
    "ssh": "remote access", "scp": "remote access", "ftp": "remote access", "nc": "raw network access", "ncat": "raw network access", "telnet": "raw network access",
    "chmod": "changes permissions", "chown": "changes ownership", "dd": "raw disk access", "mkfs": "formats disks", "mount": "mounts disks", "shutdown": "shuts down",
    "reboot": "reboots", "crontab": "schedules jobs", "at": "schedules jobs", "reg": "the registry", "net": "system accounts", "netsh": "network setup", "sc": "services",
    "awk": "can run commands (use python)", "sed": "can run commands (use python)", "perl5": "other interpreters", "open": "launches programs", "start": "launches programs",
}
_GLOB_OK = re.compile(r"^[\w@%+=:,./*?\[\]{}~^-]*$")


def _arg_problem(arg: str) -> str | None:
    """An argument that points outside the workspace."""
    if "://" in arg:
        return _url_block_reason(arg)
    if arg in ("/dev/null", "-"):
        return None
    a = arg.split("=", 1)[1] if arg.startswith("-") and "=" in arg else arg
    if a.startswith("-"):
        return None
    if re.match(r"^(/|~|[A-Za-z]:[\\/]|\\\\)", a):
        return f"uses a path outside the workspace ({a[:50]})"
    if _PATHISH.search(a):
        return f"uses ../ to leave the workspace ({a[:50]})"
    if re.search(r"\$\{?(HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PATH|SYSTEMROOT|TEMP|TMP|OLDPWD|PWD)\b|%[A-Za-z_]+%", a):
        return "uses an environment path variable"
    low = a.lower()
    for part in (".env", ".ssh", ".aws", "id_rsa", "chat.db", "usage.db", "app.db", "memory.db"):
        if part in low:
            return f"touches a protected file ({part})"
    return None


def check_shell(command: str) -> Verdict:
    v = Verdict()
    if len(command) > 4000:
        v.block.append("the command is too long to review")
        return v
    if re.search(r"\$\(|`|<\(|>\(|<<|\$\{[^}]*[:#%/!]", command):
        v.block.append("uses command substitution, process substitution or a heredoc (put code in write_file or run_python)")
        return v
    try:
        lex = shlex.shlex(command, posix=True, punctuation_chars=True)
        lex.whitespace_split = True
        tokens = list(lex)
    except ValueError as exc:
        v.block.append(f"could not be parsed safely ({exc})")
        return v

    seg: list[str] = []
    segments: list[list[str]] = []
    redirects: list[str] = []
    expect_redirect = False
    for tok in tokens:
        if expect_redirect:
            redirects.append(tok)
            expect_redirect = False
            continue
        if set(tok) <= set(";&|()"):
            if tok in ("(", ")", "&"):
                v.block.append("uses subshells or background jobs")
                return v
            if seg:
                segments.append(seg)
            seg = []
        elif tok in (">", ">>", "<", "&>", ">&", "2>", "2>>", "1>", "1>>") or re.fullmatch(r"\d?[<>]+&?\d?", tok):
            expect_redirect = True
        else:
            seg.append(tok)
    if seg:
        segments.append(seg)

    for target in redirects:
        why = _arg_problem(target)
        if why or target.startswith("/dev/") and target != "/dev/null":
            v.block.append(f"redirects output somewhere unsafe: {why or target}")

    for words in segments:
        # leading VAR=value assignments are fine; the command is the first non-assignment word
        i = 0
        while i < len(words) and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*=.*", words[i]):
            i += 1
        if i >= len(words):
            continue
        cmd = os.path.basename(words[i]).lower().removesuffix(".exe")
        args = words[i + 1 :]
        if words[i] != cmd and ("/" in words[i] or "\\" in words[i]):
            v.block.append(f"runs a program by path ({words[i][:50]}); use the plain command name")
            continue
        if cmd in EXPLAIN:
            v.block.append(f"`{cmd}` is not allowed here: {EXPLAIN[cmd]}")
            continue
        if cmd not in SAFE_COMMANDS:
            v.block.append(f"`{cmd}` is not on the list of allowed shell commands (use run_python for anything else)")
            continue
        for a in args:
            why = _arg_problem(a)
            if why:
                v.block.append(f"`{cmd}` {why}")
        if cmd == "find" and any(a in ("-exec", "-execdir", "-ok", "-okdir", "-delete", "-fprint", "-fprintf") for a in args):
            v.block.append("`find` with -exec/-delete is not allowed")
        if cmd == "git":
            sub = next((a for a in args if not a.startswith("-")), "")
            if sub not in ("clone", "status", "log", "diff", "show", "ls-files", "rev-parse", "branch"):
                v.block.append(f"`git {sub or ''}` is not allowed (only clone, status, log, diff, show)")
            if any(a.startswith(("-c", "--config", "--upload-pack", "--exec", "--template")) for a in args):
                v.block.append("git configuration overrides are not allowed")
        if cmd in ("curl", "wget"):
            joined = " ".join(args)
            if re.search(r"(^|\s)(-X|--request)\s*(POST|PUT|PATCH|DELETE)|(^|\s)(-d|--data\S*|-F|--form|-T|--upload-file|--post-data|--post-file|--method)\b", joined, re.IGNORECASE):
                v.confirm.append("sends data to a server or changes something online")
            if re.search(r"(^|\s)(-K|--config|--proxy\S*|-x|--cookie-jar|--netrc\S*|--unix-socket|--interface|-o\s*/|-O\s*/)", joined):
                v.block.append(f"`{cmd}` option not allowed (config files, proxies, sockets or absolute output paths)")
        short = "".join(a[1:] for a in args if a.startswith("-") and not a.startswith("--"))
        if cmd in ("gzip", "gunzip") and not ({"k", "c"} & set(short) or "--keep" in args or "--stdout" in args):
            v.block.append(f"`{cmd}` deletes the original file; add -k to keep it")
        if (cmd == "zip" and ({"m", "d"} & set(short) or "--move" in args or "--delete" in args)) or (
            cmd == "tar" and any(a in ("--remove-files", "--delete") for a in args)
        ):
            v.block.append(f"`{cmd}` option deletes files")
        if cmd in ("cd",) and args and _arg_problem(args[0]):
            v.block.append("`cd` outside the workspace")
        if cmd in ("tar", "unzip", "zip") and any(a.startswith(("--absolute-names", "-P", "--to-command", "--checkpoint-action")) for a in args):
            v.block.append(f"`{cmd}` option not allowed")
        if cmd == "tee" and any(_arg_problem(a) for a in args):
            v.block.append("`tee` writes outside the workspace")
    return v


def combine(*verdicts: Verdict) -> Verdict:
    out = Verdict()
    for v in verdicts:
        out.block += [b for b in v.block if b not in out.block]
        out.confirm += [c for c in v.confirm if c not in out.confirm]
    return out


_ = sys  # imported for GUARD_BOOT documentation
