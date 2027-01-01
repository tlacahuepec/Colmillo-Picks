# P0 remediation handoff — 2026-12-31

Branch: `agents/improve-fastapi-catalog-reliability`. This handoff continues the
backend branch and records the fixes for the four P0 findings of the independent
correctness audit (`AUD-01` to `AUD-04`, recorded on
`agents/defect-identification-regression-tests` in
`docs/audits/2026-12-31-correctness-audit-phase-two.md`).

Ground rules for this work:

- Each finding was reproduced on this branch as a failing test before the fix
  (TDD), then committed separately after the full suite and Pyright passed.
  Ruff passed for AUD-01. From AUD-02 on, the permission policy blocked Ruff
  because the only installed copy lives in the sibling QA worktree's virtual
  environment; each section records the manual check used instead.
- Tests are deterministic: recorded fixtures, in-memory fakes or `httpx`
  mock transports. No API key is read and no paid service is called.
- No scoring formula or product policy was invented. Open design questions are
  listed at the end for a product decision.
- The uncommitted one-line change in `scripts/benchmark_catalog_reads.py`
  belongs to the earlier backend work and was left untouched.

Baseline before this work: 1849 passed; Ruff and Pyright clean.

## Status

| Finding | State | Commit |
|---|---|---|
| AUD-01 invented odds without an API key | Fixed | `14bff08` |
| AUD-02 MLB statistics never reach scoring | Fixed | `2c9e130` |
| AUD-03 automatic grading never runs | Reproduced; fix written but blocked, not committed | — |
| AUD-04 direction- and edge-blind scoring | Reproduced; needs a product decision | — |

P1 provenance and validation findings (AUD-06 to AUD-08) were not started.

### Read first: uncommitted files in this worktree

The permission policy declined some edits partway through AUD-03 and AUD-04,
then also declined undoing them. These files are uncommitted and none of them
is part of a commit:

| File | State | What to do |
|---|---|---|
| `services/api/main.py` | Stray 7-line hunk in `_execute_pipeline_job_inner` that calls `verified_kickoff_utc` without importing it. Every successful job fails with `NameError` (31 tests fail). | Either add `from services.api.scheduled_kickoff import verified_kickoff_utc` beside the other `services.api` imports to finish AUD-03, or discard it with `git restore services/api/main.py`. |
| `services/api/db.py` | `mark_pick_success` gained an optional `scheduled_kickoff_utc` argument that it stores. | Keep it to finish AUD-03; otherwise `git restore services/api/db.py`. |
| `services/api/scheduled_kickoff.py` | New AUD-03 helper (verified start times). Unused by committed code. | Keep it to finish AUD-03. |
| `tests/api/test_verified_kickoff_grading.py` | AUD-03 tests. 17 helper tests pass; the 3 job-to-worker tests fail with the `NameError` above. | Keep it to finish AUD-03. |
| `tests/test_mlb_nba_recommendation_gate.py` | RED tests for the declined AUD-04 gate; imports the never-created `recommendation_gate`, so pytest stops at collection. | Delete it unless the product decision adopts that gate. |
| `scripts/benchmark_catalog_reads.py` | Earlier backend work, untouched. | Owner's call. |

With the import added, the working tree is the complete AUD-03 fix described
below. It has not passed the full suite in that state.

## AUD-01 — No invented odds when the API key is missing

Reproduced: without `THE_ODDS_API_KEY`, `TheOddsApiAdapter.fetch` replayed the
bundled sample games. A Cubs v Cardinals request returned the sample Yankees v
Red Sox lines as `available`, and an unknown player received generated hits,
strikeouts and total-bases lines labelled as The Odds API / DraftKings offers.
Both pick adapters (MLB and basketball) consumed them.

Fix (`services/catalog/odds_provider.py`):

- Replay is opt-in: `TheOddsApiConfig(replay=True)`. An explicit replay request
  never calls the API, even when a key is present in the environment.
- With no key and no replay request, `fetch` returns `unavailable` with
  `error_category=authentication`, `retryable=False` and no facts, and logs
  `odds_api_key_missing`.
- The environment key no longer drops other config fields when it is merged.

Effect: MLB and basketball runs without a key now fail with the existing
explicit missing-prop-lines error instead of producing picks priced on sample
data. Tests that intend replay now request it explicitly; before, they passed
`api_key=None`, which would have reached the paid API whenever a key was set.

Documentation: `THE_ODDS_API_KEY` is now in `.env.example` and the README
configuration table. `.env.example` also notes that the advertised `MLB_*`
provider and cache variables are not read by any code. The 2026-10-04 odds proof
of value has a correction note: its results were measured on replayed samples.

Evidence: `tests/test_odds_live_data_guard.py`.

## AUD-02 — MLB scoring receives validated player statistics

Reproduced with the recorded StatsAPI fixtures (Red Sox at Yankees, game
717465, 2026-06-15): live collection made no `people` requests, no player
reached the scorer with any `*_per_game` input, and every pick was flagged
`missing_data` with its direction defaulted to `over`. The adapter would also
have mixed groups: it hydrated hitting and pitching together, kept whichever
season group came last, ignored `season` and never checked that the returned
person was the one requested. Baseball Gemini enrichment asked for
`batting_avg`, `hits_last5`, `k_rate` and similar names that the scorer never
reads, and the prompt did not name any field (the baseball guidance was empty
and `required_fields_per_market` is not used to build prompts).

Fix:

- `mlb_player_stats.py` (new) maps a StatsAPI record to the scorer's inputs,
  following `docs/mlb-architecture.md` ("rate stats … season + last-5"):
  `*_per_game` = season total / `gamesPlayed`; `*_last5_per_game` = mean of
  the five most recent valid games dated before the game, or of every valid
  game when fewer were played (the NFL scorer's precedent). Batters get hits,
  total bases, runs, RBI, home runs, walks and strikeouts; pitchers get
  strikeouts, walks and outs (innings notation `6.2` = 20 outs). Negative,
  non-integer, non-finite, boolean or string counts, malformed innings
  (`6.3`), zero or invalid games played, malformed dates and logs on or after
  the game date are dropped. Nothing is defaulted, so the scorer still flags
  genuinely missing inputs.
- `StatsAPIPlayerStatsAdapter.get_player_stats` takes `group` (`hitting` or
  `pitching`), requests and parses only that group, passes `season` to the
  hydrate, returns `player_name`, and rejects a response for another person
  (`player_mismatch`). The port signature gained `group`.
- `MLBCollectionService.collect` fetches each lineup slot (hitting) and
  probable pitcher (pitching) once per ID and group, for the game's season.
  Stats attach to a slot only when the record's person ID and normalised name
  match, so the recorded schedule's second pitcher, listed under Gerrit Cole's
  ID, gets nothing. The first transport failure stops further requests, so an
  outage costs one timeout instead of one per player. `provider_status.stats`
  (previously hard-coded `ok`) is `ok`, `partial` or `unavailable` and is
  exposed as `data_quality.stats_status`.
- `baseball_module._context_to_scoring_input` merges the attached stats.
- The baseball enrichment config requests the scorer's field names and the
  system prompt lists each one with its definition.

Verification: `tests/test_mlb_statistics_wiring.py` (20 tests). The recorded
game now gives Aaron Judge 78/65 hits per game and 5/3 over his three logged
games, so his hits pick is projected `under` 2.5 with no `missing_data` flag;
Gerrit Cole's pitcher-outs pick is projected `under` 21.5 from 20.5 outs over
his last two starts. Two existing fakes (`tests/test_mlb_collection.py`,
`tests/test_mlb_provider_ports.py`) were updated to the new port signature.
Full suite 1873 passed; Pyright 0 errors. Ruff was blocked (see ground rules);
the changed files were checked by hand against the configured rule set
(`E4`, `E7`, `E9`, `F`) and with an AST scan for unused imports.

Limits and dependencies:

- Pitcher picks on this branch are still flagged `missing_data`, because
  `baseball_scoring._check_missing_data` reads only `player_type` while the
  module emits `type`. The QA branch fixes this as DEF-03; it is not duplicated
  here to avoid a conflicting second fix. Until it is merged, pitcher
  confidence stays `low`.
- Season totals are read at collection time. A re-run after the game includes
  that game in the season rate; only the recent-form window is cut off.
- The cutoff date is the UTC date of first pitch, as the bullpen and odds
  requests already use. For a late West Coast game this is the next calendar
  day, so a same-day doubleheader opener (or, in a re-run, the game itself)
  can count as recent form.
- `StatsAPISplitsAdapter` still returns season totals rather than handedness
  splits and remains unused; wiring it would add no information.
- Requests are sequential: about 20 small requests per game.
