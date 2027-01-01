# Defect and Constitution compliance audit — 2026-12-31

Scope: independent defect hunt with regression tests, plus a compliance review
against [Engineering Constitution](https://github.com/tlacahuepec/Constitution)
v2.1. The Constitution lists Colmillo-Picks as a **Tier 4 (Production / Public)**
project, so every Tier 4 standard applies.

Baseline: commit `6669f72` (import of `9170109`). Branch:
`agents/defect-identification-regression-tests`.

Two parallel agents own other areas: React 19 UX and accessibility
(`frontend/**`), and FastAPI, catalog and database reliability
(`services/api/**`, `services/catalog/**`). To avoid conflicts, this change fixes
defects only in the pick pipeline (`skills/soccer-prop-picks/scripts`) plus one
call site in `services/worker/main.py`. It adds tests only as new files under
`tests/regression/`. Defects in the other areas are listed for their owners.

## Verification

| Check | Before | After |
| --- | --- | --- |
| `pytest -q` | 1805 passed | 1857 passed (52 new regression tests) |
| `ruff check .` | Clean | Clean |
| `pyright` | 0 errors | 0 errors |

Every regression test failed against the baseline for the reason described
below, then passed after the fix. Characterization cases in the same files pin
the behavior that must not change.

## Defects fixed

| ID | Severity | Location | Defect and impact | Regression tests |
| --- | --- | --- | --- | --- |
| DEF-01 | High | `run_match_pick_pipeline.parse_match_query` | A bare hyphen was tried as the team separator before ` vs ` and ` v `. `Paris Saint-Germain - Lyon` became `Paris Saint` / `Germain - Lyon`, and `psg vs saint-etienne` became `Psg Vs Saint` / `Etienne`. Every hyphenated club name broke fixture lookup in the CLI and in the API's `match_query` path. | `test_regression_match_query_parsing.py` |
| DEF-02 | Medium | `normalizers.normalize_team_name`, `_normalize_team_name` | `str.capitalize` lowercased deliberate casing: `PSG` became `Psg` and `AC Milan` became `Ac Milan` in prompts, reports and history. Words that already contain a capital are now kept as typed. Lowercase input such as `psg` still becomes `Psg`, as an existing test asserts. | Same file |
| DEF-03 | High | `baseball_scoring._check_missing_data` | The scorer read only `player_type`, but `BaseballModule` tags players with `type`. Every pitcher prop was flagged `missing_data` (no batting order) and capped at `low` confidence, even with complete stats. | `test_regression_baseball_pitcher_scoring.py` |
| DEF-04 | High | `outcome_resolver`, `services/worker/main.py` | The post-match stats prompt said `Match: pick-<uuid>`, with no teams, sport or date. The grounded LLM could not identify the game, so automated grading could use the wrong box score. The worker now sends the stored match title, sport, competition and UTC kickoff. | `test_regression_outcome_grading.py`, `test_regression_worker_resolution.py` |
| DEF-05 | Medium | `OutcomeResolver.resolve` | Stats were matched on exact `(player, market)` strings. A reply of `Hits` for `hits` recorded a `void`, and recorded picks are never resolved again. Matching now ignores letter case and spacing. | `test_regression_outcome_grading.py` |
| DEF-06 | Medium | `ResolutionResult.from_comparison`, `mlb_settlement.grade_prop` | Any direction other than the exact string `over` was graded as under, so `Over` with a winning stat was recorded as a loss. Directions are now case-insensitive, and ungradable directions are `void`. | Same file |
| DEF-07 | Low | `OutcomeResolver.resolve` | Postponed games returned `void` results but never recorded them, contrary to the module contract. | Same file |
| DEF-08 | Medium | `llm/langgraph_enrichment.py`, `pipeline_service.py` | With `COLMILLO_USE_LANGGRAPH=true`, invalid model output skipped the fallback and was stamped "LLM enrichment applied.". Every graph fallback also reached the pipeline as `llm_status=success`, yet the README tells users to trust `LLM status: success`. Fallback payloads are now flagged and reported as failed. | `test_regression_langgraph_enrichment_status.py` |
| DEF-09 | Low | `mlb_prop_lines_adapter.get_prop_lines` | One malformed line (for example `"N/A"`) made the whole response unavailable, so the game was rejected for missing prop lines. Bad lines are now skipped, as the basketball adapter already does. | `test_regression_mlb_prop_lines_adapter.py` |
| DEF-10 | Low | `slate_ranking` | A NaN score made Best Today ordering depend on input order, which breaks the documented determinism. `risk_flags: null` crashed, and a single string flag was split into characters. | `test_regression_slate_ranking.py` |

## Defects found but not fixed here

These need a product decision or belong to another agent's area.

| ID | Severity | Location | Finding | Suggested action |
| --- | --- | --- | --- | --- |
| OPEN-01 | High | `llm_lineup_provider._map_response` | Soccer "market lines" are synthesized as 90% of the LLM's own baseline, so the edge is an artifact of that formula. A reproduction scored 5 of 5 picks `over`. | Source real soccer prop lines, or at least flag synthesized lines as a risk and label them in the report. |
| OPEN-02 | Medium | `normalizers.normalize_player` | Missing lines default to 20.5 passes and 1.5 shots, and `tests/test_collect_match_input_units.py` asserts this. It contradicts the 0.9.0 change that rejects missing basketball lines. | Decide whether soccer should reject missing lines too. |
| OPEN-03 | Medium | `run_match_pick_pipeline._normalize_match_date` | `today` and `tomorrow` resolve in UTC, so a US user late in the evening gets the next day's date. | Choose a reference timezone; `COLMILLO_TIMEZONE` already exists for the UI. |
| OPEN-04 | Medium | `services/worker/main.py::_attempt_resolution` | `float(entry.get("line", 0))` raises on a null line (nullable lines are preserved since 0.9.0). That blocks resolution of the whole run on every cycle. A missing line is graded against 0. `no-bet` recommendations are graded too and count toward the hit rate. | Worker owner: skip lines that can't be graded, and define the hit-rate population. |
| OPEN-05 | Low | `services/worker/main.py::run_resolution_cycle` | It counts a pick as resolved even when nothing was recorded, and the error branch performs a no-op `session.add(run)`. | Worker owner. |
| OPEN-06 | Medium | `services/catalog/odds_provider.py::_normalize_live_data` | When no live event matches the requested teams, it returns `data[0]`, which is another game's odds. | Already being fixed on `agents/improve-fastapi-catalog-reliability` (`306fc1a`, "Reject unrelated odds fixtures"). Confirm after merge; no action here. |
| OPEN-07 | Medium | `scripts/audit_grounding_quality.py` | Attempts are labelled with temperatures, but `enrich_missing_inputs` hardcodes `temperature=None`. The "Consistency (CV)" figures in `docs/audits/baseline-grounding-quality.md` therefore measure repeat calls at the default temperature. | Use `enrich_missing_inputs_best_of_n`, then re-baseline. |
| OPEN-08 | Low | `llm/langgraph_flow.SimpleLangGraphFlow` | It hides provider errors in the same way as DEF-08, but the production dependency bundle never reaches it. | Apply the DEF-08 flag or remove the class. |
| OPEN-09 | Medium | `sport_module.py` lines 181 and 251 | `except Exception: pass` and a silent fallback to an unconfigured `BaseballModule()` hide provider-wiring failures. | Log the classified error, and fail fast when fallback isn't allowed. |
| OPEN-10 | Low | `basketball_prop_lines_adapter.get_prop_lines` | Home and away come from a `set`, so their order varies between processes; impact is limited because team matching is symmetric. Every exception is swallowed without logging. | Pass home and away explicitly, and log failures. |

## Constitution v2.1 compliance (Tier 4)

Status: Pass, Partial, Fail, or N/A (not verifiable in this workspace).

| Area | Status | Evidence |
| --- | --- | --- |
| Repository structure | Partial | README, CHANGELOG (Keep a Changelog) and `.env.example` are present. Missing: README tier declaration (§0 step 4), `CONTRIBUTING.md` (the contributor playbook partly covers it), and agent files (`CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`, `.cursorrules`). The PR template's verification section lists `./gradlew test` and `connectedAndroidTest` instead of pytest, ruff, pyright and npm. |
| Branch protection | N/A | This workspace has no remote. The 2026-09-12 governance audit verified protection and left decisions open. |
| CI/CD | Partial | Lint, tests, Pyright, frontend build and tests, Docker build, CodeQL and Dependabot all run. Gaps: no format check (`ruff format --check` would reformat 230 of 373 files), no coverage gate, no secret-scanning step, and CodeQL scans Python only, not TypeScript or Actions. |
| Verification-first | Partial | 1805 tests with a unit-heavy pyramid. Gaps: no coverage measurement or `--cov-fail-under=80`; tests live inside the production tree (`skills/soccer-prop-picks/scripts/tests`). |
| Code quality and SOLID | Fail | In production Python, 13 of 126 files exceed the 500-line ceiling (`services/api/main.py` 1959, `services/ui/app.py` 1262, `services/api/db.py` 1008). 83 functions exceed 50 lines (`create_app`: 580 lines, complexity 67). 45 functions exceed complexity 10, and 40 nest deeper than 3. Undocumented public APIs: 18 modules, 187 classes, 199 functions, 237 methods. |
| No suppressions | Fail | `E501` is ignored project-wide (869 long lines in production code). There are 54 `# noqa` (49 are E402 caused by `sys.path` imports), 7 `type: ignore`, and 5 `pragma: no cover`. |
| Folder standards | Fail | `skills/soccer-prop-picks` is a kebab-case, non-importable Python tree named after one sport but hosting four. Adapters in it import `services.catalog`, which inverts layering. `frontend/src/components/Common/` is a catch-all folder. The worker imports private helpers from the API presentation module. |
| Security | Partial | No secrets are tracked (only a fake test key) and `.env` is untracked. Pydantic validates input, SQLAlchemy parameterizes SQL, and markdown renders without raw HTML. Gaps: `Dockerfile.api` runs as root, and its "multi-stage" comment is wrong (one `FROM`). |
| Error handling and logging | Partial | Domain exceptions, a JSON log formatter and `X-Request-Id` propagation are present. Gaps: 92 broad `except Exception` handlers, at least 14 of which neither log nor re-raise; no RFC 7807 problem-details envelope; 84 `print` calls in production paths, mostly scripts. |
| Documentation | Partial | Extensive guides, runbooks, CHANGELOG and FastAPI OpenAPI. Gaps: no ADRs (`docs/adr/`), no OpenAPI drift check, and the only incident record is a raw crash log rather than a post-mortem. |
| Python and TypeScript extensions | Partial | Ruff (narrow rule set), Pyright in `basic` mode (the whole pipeline under `skills/` is excluded), and `tsconfig` `strict: true` with Vitest. Gaps: no pytest-cov, unlocked `>=` dependency ranges, no ESLint/Biome/Prettier, and npm instead of pnpm. |
| Tier 4 operations | Fail | `/healthz` exists but `/readyz` doesn't. Render auto-deploys with no staging, canary or automated rollback. There are no automated WCAG 2.1 AA checks (no axe tooling). |
| Agent instructions | Fail | `docs/agent-workflow.md` is useful but doesn't cite Constitution v2.1 or its immutable rules, and the standard agent files are absent. |

## Recommended order

1. Merge DEF-01 to DEF-10, then decide OPEN-01 and OPEN-04, since both skew
   picks or hit rates.
2. Correct the PR template commands, declare the tier in the README, and add the
   Constitution agent templates.
3. Add `pytest-cov` with a fail-under gate, extend CodeQL to
   `javascript-typescript` and `actions`, and run a one-off `ruff format` before
   enforcing `--check`.
4. Replace silent broad catches with logged, classified errors. Add an RFC 7807
   handler and `/readyz`.
5. Record ADRs for the LangGraph toggle, catalog-first reads and SQLite
   persistence.
6. Plan structural work as separate refactoring PRs: split `create_app` into
   routers, and make the pipeline an importable package to remove the 49 E402
   suppressions (Strangler Fig / Expand-Contract).

## Integration notes

Files changed by this branch:

- `skills/soccer-prop-picks/scripts/`: `run_match_pick_pipeline.py`,
  `normalizers.py`, `baseball_scoring.py`, `outcome_resolver.py`,
  `mlb_settlement.py`, `llm/langgraph_enrichment.py`, `pipeline_service.py`,
  `mlb_prop_lines_adapter.py`, `slate_ranking.py`
- `services/worker/main.py`: two hunks (an import and the `resolve` call)
- New: `tests/regression/` and this report

`CHANGELOG.md` and `README.md` are deliberately unchanged, to avoid conflicting
edits to `[Unreleased]` across the parallel branches. Proposed entries for the
integrator, under `### Fixed`:

- Match queries keep hyphenated team names intact and preserve deliberate capitalization (`PSG`, `AC Milan`).
- MLB pitcher props are no longer flagged as missing data or capped at low confidence.
- Automated outcome grading identifies the match, matches stats regardless of letter case, grades directions case-insensitively, and records postponed voids.
- LangGraph enrichment reports invalid output and provider failures as failed fallbacks instead of success.
- One malformed MLB prop line no longer discards the other lines; slate ranking tolerates NaN scores and non-list risk flags.
