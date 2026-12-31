# P0 remediation handoff — 2026-12-31

Branch: `agents/improve-fastapi-catalog-reliability`. This handoff continues the
backend branch and records the fixes for the four P0 findings of the independent
correctness audit (`AUD-01` to `AUD-04`, recorded on
`agents/defect-identification-regression-tests` in
`docs/audits/2026-12-31-correctness-audit-phase-two.md`).

Ground rules for this work:

- Each finding was reproduced on this branch as a failing test before the fix
  (TDD), then committed separately after the full suite, Ruff and Pyright passed.
- Tests are deterministic: recorded fixtures, in-memory fakes or `httpx`
  mock transports. No API key is read and no paid service is called.
- No scoring formula or product policy was invented. Open design questions are
  listed at the end for a product decision.
- The uncommitted one-line change in `scripts/benchmark_catalog_reads.py`
  belongs to the earlier backend work and was left untouched.

Baseline before this work: 1849 passed; Ruff and Pyright clean.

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
