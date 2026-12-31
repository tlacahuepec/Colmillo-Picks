# Backend reliability verification backlog

Scope: Python, FastAPI and SQLite on the backend branch. The frontend and the
independent defect-identification worktree are not part of these changes.
The accepted milestone is `3abe15a`: atomic snapshot publication, SQL
pagination and browser access to catalog settings. Its 40 focused checks passed.

| # | Workstream | Verification and disposition |
|---|---|---|
| 1 | Full regression baseline | Done: `python -m pytest -q` at `3abe15a`: **1,809 passed**, no failures, errors or skips (49 warnings). Repository Ruff and configured Pyright also passed. |
| 2 | FastAPI and authentication | Cache invalidation's browser preflight failed even for allowed origins; invalid input did not share discovery's 400 contract. Fixed in `58006a9`. Application-key, admin-key, public probe, cache and discovery tests passed (91 checks). |
| 3 | SQLite integrity and concurrency | Reclaim used to overwrite the job primary key. `3c444bd` keeps immutable attempt identities, serializes takeover, rejects stale job updates, and preserves the checkpoint. Ten simultaneous claimants and ten simultaneous reclaimants each produced one winner. |
| 4 | Freshness, caching and scheduling | A request for fresh dotted fields invoked the provider and reported the cache stale. `5762ce2` checks exact names and resource groups before refresh. TTL, explicit expiry, future/malformed timestamps and scheduler recovery were exercised with controlled clocks. |
| 5 | Provider failure handling | A 200 with unrelated games or a malformed envelope produced confirmed odds. `306fc1a` rejects missing or ambiguous matches and malformed data; a connection failure is retryable without making an automatic second request. Timeouts, rate limits, authentication, deterministic replay and LLM retry budgets tested with fakes. |
| 6 | LLM request efficiency | Cache keys used the literal `default` rather than the configured model. With `58006a9`, four requests across equivalent options, a model change and a timezone change make exactly three fake discovery calls. No live provider was used. |
| 7 | Cross-sport consistency | An unknown lineup status threw in soccer, basketball, baseball and NFL; a string roster could become one player per character. `2e3f96c` retains valid teammates, marks uncertain evidence incomplete and invents no players. Four-adapter matrix passed. |
| 8 | Diagnostics and recovery | Unexpected refresh failures set the job state but emitted no diagnostic identity. `abb1418` records the job ID and exception class; a collector throwing a fixture exception leaves a failed job without raw provider text in the summary or event. |
| 9 | Typing and technical debt | Promoting Python 3.12's SQLite datetime-adapter warning to an error reproduced a dequeue failure. `37e21b9` replaces duplicated untyped SQL with one atomic SQLAlchemy claim. Both queue suites passed with that warning promoted; repository Ruff and configured Pyright passed. |
| 10 | Integration and regressions | An authenticated second refresh for the same day previously made the first job URL return 404. The SQLite-backed HTTP regression now polls both attempts and checks their summaries. More regressions cover malformed provider responses and late worker updates. |

Run the full suite again after independent review. Tests use an empty home,
an allowlisted environment, temporary databases and an OS rule denying outbound
IP connections, including from subprocesses. No provider credentials are needed.
