# Contributing to deepcrew-chat

Thanks for your interest in contributing. This document covers how to get set up,
what the project's conventions are, and what a good pull request looks like.

By participating you agree to abide by the [Code of Conduct](CODE_OF_CONDUCT.md).

## Ways to contribute

- **Report a bug**: open an issue with steps to reproduce.
- **Request a feature**: open an issue describing the problem you are solving.
- **Improve documentation**: the README files and `backend/skills/` guides.
- **Send a pull request**: bug fixes, new skills, UI improvements, tests.

If you are planning a large change, open an issue first so we can agree on the
approach. Changes to the agent library itself belong in
[deepcrew-ai](https://github.com/Aayush-Joshi-01/deepcrew-ai).

## Getting set up

You need Python 3.11+ and Node 20+. See [Run](README.md#run) in the README.

Run the same checks CI does:

```bash
cd backend
python -m compileall -q app sandbox_lib
python -c "import app.main"

cd ../frontend
npm ci
npx tsc --noEmit
npm run lint
npm run build
```

## Pull request workflow

External contributors do not have push access: fork the repo and open a PR from
your fork against `main`.

1. Fork, then branch off `main`: `git checkout -b fix/short-description`
2. Make your change.
3. Ensure the checks above pass.
4. Push to your fork and open a PR against `main`.
5. Fill in the PR template, especially *what* changed and *why*.

Keep PRs focused. One logical change per PR is much easier to review.

### Commit messages

Use a conventional prefix and an imperative subject:

```
feat: add a diff view for spreadsheets
fix: keep the context meter on the latest request
docs: expand the code-mode section
chore: bump next
```

## Project conventions

- **Safety first.** Changes to `backend/app/guard.py`, `sandbox.py` or `reader.py` must
  explain what they allow or block, and must never widen access silently.
- **No secrets** in code, logs, fixtures or screenshots. Keys live in `backend/.env`.
- **`from __future__ import annotations`** at the top of Python modules.
- **Async-first** backend: routes and tools are `async`.
- **TypeScript** throughout the frontend; shared state lives in `frontend/lib/store.ts`.

## Licence

By contributing, you agree that your contributions are licensed under the
[GNU AGPL v3 or later](LICENSE) that covers this project, and you grant the maintainer the right
to also license them under other terms, including commercial licenses.
