# Changelog

All notable changes to `deepcrew-chat` are documented here.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
These are the application's own version numbers. They are independent of the
[`deepcrew-ai`](https://github.com/Aayush-Joshi-01/deepcrew-ai) library's version; the library version
the app needs is in `backend/requirements.txt` (currently `deepcrew-ai>=0.7.1`). Where the two
numbers match, it is coincidence.

Versions are `0.MAJOR.FIX`:

- `0` is the release line (pre-1.0).
- `MAJOR` goes up for a new feature set.
- `FIX` goes up for a small addition or a fix.

Versions 0.1.0 to 0.7.0 record development before and at the first push. They were not
tagged separately; 0.7.1 is the first tagged release.

---

## [0.7.1] - 2026-12-17 - Open-source project files

### Added
- AGPL-3.0-or-later `LICENSE` and `NOTICE` with an attribution term.
- Contributing guide, code of conduct, security policy, changelog and release runbook.
- Issue and pull request templates, Dependabot and a CI workflow.

### Changed
- README header, badges and contents; package metadata.

## [0.7.0] - 2026-12-17 - Code reading, documents, transcript and forks

### Added
- Read-only `list_dir`, `search_code` and `read_code` tools, so plans name real files.
- `officekit` themes for PowerPoint, Word and Excel, with SVG diagrams.
- Normal and verbose transcript modes.
- Fork a chat from any message or from the sidebar, with artifacts and files.

### Changed
- Auto code mode runs every request the safety policy does not block, without asking.
- Lanes, Graph and Crew views appear only when specialists ran.

### Fixed
- The context meter showed the sum of a run's calls instead of the latest request size.

## [0.6.3] - 2026-12-16

### Fixed
- Markdown in the Thinking panel is rendered.

## [0.6.2] - 2026-12-16

### Added
- Approved Python runs can read, create and copy files on the extra drive (`D:\`), without
  changing existing ones.

## [0.6.1] - 2026-12-16

### Changed
- Generated code can create and copy files but cannot delete, move or rename existing ones.

## [0.6.0] - 2026-12-16 - Local code execution and documents

### Added
- Python and shell execution in a per-chat temporary workspace, with Off, Ask and Auto modes.
- A three-tier safety policy with static checks and a runtime audit hook.
- Skill guides for Word, Excel, PDF, PowerPoint, web scraping, APIs and data analysis.
- File artifacts with previews and downloads.

### Changed
- The evaluation judge checks each requirement and scores four criteria, so weak answers
  now trigger the refine loop.

## [0.5.2] - 2026-12-16

### Added
- "Fix with AI" for Mermaid diagrams, plus auto-repair of common quoting errors.

## [0.5.1] - 2026-12-16

### Fixed
- Removed the turn limit that stopped runs with "reached max_turns".

## [0.5.0] - 2026-12-16 - Parallel agents and thinking levels

### Added
- `delegate_parallel` to start several specialists at once.
- Low, Medium and High thinking levels that set team size and reasoning effort.

## [0.4.0] - 2026-12-16 - Human in the loop, evals and artifacts

### Added
- Clarifying questions and plan approval before building.
- Eval and refine loops, long-term memory, context compaction and an activity log.
- Artifact versions with diff and restore; live Mermaid, React and Next.js previews.

## [0.3.0] - 2026-12-15 - Deep Crew AI redesign

### Added
- Log, Lanes, Graph and Crew agent views, and answer source cards.

### Changed
- New theme and the Deep Crew AI name and logo.

## [0.2.2] - 2026-12-15

### Added
- Paste screenshots into the message box.

## [0.2.1] - 2026-12-15

### Fixed
- Plan steps did not update their status.

## [0.2.0] - 2026-12-15 - Multi-agent orchestration

### Added
- Orchestrator-based specialist team with an agent flow view.
- Plan mode, artifact creation, and token and cost tracking.

### Fixed
- Send button and model selector not working when the page was opened from another local origin.
- A busy model froze the chat; it now retries once and falls back.

## [0.1.2] - 2026-12-15

### Added
- Activity log and checkpoint views.

## [0.1.1] - 2026-12-15

### Changed
- Limited the model list to three Gemini models.

## [0.1.0] - 2026-12-15 - First version

### Added
- Next.js and FastAPI chat on `deepcrew-ai` and Gemini: streaming replies, stored and branching
  conversations, artifacts and image attachments.
