---
name: run-checks
description: Run this project's type check, lint and tests quickly, in parallel parts. Use before saying a change is done, or when asked to run the checks or tests.
---

# Run the checks

Run these as separate Bash calls in one message. Together they cover the whole
website; none of them may be skipped. `--maxWorkers` keeps the two test halves
from overloading the computer.

First message:

```bash
./node_modules/.bin/tsc --noEmit --incremental false
./node_modules/.bin/eslint --quiet app components lib
./node_modules/.bin/eslint --quiet . --ignore-pattern app/ --ignore-pattern components/ --ignore-pattern lib/
```

Second message:

```bash
pnpm exec vitest run --shard=1/2 --maxWorkers=3
pnpm exec vitest run --shard=2/2 --maxWorkers=3
```

- Do not pipe a check into `tail` without `set -o pipefail`: it hides the exit
  code.
- Lint already had errors on 2026-12-22 (23 in each part). Compare with those:
  a change must not add any. Do not fix unrelated ones unasked.
- While working, run only the tests near the change
  (`pnpm exec vitest run <path>`), then everything once at the end.

If `backend/` changed, also run, from `backend/`:

```bash
uv run python manage.py makemigrations --check --dry-run
uv run python manage.py test
uv run --locked --group pipeline python -m unittest discover -s oceanpipe/tests
```
