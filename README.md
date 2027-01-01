# Colmillo-Picks

This project follows the [Engineering Constitution](https://github.com/tlacahuepec/Constitution).

Multi-sport AI pick assistant — generates ranked player props and NFL game bets with confidence levels, risk flags, grounding sources, and platform availability checks. Supports soccer, basketball, baseball (MLB), and NFL.

## Supported Sports

| Sport | Module | Markets | Status |
|-------|--------|---------|--------|
| Soccer | `score_player_props.py` | Passes, shots, tackles, cards | Production |
| Basketball | `basketball_scoring.py` | Points, rebounds, assists, 3PM | Production |
| Baseball (MLB) | `baseball_scoring.py` | Hits, HR, K, RBI, walks, total bases, pitcher outs | Production |
| NFL | `nfl_scoring.py` | Seven player props plus moneyline, spread, total | Pregame; grounded data required |

See `docs/mlb-architecture.md` for the full MLB pipeline documentation.

For NFL, select **NFL** on Generate or Best Today and choose **All**, **Player props**,
or **Game bets**. The existing Gemini search setup supplies data; no sports-data
subscription is required. Offers without provider search citations are excluded.
NFL scores are heuristic rankings, and outcomes are graded manually.
See [NFL support](docs/nfl-support.md) for markets, evidence requirements and limitations.

## Quickstart (CLI)

```bash
git clone https://github.com/tlacahuepec/Colmillo-Picks.git && cd Colmillo-Picks
pip install -r requirements.txt
cp .env.example .env       # add your GEMINI_API_KEY
python skills/soccer-prop-picks/scripts/run_match_pick_pipeline.py "arsenal - liverpool today"
```

PowerShell:

```powershell
$env:GEMINI_API_KEY = "your-gemini-key"
python skills/soccer-prop-picks/scripts/run_match_pick_pipeline.py "arsenal - liverpool today"
```

## How it works

1. **Parse** — Extracts teams, date, and competition from a natural-language match query
2. **Fixture lookup** — Resolves the real match via Gemini with search grounding
3. **Collect inputs** — Gathers lineups, odds, weather into a schema-validated payload
4. **Score** — Deterministic weighted scoring of player props (passes, shots)
5. **LLM enrich** (optional) — Gemini adds rationale, tactical fit, risk narratives
6. **Report** — Renders a markdown report with top picks, evidence, sources, and risk flags

## Local development (UI + API)

Both services auto-load `.env` from the project root via `python-dotenv`. No manual env exporting needed.

### Quality checks

Run the same checks required by CI from the repository root:

```powershell
.venv\Scripts\python.exe -m ruff check .
.venv\Scripts\python.exe -m pyright
.venv\Scripts\python.exe -m pytest -q
```

Pyright currently enforces basic checking for the typed catalog subsystem. New
production modules should be added to its configured scope as they become
type-clean; legacy dynamic scripts are not blanket-suppressed.

Ruff targets Python 3.11 and uses a 100-character formatting policy. CI
explicitly enforces import and syntax/error rules; existing `E501` debt is
tracked for a dedicated remediation rather than being hidden by a bulk rewrite.

The React UI has its own checks, which CI also runs:

```bash
cd frontend
npm ci
npm run build   # type-checks with tsc, then bundles with Vite
npm test        # Vitest + React Testing Library, including the axe accessibility suite
```

### Setup

```bash
pip install -r requirements.txt
cp .env.example .env
# Edit .env: add your GEMINI_API_KEY and set COLMILLO_API_KEY to any string
```

### Run

#### Quickstart: One-Command Full Stack (Recommended)

Start both the FastAPI backend (port 8000) and the modern React 19 UI (port 5173) with automated port management and process supervision:

```powershell
.\run-dev.ps1
```

Or on Windows CMD:
```cmd
run-dev.bat
```

*(Optional) Launch with the legacy Streamlit UI instead:*
```powershell
.\run-dev.ps1 -Streamlit
```

#### Manual Startup (Two Terminals)

**Terminal 1 — API (port 8000):**

```bash
uvicorn services.api.main:app --reload --port 8000
```

```powershell
uvicorn services.api.main:app --reload --port 8000
```

**Terminal 2 — Modern Web UI (Vite + React 19 + MUI):**

```bash
cd frontend && npm install && npm run dev
```

```powershell
cd frontend; npm run dev
```

*(Optional) Legacy Streamlit UI:*
```powershell
streamlit run services/ui/app.py --server.port 8501
```

Then open:
- **Modern UI (Default):** http://localhost:5173
- **Legacy UI (Deprecated):** http://localhost:8501
- **API docs (Swagger):** http://localhost:8000/docs

### Frontend accessibility and reliability

The React UI targets WCAG 2.2 AA, and the conventions below are enforced by tests so they do not regress:

- **Structure:** each screen renders one `<h1>` through `PageHeader`; `AppShell` provides the skip link, landmarks and a tab panel linked to the selected tab. Form controls, sliders and selects are labelled, and results and progress are announced through polite live regions (`StatusRegion`).
- **Icons:** import icons from `src/components/Common/icons.tsx`, which hides them from assistive technology; the UI never relies on an icon alone.
- **Keyboard and contrast:** the theme provides a visible focus ring for every control. `src/theme/theme.test.ts` fails when a palette change drops text below 4.5:1, and `src/a11y.test.tsx` runs axe-core against every screen (jsdom cannot compute contrast, so contrast is checked numerically in the theme test).
- **Resilience:** pages load lazily and sit behind error boundaries, so one crashed screen leaves the rest usable and a stale deployment offers a reload. API calls time out, `429` responses say when to retry, and failures surface as a typed `ApiError`. The header reports *API Optimal*, *API Offline* or *API key rejected*, and links to the connection settings dialog, which stores `COLMILLO_API_URL` and `COLMILLO_API_KEY` in the browser's `localStorage`.

## Project structure

```
frontend/                        Modern React 19 + MUI v6 web app (Vite)
  src/pages/                     6 full-parity screens (Best Today, Generate, History, Audit, Diagnostics, Catalog), lazy-loaded
  src/components/Common/         Shared accessible building blocks (PageHeader, StatusRegion, ErrorBoundary, SelectableList, icons)
  src/components/Layout/         App shell (skip link, tabs, API status) and connection settings dialog
  src/theme/                     Obsidian sports-intelligence dark theme (WCAG AA contrast guarded by tests)
  src/api/                       Full TypeScript client & schemas (timeouts, typed ApiError, connection settings)
skills/soccer-prop-picks/
  scripts/
    run_match_pick_pipeline.py   CLI entry point
    collect_match_inputs.py      Schema-validated input assembly
    score_player_props.py        Deterministic scoring engine
    render_pick_report.py        Markdown report renderer
    dependency_bundle.py         Provider wiring (shared by CLI + API)
    llm/                         LLM client adapters (Gemini, Grok, OpenAI)
    llm_fixture_provider.py      LLM-based fixture resolution
    llm_lineup_provider.py       LLM-based lineup resolution
    llm_odds_provider.py         LLM-based odds resolution
services/
  api/                           FastAPI REST service (port 8000)
  ui/                            Streamlit web UI (legacy, port 8501)
  catalog/                       High-throughput cross-sport catalog subsystem
  worker/                        Optional background job processor
templates/
  pick_report.md                 Report output template
tests/                           pytest suite (~950 tests)
```

## Configuration

All config is via environment variables. Copy `.env.example` to `.env` and fill in your keys.

| Variable | Required | Default | Purpose |
|----------|----------|---------|---------|
| `GEMINI_API_KEY` | **Yes** | — | Gemini LLM (fixture lookup, enrichment, grounding) |
| `COLMILLO_API_KEY` | For services | — | API authentication (`X-API-Key` header) |
| `COLMILLO_DB_PATH` | For services | `./colmillo.db` | SQLite database path |
| `COLMILLO_CATALOG_DB` | No | `data/catalog.db` under the repository root | Catalog used by both HTTP and slate reads; `COLMILLO_CATALOG_DB_PATH` is a fallback when unset. |
| `COLMILLO_API_URL` | For UI | `http://localhost:8000` | Where UI sends requests |
| `COLMILLO_UI_ORIGIN` | For API | `http://localhost:8501` | CORS allowlist |
| `OPENAI_API_KEY` | No | — | Alternative LLM provider |
| `XAI_API_KEY` | No | — | Grok/xAI LLM provider |
| `THE_ODDS_API_KEY` | For MLB and NBA prop lines | — | The Odds API key. Without it, MLB and basketball prop lines are unavailable and those runs fail with a missing-prop-lines error; sample odds are never substituted |
| `COLMILLO_RATE_LIMIT_PER_HOUR` | No | `30` | Per-key request quota |

See `.env.example` for the full list.

## CLI usage

```bash
# Basic (requires GEMINI_API_KEY in .env or environment)
python skills/soccer-prop-picks/scripts/run_match_pick_pipeline.py "juve - milan today"

# With options
python skills/soccer-prop-picks/scripts/run_match_pick_pipeline.py \
  "arsenal - liverpool 2026-05-03" \
  --league "Premier League" \
  --top-n 3

# Offline/demo mode (no API key needed)
python skills/soccer-prop-picks/scripts/run_match_pick_pipeline.py \
  "juve - milan today" --allow-deterministic-fallback

# Full LLM pipeline (fixture + enrichment + search grounding)
python skills/soccer-prop-picks/scripts/run_match_pick_pipeline.py \
  "bayern munich - vfb stuttgart 2026-05-23" \
  --fixture-provider llm --fixture-llm-provider gemini \
  --use-llm --llm-provider gemini
```

Match query format: `"home - away today|tomorrow|YYYY-MM-DD"`

`--top-n` controls how many top picks to return in the report (1–5, default 5).

### Smart run modes

| Intent | Flags |
|--------|-------|
| Fast demo (no API key) | `--allow-deterministic-fallback` |
| LLM fixture lookup only | `--fixture-provider llm --fixture-llm-provider gemini` |
| Full LLM (fixture + enrichment) | `--fixture-provider llm --fixture-llm-provider gemini --use-llm --llm-provider gemini` |

Verify LLM enrichment ran by checking the report includes:

- `LLM status: success`
- `provider=gemini`
- `latency_ms=` with a value greater than `0`

If you see `LLM status: not_requested`, the run included only deterministic scoring. Add `--use-llm --llm-provider gemini` to enable LLM enrichment.

### Diagnose a failed query

Open **Diagnostics** in the sidebar, or select **View diagnostics** on a pick or
slate. Filter by date, sport, outcome, service or ID, then select **Refresh
diagnostics**. The page explains the outcome, recorded stages and suggested next
action. Use **Prepare diagnostic ZIP** and **Download diagnostic ZIP** to share
a sanitized report. A UI timeout can leave a job running; check its status before
submitting again.

Diagnostics collect bounded metadata: timings, provider/model, counts, retries
and classified errors. Raw prompts, provider responses and credentials are
excluded, including when legacy debug flags are set. See the
[user and architecture guide](docs/diagnostics.md),
[implementation checklist](docs/diagnostics-implementation-plan.md), and
[validation record](docs/diagnostics-validation.md).

## API surface

Business endpoints require `X-API-Key`; `/admin` routes also require
`X-Admin-API-Key`. Health, version and API documentation are public.
`POST /picks` is async (returns 202, poll for completion).

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/healthz` | Health check + configured providers |
| POST | `/matches/discover` | Discover matches; a reusable result is scoped to the date, sports, limit, effective timezones, provider and model. |
| DELETE | `/matches/discover/cache` | Invalidate that same discovery request using its JSON body; validation is the same as for discovery. |
| POST | `/picks` | Enqueue a pick run (returns `202 {id, status}`) |
| GET | `/picks` | Paginated history |
| GET | `/picks/{id}` | Full payload + report |
| GET | `/picks/{id}/status` | Lightweight polling |
| POST | `/picks/{id}/outcomes` | Record outcomes (win/loss/push/void) |
| GET | `/catalog/events` | Enabled events ordered by start time, then event ID. Supports `sport`, inclusive `start_from`, exclusive `start_to`, `limit` (1–1000, default 100) and `offset`. |
| GET | `/catalog/settings` | Sport visibility and retained event counts |
| PUT | `/catalog/settings/{sport}` | Set visibility with `{"enabled": true}` or `{"enabled": false}` without deleting retained events |
| GET | `/stats/hit-rate` | Aggregate hit rate |
| GET | `/admin/stats` | Operational stats (requires `X-Admin-API-Key`) |

Catalog event pages apply visibility before pagination. The `catalog` counts in
the response describe all stored records, not just the visible page. Each new
snapshot, its event and its source observations commit together; retrying an
already stored snapshot ID leaves the current event and observations unchanged.

## Running tests

```bash
pytest -q
```

## Docker

Docker Compose packages both services for deployment. Useful for CI or if you don't want to manage Python locally.

```bash
cp .env.example .env   # fill in keys
docker compose up --build
```

The compose file overrides `COLMILLO_DB_PATH` and `COLMILLO_API_URL` to use container-internal paths and networking.

## Deployment (Render)

The repo includes `render.yaml` (Render Blueprint):

1. Push to GitHub
2. Render > New > Blueprint > connect repo
3. Set secrets in dashboard: `COLMILLO_API_KEY`, `GEMINI_API_KEY`
4. Auto-deploys on push to `main`

## Contributing

See the [Contributor Playbook](docs/contributor-playbook.md) for branching strategy,
release process, and agent development workflow.
