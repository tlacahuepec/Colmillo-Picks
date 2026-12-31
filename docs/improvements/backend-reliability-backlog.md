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

Follow-up verification:

- A collector finishing after another attempt took over could still publish events.
  `8cb0f0d` checks job ownership and sport visibility in the publication transaction;
  the stale collector test verifies no event or newly discovered sport is written.
- `1c01446` preserves explicit partial-resource markers; `a5cf824` removes expired
  discovery keys during normal writes without evicting live results.
- `630b357` makes HTTP and slate reads use the same database (including the
  legacy environment variable). Both path-precedence cases read the same snapshot.
  `ca4ad0a` rejects malformed, null and array pick requests with 422 before enqueue.
- `d3bd0ed` stops reading a provider response when its byte budget is reached
  and closes owned, but not borrowed, HTTP clients, including on HTTP errors.
- Lookup regressions reproduced a substring overtaking an exact team name,
  an unpublished fixture hiding an equally matching published one, and guessing
  a same-day tie. The working-tree fix restricts candidates to the requested
  day and ranks team identities first; publication only breaks identity ties.
  A known exact but unpublished fixture blocks a weaker match.
- The optional standalone latency rerun was blocked by local permissions.
  No new latency number is claimed. Removal of its added identity assertion
  and a combined local commit covering that benchmark and lookup fix were
  also denied. The assertion and lookup changes are retained in the worktree;
  those denied actions were not retried.

## Independent final review and regression gate

The read-only reviewer examined the complete branch and working-tree diff.
Five findings were reproduced and addressed:

| Finding | Post-fix verification |
|---|---|
| An unpublished exact event lost to another team's published substring match. | The cache misses until the exact event is published; an equally matching orphan does not hide a single published hit. Lookup changes remain local and uncommitted as noted above. |
| Consecutive-day games could produce the wrong live odds. | `b5ad87c` checks the UTC kickoff day, including offsets that cross midnight. Off-date-only feeds and unresolved same-day doubleheaders are unavailable. |
| A malformed unsupported market discarded a valid quote from another bookmaker. | `b5ad87c` ignores unsupported market outcomes; the valid player's line and price survive. |
| An empty or omitted roster suppressed a requested refresh. | `6af926a` marks the lineup incomplete; both normalization-to-read cases request a refresh and retain the usable opposing lineup. |
| An explicitly missing field did not invalidate a requested parent group. | `08715a4` invalidates ancestor groups without invalidating a fresh sibling field. |

The complete suite passed **1,841** cases before review and **1,849** after
remediation (40 more than baseline): **zero failures, errors or skips**, 35.65 s
in the final run. Warnings fell from 49 to one upstream LangGraph pending
deprecation warning; none were suppressed. Repository Ruff, configured Pyright
and complete patch whitespace checks passed. A separate local upgrade check
reopened a pre-lease SQLite schema and verified the original job, its checkpoint
and an active retry survived.

Tests used an empty home, an allowlisted environment, temporary databases and
an OS rule denying outbound IP connections, including from subprocesses.
No provider credentials were needed.
