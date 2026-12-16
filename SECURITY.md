# Security Policy

## Supported versions

Security fixes are applied to the latest release and to `main`.

## Reporting a vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Use GitHub's private vulnerability reporting instead:

https://github.com/Aayush-Joshi-01/deepcrew-chat/security/advisories/new

Please include a description of the issue and its impact, steps to reproduce, the
commit or version affected, and any suggested mitigation. You can expect an initial
response within a few days.

## Scope

This app runs model-written code on your computer. Reports that are especially relevant:

- Code that escapes the workspace or the extra-drive rules in `backend/app/guard.py`
- Deleting, moving or overwriting files the policy says are protected
- Reading secrets (`.env`, keys) through code, the code reader or artifacts
- Calls to localhost or private networks from generated code
- Script execution from rendered artifacts or files that reaches the app or API
- Leakage of API keys into logs, stream events or stored conversations

## Known limits

These are documented behaviour, not vulnerabilities:

- The safety guard is defence in depth, not an operating-system sandbox.
- In **Auto** mode, anything the policy does not block runs without asking. A web page or
  file the assistant reads could try to steer it.
- The API has no user accounts or rate limiting; the optional `API_KEY` check is minimal.
  Do not expose it to a network you do not trust.
- Conversations, memories and logs are stored unencrypted under `backend/data/`.
