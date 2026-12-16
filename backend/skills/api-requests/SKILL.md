# Skill: calling HTTP / REST APIs from code

## Recipe
```python
import httpx, time, json

def get(url, params=None, headers=None, retries=3):
    for attempt in range(retries):
        try:
            r = httpx.get(url, params=params, headers=headers, timeout=20, follow_redirects=True)
            if r.status_code == 429 or r.status_code >= 500:
                time.sleep(2 ** attempt); continue          # back off on rate limits and server errors
            r.raise_for_status()
            return r.json()
        except httpx.TransportError:
            time.sleep(2 ** attempt)
    raise RuntimeError(f"giving up on {url}")

data = get("https://api.github.com/repos/python/cpython", headers={"Accept": "application/vnd.github+json"})
print({k: data[k] for k in ("full_name", "stargazers_count", "open_issues_count")})
```

## Rules
- **Secrets**: environment variables are NOT passed to your code and you must never invent keys. If an API needs a key, use `ask_user` to say what is needed; if the user pastes one, use it only for that request and never print or save it.
- **Side effects** (POST/PUT/PATCH/DELETE, sending messages, buying, deleting) only after the user clearly asked for that exact action. Prefer a dry run or GET first.
- Pagination: follow `next` links or `page`/`cursor` params with a hard cap; respect `Retry-After`.
- Parse defensively: `.get()` with defaults, check `Content-Type` before `.json()`.
- Print a trimmed summary (status, count, first items). Save full responses as JSON/CSV in the workspace, then build a doc or sheet with the matching skill and `export_file`.
