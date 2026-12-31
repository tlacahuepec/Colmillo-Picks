# Backend reliability verification backlog

Scope: Python, FastAPI and SQLite on the backend branch. The frontend and the
independent defect-identification worktree are not part of these changes.
The accepted milestone is `3abe15a`: atomic snapshot publication, SQL
pagination and browser access to catalog settings. Its 40 focused checks passed.

| # | Workstream | Verification and disposition |
|---|---|---|
| 1 | Full regression baseline | Done: `python -m pytest -q` at `3abe15a`: **1,809 passed**, no failures, errors or skips (49 warnings). Repository Ruff and configured Pyright also passed. |
| 2 | FastAPI and authentication | Check cache deletion validation, allowed-origin preflight, public probes and application/admin credentials. |
| 3 | SQLite integrity and concurrency | Check durable job identity, concurrent claim/reclaim and stale writers. |
| 4 | Freshness, caching and scheduling | Check selective refresh, cache expiry and retry history. |
| 5 | Provider failure handling | Exercise timeouts, retry classification, malformed data and selection of the requested fixture with HTTP fakes. |
| 6 | LLM request efficiency | Count actual calls with a test client; compare implicit and explicit discovery configuration. |
| 7 | Cross-sport consistency | Exercise all four adapters with the same irregular provider input. |
| 8 | Diagnostics and recovery | Verify refresh errors remain actionable without recording provider payloads. |
| 9 | Typing and technical debt | Check repository Ruff, configured Pyright scope and duplication at the boundaries touched here. |
| 10 | Integration and regressions | Exercise failure, recovery and persisted state through the public API and SQLite. |

Run the full suite again after independent review. Tests use an empty home,
an allowlisted environment, temporary databases and an OS rule denying outbound
IP connections, including from subprocesses. No provider credentials are needed.
