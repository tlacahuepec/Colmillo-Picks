# Changelog

All notable changes to Colmillo-Picks are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Catalog odds provider adapter (`TheOddsApiAdapter`) in `services/catalog/odds_provider.py` conforming to `CatalogProvider(Protocol)`, with live HTTP querying, quota tracking (`x-requests-remaining`), and hermetic deterministic replay (#248, #250).
- `MLBPropLinesPort` protocol in `skills/soccer-prop-picks/scripts/mlb_provider_ports.py` and `MLBPropLinesAdapter` in `skills/soccer-prop-picks/scripts/mlb_prop_lines_adapter.py` feeding observed pitcher and batter prop lines into `MLBCollectionService` and `MLBGameContext.prop_lines`.
- `BasketballPropLinesAdapter` in `skills/soccer-prop-picks/scripts/basketball_prop_lines_adapter.py` supplying structured points, rebounds, assists, and threes lines to `BasketballModule`.
- Odds provider proof of value and spike closure report in `docs/spikes/odds-provider-proof-of-value-2026-10-04.md` documenting 100% reduction in MLB scoring rejections.
- Unit test suites for odds provider and adapters (`tests/test_catalog_odds_provider.py`, `tests/test_mlb_prop_lines_adapter.py`, `tests/test_basketball_prop_lines_adapter.py`).
- Direct navigation links to child diagnostic operations from slate match run items on the Best Today page and API response (`match_run.operation_id`).
- Catalog staged rollout subsystem integration bridging team-based lookups via `CatalogStore.find_snapshot` and typed contract deserializers (`snapshot_from_dict`, `catalog_event_from_dict`, `canonical_ref_from_dict`).
- Multi-threaded scheduler and lease concurrency stress test suite in `tests/test_catalog_scheduler.py` verifying race-free claims, heartbeat renewal, and crash recovery.
- Field-level freshness policy test matrix in `tests/test_catalog_freshness.py` covering all TTL categories, hierarchical dotted prefixes, explicit `valid_until` overrides, and selective resource refreshes.
- Standalone benchmark tool `scripts/benchmark_catalog_reads.py` measuring cache hit lookup latency (~1.2ms p50, 1.4ms p95, >5,000x speedup over live LLM generation).
- Type-checking gate expansion in Pyright to cover `services/diagnostics.py`, `services/api/`, and `services/worker/` with zero errors (#359, #360).
- Schema regression test suite in `tests/api/test_db_schema.py` ensuring declarative model refactoring maintains exact table schema.
- Accessibility foundations for the React UI: skip link, tab panel linked to the selected tab, one `<h1>` per screen, labelled selects and sliders, named per-row actions, polite live regions for results and progress, and shared `PageHeader`, `StatusRegion`, `ProgressBanner`, `LoadingBlock`, `SelectableList`, `JsonBlock` and decorative-icon components in `frontend/src/components/Common/`.
- Keyboard-operable run, slate and operation lists (`aria-current` on the selected row), focusable report tables and code blocks, and "(opens in new tab)" hints on external links.
- Header API status that distinguishes *API Optimal*, *API Offline* and *API key rejected*, re-checks every 60 seconds and on browser online/offline events, and opens a new connection settings dialog with URL validation, show/hide key and a two-step "clear saved drafts" confirmation.
- React 19 error handling: root `onCaughtError`/`onUncaughtError`/`onRecoverableError` reporting, per-screen error boundaries that keep the rest of the app usable, a "new version available" reload prompt for stale lazy chunks, and per-tab document titles through `<title>`.
- Frontend regression suites: axe-core accessibility checks for every screen (`frontend/src/a11y.test.tsx`), WCAG AA contrast guards for the theme (`frontend/src/theme/theme.test.ts`), and unit tests for the API client resilience layer, formatters, safe storage, downloads and navigation.

### Changed
- Consolidated dependency updates across runtime packages (FastAPI >=0.142.2, SQLAlchemy >=2.0.52, Streamlit >=1.64.0, LangChain-Core >=1.6.2), dev tooling (Ruff 0.16.6), and CI GitHub Actions (checkout@v7, setup-python@v7, setup-buildx-action@v4, login-action@v4, build-push-action@v7).
- Wired `CatalogFirstReader` into slate orchestration dependencies in `services/api/main.py` with configurable rollout modes (`COLMILLO_CATALOG_READ_MODE`: `shadow` default, `catalog_first`, `live`) recording telemetry in match runs.
- Migrated SQLAlchemy declarative models (`PickRun`, `PickOutcome`, `PickJob`, `SlateRun`, `SlateJob`) in `services/api/db.py` to modern SQLAlchemy 2.0 `Mapped[T] = mapped_column(...)` annotations (#360).
- Made `LLMPostMatchStatsProvider` compatible with both positional and keyword argument `generate_structured` signatures.
- Frontend screens load lazily and framework code is split into `vendor-react` and `vendor-mui` chunks, cutting the initial JavaScript from a single 879 kB chunk to about 639 kB of cacheable files and removing the 500 kB build warning.
- Dark theme meets WCAG AA contrast (disabled text, primary button text, red status chips), adds a global keyboard focus ring and honours `prefers-reduced-motion`.
- Frontend API client adds request timeouts (30 seconds; 5 minutes for discovery, availability, audits and exports), a typed `ApiError` (`http`, `network`, `timeout`, `parse`), a "try again in N seconds" message for `429`, URL-encoded path and query values, and guarded `localStorage` access.
- Dates, durations, percentages and counts use shared formatters that show `—` instead of `Invalid Date` or `NaN`.
- Grounding Audit shows an indeterminate progress indicator instead of simulated progress, and the History page-size slider reloads the list when the thumb is released rather than on every step.
- `frontend/nginx.conf` serves hashed `/assets/` as immutable, serves `index.html` as `no-cache`, and returns 404 for missing assets instead of the app shell.

### Fixed
- Fixed silent `ImportError` in worker outcome resolution caused by importing nonexistent `get_llm_client` from `llm.client` (#359).
- MLB and basketball picks no longer use invented odds. Without `THE_ODDS_API_KEY`, `TheOddsApiAdapter` previously replayed bundled sample games and generated lines for any requested player, labelled as sportsbook offers. It now reports the provider unavailable, and replay requires `TheOddsApiConfig(replay=True)` (AUD-01).
- MLB scoring now receives player statistics. `MLBCollectionService` never called its player-stats port, so every MLB pick was scored without statistics and its direction defaulted to over. It now fetches each lineup batter's hitting stats and each probable pitcher's pitching stats from MLB StatsAPI, attaches them only when the person ID and name match, and maps them to the scorer's `*_per_game` and `*_last5_per_game` inputs (`mlb_player_stats.py`). Invalid values are dropped, not defaulted. `data_quality.stats_status` reports `ok`, `partial` or `unavailable` instead of a hard-coded `ok`. Baseball Gemini enrichment now asks for the same field names (AUD-02).
- Fixed `frontend/nginx.conf` not proxying `/stats` or `/availability`, so the Docker UI received `index.html` for hit-rate and availability requests.
- Fixed the header showing "API Optimal" while every data request failed with 401, because `/healthz` does not require the API key; a rejected key now shows *API key rejected* and opens the connection settings.
- Fixed Generate stopping its poll before fetching the finished report, which stranded the screen when that fetch failed; it now keeps watching until the report loads.
- Fixed Catalog refresh polling only while a job was `running` (a `queued` job counted as finished), failing on a single transient poll error, and continuing after leaving the screen.
- Fixed slow responses overwriting newer results in History, Diagnostics and Catalog after quick selection or filter changes.
- Fixed Diagnostics inventing a "3 ms" duration for operations without a recorded duration, and downloaded reports leaking their object URLs.
- Fixed History printing a stray `0` under the win rate when a run had no pushes or voids.
- Fixed the UI crashing in browsers that block `localStorage`.

## [0.9.0] — 2026-09-12

### Added
- Daily sports intelligence catalog foundation (#309–#326) with canonical contracts, local SQLite storage, provider ports, deterministic match importance scoring, LangGraph workflow, sport adapters (soccer, basketball, MLB, NFL), freshness management, and catalog-first read integration.
- In-app Diagnostics (#308) with correlated operation timelines, readable failure guidance, sanitized report downloads, separately authenticated technical details, bounded background diagnostic storage with retention, and reproducible local benchmark.
- NFL pregame player props and game bets (#307, #327, #333) across Generate, discovery, Best Today and history, with grounded sportsbook offers, city-only team resolution, and manual grading.
- LangGraph orchestration state graph (#253–#260) with state schema, modular nodes, and feature toggle.
- Grounding quality metrics, audit UI, and quality tiebreaker (#271–#273).
- Expanded basketball markets (#293) covering combos (PRA, rebs_asts, blks_stls), field goals, steals, blocks, and turnovers.
- Enforced Pyright type-checking baseline (#334) for typed catalog subsystems.
- Enforced Ruff project policy (#335) targeting Python 3.11 with 100-character line policy.
- Dependabot dependency update automation (#336) for GitHub Actions and pip packages.
- Repository governance audit (#337) documenting branch protection and ruleset controls.
- Bounded Gemini transport timeouts (20s deadline) and baseball reliability audit runner (#250, #343).
- Subject-aware picks and lossless sportsbook evidence in run-history JSON; nullable market lines are preserved.
- Basketball module skeleton, data collection layer, report explanations, and core prop scoring.
- Baseball module skeleton, domain model foundation, and StatsAPI collection adapters.
- Sport-aware market registry and multi-sport run ledger fields.
- App version and channel metadata with API health version endpoint.
- Branch-aware CI workflow and GitHub release workflow.
- Changelog validation script.
- Gemini-backed missing-input enrichment fallback for basketball and baseball.

### Changed
- NFL collector exceptions now preserve their classified causes and fail explicitly; valid empty analyses use a distinct `no_picks` outcome.
- Logs, Sentry events, and diagnostic exports exclude raw research payloads and credentials, including under legacy provider debug flags.
- Basketball scoring now rejects missing prop lines instead of producing zero-line picks.
- Sport module registry initialization is lazy so runtime provider wiring reflects current environment.
- Soccer collection now disables deterministic lineup, player, odds, fixture, and weather fallbacks unless demo fallback is explicitly enabled.
- International fixture handling now safely coerces standings fields and unifies prompt formats (#304).
- Match discovery and Best Today slate generation are now timezone-aware and filter past matches (#263, #265, #288).


## [0.3.0] — 2026-05-20

### Added
- Multi-sport pipeline runner
- Shared provider interfaces
- Sport-aware pick request model
- Generic SportModule interface with SoccerModule
- Run ledger with steps, picks, and history endpoints
- Gemini AI provider for enrichment
- PrizePicks availability adapter

### Changed
- Removed API-Football provider (replaced with Gemini)
- Simplified .env to require only GEMINI_API_KEY

## [0.2.0] — 2026-05-10

The MVP iteration: the deterministic CLI pipeline is now wrapped in a
FastAPI service, fronted by a Streamlit UI, persisted in SQLite, and
deployable to Render (or any container host) via Docker. Auth is a single
shared `X-API-Key`. See [README.md](README.md) for usage.

### Added — Phase A · Service-ize the pipeline (Stories 1–3)

- New `services/api/main.py` FastAPI app exposing the pick pipeline as HTTP.
  - `POST /picks` — accepts `match_query`, optional `league`/`league_id`/`season`,
    `top_n`, `use_llm`/`llm_provider`/`llm_model`, fixture provider overrides,
    and `allow_deterministic_fallback`.
  - `GET /healthz` — open endpoint reporting which provider credentials are
    configured (boolean flags, no secret values).
  - `GET /picks` and `GET /picks/{id}` — list and replay persisted runs.
- Extracted `build_dependency_bundle` from the CLI into
  `skills/soccer-prop-picks/scripts/dependency_bundle.py` so both CLI and
  HTTP entry points share the same dependency factory without argparse
  side effects.
- `services/api/middleware.py`:
  - `APIKeyAuthMiddleware` — fails closed (503) when `COLMILLO_API_KEY` is
    unset; rejects mismatched keys with 401. Bypasses `/healthz`, `/docs`,
    `/openapi.json`, `/redoc`.
  - `RequestLoggingMiddleware` — emits one structured JSON log per request
    with `request_id`, `method`, `path`, `status_code`, `latency_ms`. Echoes
    inbound `X-Request-Id` headers back on the response.
- `services/api/logging_config.py` — `JsonFormatter` that promotes `extra=`
  fields to top-level JSON keys; `configure_json_logging()` is idempotent.
- CORS middleware activates only when `COLMILLO_UI_ORIGIN` is set
  (comma-separated allowlist).
- `services/api/db.py` — SQLAlchemy 2.0 model `PickRun` (table
  `picks_history`) on SQLite. `configure_engine()` rebuilds the global
  engine for tests; `init_db()` runs `create_all` at app startup.
  `_safe_request_payload` strips auth-related keys before persisting.

### Added — Phase B · Streamlit UI (Stories 4–5)

- `services/ui/api_client.py` — synchronous httpx client
  (`PicksAPIClient`, `APIClientConfig`, `APIError`). Reads `COLMILLO_API_URL`,
  `COLMILLO_API_KEY`, `COLMILLO_API_TIMEOUT` from env. Raises `APIError`
  with the API's `detail` payload on non-2xx responses.
- `services/ui/app.py` — single-file Streamlit app with sidebar nav between
  **Generate** and **History** pages.
  - Generate: form with match query, league, season, top-N slider, fixture
    provider radio, deterministic fallback toggle, optional LLM block.
  - History: paginated list of past runs with per-row status badges; clicking
    a row replays the stored markdown without re-running the pipeline.

### Added — Phase C · Deployable (Stories 6–7)

- `Dockerfile.api` and `Dockerfile.ui` (both `python:3.11-slim`).
- `docker-compose.yml` with `api` + `ui` services, named volume
  `colmillo-data` mounted at `/var/data`, and a healthcheck on `/healthz`.
- `render.yaml` — Render Blueprint for two `runtime: docker` web services
  on the `starter` plan with a 1 GiB persistent disk for SQLite. UI receives
  the API URL via `fromService` resolution.
- `.github/workflows/ci.yml` — GitHub Actions:
  - `test` job: Python 3.11 + `pytest -q`.
  - `docker-build` job: `buildx` build of both images and a smoke test
    (`curl /healthz`) of the API container.
- `.env.example` — documents every supported environment variable.
- `requirements.txt` and `requirements-dev.txt`.
- `.gitignore` updated to exclude `data/`, `*.db`, `*.db-journal`,
  `*.sqlite*`.

### Added — Phase D · Hardening (Stories 8–10)

#### Story 8 — async pick generation

- `POST /picks` is now **async**: it validates the request synchronously,
  persists a `pending` row, schedules a `fastapi.BackgroundTasks` worker, and
  returns **`202 Accepted`** with `{id, status, created_at}`.
- The background worker runs the pipeline and updates the row to either
  `success` (full payload) or `failed` (with `error_stage` + `error_message`).
- New endpoint **`GET /picks/{id}/status`** returns a lightweight body
  `{id, status, error_stage, error_message, latency_ms}` for polling.
- `GET /picks/{id}` now also surfaces `status`, `error_stage`,
  `error_message`. List items include `status`.
- `services/api/db.py` adds columns `status`, `error_stage`, `error_message`
  on `picks_history`. A lightweight forward migration
  (`_ensure_added_columns`) issues `ALTER TABLE ADD COLUMN` on existing
  SQLite files at startup so deployed databases pick up the schema with no
  manual SQL.
- New helpers `create_pending_pick_run`, `mark_pick_success`,
  `mark_pick_failed` replace the previous sync `record_pick_run`.
- UI: Generate page now submits, then calls
  `PicksAPIClient.wait_for_pick(...)` (polls `/status` every 1.5 s until
  terminal) and renders the resulting payload; failures are surfaced inline.

#### Story 9 — outcome capture & hit rate

- New `pick_outcomes` table (`PickOutcome` model) with `pick_id`, `rank`,
  `player`, `market`, `result` (`win|loss|push|void`), `recorded_at`.
- `POST /picks/{id}/outcomes` — accepts `{outcomes: [{rank, player, market,
  result}]}`. Returns 201 with the persisted rows. 404 when the pick is
  unknown; 422 when `result` is not in the allowed set.
- `GET /picks/{id}/outcomes` — returns all recorded outcomes for a pick.
- `GET /stats/hit-rate?since=ISO8601` — aggregate counts and a hit rate
  over decided outcomes (`win` / (`win` + `loss`)). `push` and `void` are
  excluded from both numerator and denominator.
- UI: history detail page now includes an outcome capture form (one row per
  scored pick) and shows a previously-recorded outcomes table; the sidebar
  shows a global hit-rate metric.

#### Story 10 — observability, rate limits, admin stats

- `services/api/rate_limit.py` — small in-memory fixed-window
  `RateLimiter` (no extra dependency). Configured via
  `COLMILLO_RATE_LIMIT_PER_HOUR` (default `30`; `0` disables). Limited
  requests return `429` with a `Retry-After` header and a JSON body
  `{detail, retry_after_seconds}`.
- Admin gate on the `/admin/*` route prefix in `APIKeyAuthMiddleware`:
  requires `COLMILLO_ADMIN_API_KEY` to be set (else 503) and the request to
  carry a matching `X-Admin-API-Key` header (else 403).
- `GET /admin/stats` — returns `total_runs`, `by_status`,
  `avg_success_latency_ms`, `recent_failures` (last 5), and
  `outcomes_recorded`.
- `services/api/sentry.py` — `init_sentry_if_configured()` activates
  Sentry only when both `SENTRY_DSN` is set **and** `sentry-sdk` is
  installed; called from the FastAPI factory. Optional knobs:
  `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE`.
- `requirements.txt` adds `sentry-sdk>=2.0,<3.0` so the integration is one
  env-var flip away in production.
- `.env.example` and `render.yaml` updated with `COLMILLO_RATE_LIMIT_PER_HOUR`,
  `COLMILLO_ADMIN_API_KEY`, `SENTRY_DSN`, `SENTRY_ENVIRONMENT`,
  `SENTRY_TRACES_SAMPLE_RATE`.

### Changed

- `pipeline_service.run_pipeline_with_payload(request, deps)` is the new
  integration seam used by both the CLI and the FastAPI worker. The old
  `run_pipeline(...)` wrapper still works and continues to return just the
  rendered markdown.
- The synchronous response contract for `POST /picks` is gone. Clients that
  used to consume the rendered payload directly from the POST response must
  now follow up with `GET /picks/{id}/status` (poll) and then
  `GET /picks/{id}` for the full payload, or use `PicksAPIClient.wait_for_pick`.
- Pipeline failures no longer surface as HTTP 4xx/5xx on the POST. They are
  persisted as a `failed` row and exposed via the status endpoint. Synchronous
  4xx is reserved for request validation and dependency-bundle config errors
  (e.g. missing provider credentials).
- The picks-history schema gained `status`, `error_stage`, `error_message`
  and a sibling `pick_outcomes` table. SQLite databases created before
  v0.2.0 are migrated transparently on app startup.

### Deprecated / Removed

- `services.api.db.record_pick_run(...)` — replaced by the
  `create_pending_pick_run` / `mark_pick_success` / `mark_pick_failed` trio.

### Tests

- 191 tests pass (was 175 before Phase D).
- New: `tests/api/test_phase_d_endpoints.py` (status polling, outcomes,
  hit rate, admin stats, rate limit, Sentry skip).
- Updated: `tests/api/test_picks_endpoint.py` and `tests/ui/test_api_client.py`
  for the 202-async contract.

[0.2.0]: https://github.com/your-org/Colmillo-Picks/releases/tag/v0.2.0
