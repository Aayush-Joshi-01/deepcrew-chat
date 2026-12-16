<p align="center">
  <img src="frontend/app/icon.svg" width="72" height="72" alt="Deep Crew AI logo" />
</p>

<h1 align="center">Deep Crew AI</h1>

A multi-agent chat workspace: a **Next.js** frontend and **FastAPI** backend, powered by
[`deepcrew-ai`](https://github.com/Aayush-Joshi-01/deepcrew-ai) and Gemini.

[![CI](https://github.com/Aayush-Joshi-01/deepcrew-chat/actions/workflows/ci.yml/badge.svg)](https://github.com/Aayush-Joshi-01/deepcrew-chat/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-0.7.1-blue.svg)](CHANGELOG.md)
[![Python](https://img.shields.io/badge/python-3.11%2B-blue.svg)](backend/requirements.txt)
[![Node](https://img.shields.io/badge/node-20%2B-blue.svg)](frontend/package.json)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)

The app is versioned on its own, separately from the `deepcrew-ai` library it uses.

**Library docs:** [deepcrew-ai.aayushjoshi.dev](https://deepcrew-ai.aayushjoshi.dev) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Accessibility](ACCESSIBILITY.md)

---

<details>
<summary><strong>Table of contents</strong></summary>

- [How it works](#how-it-works)
- [Running code and making files (Word, Excel, PDF, PowerPoint, scraping, APIs)](#running-code-and-making-files-word-excel-pdf-powerpoint-scraping-apis)
- [Evaluation](#evaluation)
- [Code modes, reading code, documents, transcript and forks](#code-modes-reading-code-documents-transcript-and-forks)
- [Artifacts](#artifacts)
- [Other features](#other-features)
- [Project layout](#project-layout)
- [Run](#run)
- [Notes](#notes)
- [Contributing](#contributing)
- [License](#license)

</details>

## How it works
- A **lead agent** answers you. For bigger work it hands tasks to a specialist team (Researcher, Architect,
  Builder, Reviewer, Critic):
  - `delegate_parallel` starts several specialists **at the same instant** (asyncio.gather) and merges their
    answers with deepcrew's APEX synthesizer.
  - `delegate` runs deepcrew's `Orchestrator`: the NIA router picks specialists, APEX merges.
- **Thinking level** (Low / Medium / High, in the composer): sets how many specialists can run at once
  (1 / 3 / 5), which roles exist, and the model's reasoning effort. Low answers directly and cheaply; High
  fans out and reasons hard.
- **Plan mode** (the *Plan* chip): the team may ask you clarifying questions (`ask_user`), then presents a real
  plan (`submit_plan`: 6+ steps, phases, risks, versioned plan document) and **pauses until you approve or
  request changes**. Building tools are blocked until approval.
- **Eval** grades each answer with an LLM judge (score, issues, suggestion). **Loop** keeps refining until the
  grade passes the target (up to 3 extra passes).
- **Memory**: the assistant remembers durable facts (`remember`), recalls them on every run, and you can view,
  add and delete them in the Memory panel.
- **Compaction**: long chats are summarised automatically past a token budget (`CONTEXT_BUDGET`, default
  200k); the usage bar has a *Compact context* button. Nothing is deleted from the stored chat.
- **Activity log**: every run, tool call, agent, approval, eval, artifact, memory and error is logged to SQLite
  and `backend/data/app.log`, viewable and exportable (JSON) in the Activity log panel.

## Running code and making files (Word, Excel, PDF, PowerPoint, scraping, APIs)
The assistant can run Python and simple shell commands on your computer in a **private temp folder** per chat
(`%TEMP%\deepcrew-work\<chat id>`), using the backend's Python (python-docx, openpyxl, pandas, matplotlib, requests,
BeautifulSoup, reportlab, python-pptx, pypdf). Built on deepcrew's `LocalSandbox`.

- **Skills** (deepcrew `Skill`s, `backend/skills/*/SKILL.md`): `docx`, `xlsx`, `pdf`, `pptx`, `web-scraping`,
  `api-requests`, `data-analysis`. The model reads the matching how-to first, writes code, runs it, verifies, then
  calls `export_file`. Add a skill by dropping a `SKILL.md` in a new folder and listing it in `app/sandbox.py`.
- **Files as artifacts**: exported files are versioned artifacts with a preview (Word as a page, Excel as a grid
  with formulas, PowerPoint slides, CSV, PDF, images) and a Download button. Re-exporting the same id adds a version.
- **Code control** in the message box: **Off**, **Ask** (you approve runs and see the exact code; default) or
  **Auto** (everything the safety policy does not block runs without asking, including `D:\` access, package installs
  and sending data). In Ask mode, "Run and don't ask again in this chat" keeps non-risky runs going.
- **Create and copy, never delete**: code may make and copy files in its workspace, but deleting, moving or renaming
  files that already exist is refused (`rm`, `mv`, `os.remove`, `rmtree` ...). Overwriting is still allowed, so
  documents can be revised. Deleting a chat in the app still removes that chat's workspace.
- **Code reading** (`app/reader.py`): `list_dir`, `read_code` and `search_code` read projects on `D:\` (read-only,
  secrets and this app's folder excluded) so plans are based on the real code. File contents are sent to the model.
- **Professional documents** (`backend/sandbox_lib/officekit`): themed helpers for PowerPoint, Word and Excel,
  including SVG diagrams.
- **Files on `D:\`**: a Python run that you approve can also read, create and copy files anywhere on `D:\`. Existing
  files there are never overwritten, moved or deleted. The app's own folder, secret files (`.env`, keys, `.git`) and
  programs/scripts are refused. Shell commands stay inside the workspace. Change the drive with `EXTRA_WRITE_ROOT`
  (empty turns it off). Libraries that write from native code (for example `lxml`'s `tree.write`) are not seen by the
  runtime hook, so check the code before approving.
- **Safety policy** (`app/guard.py`), three tiers, applied before anything runs:
  - *Blocked, never asked*: touching anything outside the workspace (including this app's `.env` and data), starting
    other programs from Python, `ctypes`, `eval`/`exec`, obfuscation tricks, writing outside the workspace, calling
    localhost / private networks / cloud-metadata addresses (so generated code can't call this app's own API), and any
    shell command that is not on a short allowlist of simple utilities (no `python`, `bash`, `sudo`, `xargs`, `rm`, `mv`,
    command substitution, absolute paths ...).
  - *Asks in Ask mode, even for a chat you allowed*: package installs and `curl`/`wget` that send data.
  - Python is checked statically (AST) **and** at runtime by an audit hook inside the child process, which the code
    cannot remove and which also catches obfuscated attempts. API keys are never passed to the child process.
  - It is defence in depth, **not an OS sandbox**. For untrusted code use deepcrew's `DockerSandbox`.

## Evaluation
Eval and Loop use a strict, adversarial judge: it extracts the request's explicit requirements, checks each
literally (it counts words and items), scores four criteria, and caps the score when a requirement is unmet. The
score is computed in code, not taken on trust. A typical decent answer lands at 0.6-0.8; passing needs more.

## Code modes, reading code, documents, transcript and forks
- **Auto** runs every code request without asking, including `D:\` access, package installs and outbound requests. Only
  the safety policy's *blocked* tier still applies. A web page or file the assistant reads could try to steer it, so use
  **Ask** when working with untrusted content.
- **Reading code**: `list_dir`, `search_code` and `read_code` give the agents read-only access to `D:\` (also in plan
  mode), so plans name real files and functions. Secret files and this app's folder are never read.
- **Documents**: `backend/sandbox_lib/officekit` gives generated PowerPoint, Word and Excel files consistent themes,
  and SVG diagrams (embedded as vectors in PowerPoint, sharp pictures in Word and Excel).
- **Transcript**: *Normal* shows answers, files and anything needing you; *Verbose* shows every step.
- **Agent views**: Lanes, Graph and Crew appear only when specialists actually ran.
- **Fork**: fork from any message, or a whole chat from the sidebar. Artifacts, files and agent history come along.
- The context meter shows the size of the latest request. The token and cost totals next to it cover every call.

## Artifacts
Versioned documents the agent updates in place (it lists existing artifacts first, then edits or rewrites
the same id). Kinds render live in the Canvas: **HTML**, **React**, **Next.js** component (sandboxed preview
with React, Babel, Tailwind and stand-ins for `next/*`, `lucide-react`, `framer-motion`), **Mermaid** diagrams
(with auto-repair and a *Fix with AI* button), SVG, Markdown, code. Every artifact has a version picker, a
line **Diff** against any earlier version, and *Restore*. Sandboxed previews get an in-memory `localStorage`.

## Other features
- Streaming Markdown replies, follow-up chips, image attachments (button or paste a screenshot)
- Edit, regenerate, flip between versions; search, rename, delete, export; checkpoints
- **Fork** a chat from any message or from the sidebar (history, artifacts and files are copied)
- **Normal** and **Verbose** transcript modes: just the answer, or every execution detail
- Agent views per reply: **Log**, plus **Lanes**, **Graph** and **Crew** when specialists took part; AI-answer footer with source cards
- Token and price tracker with a per-agent breakdown
- Models: `gemini-3.1-flash-lite` (Low), `gemini-3.5-flash-lite` (Medium), `gemini-3.8-flash` (Highest); a busy
  model retries once, then falls back to the next one down
- Dark (default) and light theme

## Project layout
```
backend/
  app/            FastAPI app: agents, team, safety guard, sandbox, memory, evals, logs
  skills/         SKILL.md how-to guides the model reads before writing code
  sandbox_lib/    officekit: helpers available to generated code
frontend/
  app/            Next.js page, layout and theme
  components/     chat, canvas, composer, agent views
  lib/            API client, store, previews, diff
```

## Run
Backend (Python 3.11+):
```powershell
cd backend
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
copy .env.example .env      # then put your GEMINI_API_KEY in .env
.venv\Scripts\python -m uvicorn app.main:app --port 8000
```
Frontend (Node 20+):
```powershell
cd frontend
npm install
npm run dev                 # http://localhost:3000
```
The backend allows any `localhost` / `127.0.0.1` origin. `NEXT_PUBLIC_API_URL` (default
`http://localhost:8000`) points the UI at the backend. If you set `API_KEY` in the backend `.env`, set
`NEXT_PUBLIC_API_KEY` to the same value. The backend must be restarted after changing `.env`.

## Notes
- The agent views and answer cards are custom builds inspired by affectUI's Activity Log, Checkpoints, Lanes,
  Graph, Crew and AI Answer components (Pro items that need an access key to install).
- Costs are estimates from LiteLLM's price table; judge (eval) calls are not included in the totals.
- Artifact previews need internet access (React, Babel and Tailwind load from CDNs).
- Don't expose the API publicly without authentication; the optional `API_KEY` check is minimal.

## Contributing
See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities
privately, as described in [SECURITY.md](SECURITY.md).

## License
[GNU AGPL v3 or later](LICENSE), with an attribution term in [NOTICE](NOTICE). If you distribute
deepcrew-chat, or let users interact over a network with a modified version, you must offer them the
corresponding source under the same license.

If you use deepcrew-chat, please tell us by [opening an issue](https://github.com/Aayush-Joshi-01/deepcrew-chat/issues).
For a commercial license without the AGPL obligations, get in touch the same way.
