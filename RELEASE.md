# Release runbook

## Version numbers

Versions are `0.MAJOR.FIX`: raise `MAJOR` for a new feature set (and reset `FIX` to 0), raise `FIX`
for a small addition or a fix.

## Cutting a release

1. Update the version in `frontend/package.json` (then run `npm install --package-lock-only` there)
   and the version badge in `README.md`.
2. Add a section to [CHANGELOG.md](CHANGELOG.md).
3. Merge to `main` and wait for CI to pass.
4. Create and push an annotated tag:

```bash
git tag -a v0.8.0 -m "deepcrew-chat v0.8.0 - short summary"
git push origin v0.8.0
```

5. On GitHub, draft a release from the tag and paste the changelog section.
