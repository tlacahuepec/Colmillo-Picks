# Correctness audit, phase two — 2026-12-31

Scope: an independent correctness audit of every supported sport (soccer,
basketball, baseball and NFL). It covers data provenance, fabricated inputs,
statistical validity, scoring assumptions, confidence calibration, time zones,
outcome grading, historical hit-rate accuracy and provider failure behavior.
Findings are reviewed against
[Engineering Constitution](https://github.com/tlacahuepec/Constitution) v2.1
(Tier 4).

Phase one is [2026-12-31-defects-and-constitution-compliance.md](2026-12-31-defects-and-constitution-compliance.md).

## Findings at a glance

| ID | Priority | Finding | Owner | Evidence |
| --- | --- | --- | --- | --- |
| AUD-01 | P0 | Without `THE_ODDS_API_KEY`, MLB and NBA picks use invented lines attributed to real sportsbooks | Catalog (backend branch), pipeline wiring | VM-01, VM-02 |
| AUD-02 | P0 | MLB scoring never receives player statistics; every pick defaults to "over" at low confidence | Pipeline | VM-05 |
| AUD-03 | P0 | Automated outcome grading never runs: no code sets the kickoff time it waits for | API (backend branch) | VM-23 |
| AUD-04 | P0 | Soccer, NBA and MLB scores ignore pick direction and edge size | Pipeline (scoring decision) | VM-15, VM-16 |
| AUD-05 | P1 | NBA and MLB ignore their configured minimum edge and confidence | Pipeline | VM-17 |
| AUD-06 | P1 | Unknown provenance is labelled "official" | Pipeline | VM-07 |
| AUD-07 | P1 | Soccer weather is constant sample data reported as a successful lookup | Pipeline | VM-08 |
| AUD-08 | P1 | "Market agreement" doesn't measure the prop market | Pipeline | VM-09, VM-10 |
| AUD-09 | P1 | Soccer LLM-path lines are 90% of the model's own projection (policy) | Pipeline | VM-11 |
| AUD-10 | P1 | Picks skipped once are never graded (dormant until AUD-03 is fixed) | Pipeline, API | VM-24 |
| AUD-13 | P2 | Players, lines and picks are joined by display name | Pipeline | VM-06 |
| AUD-15 | P2 | Provider and wiring failures are swallowed without a trace | Pipeline | VM-34 |
| AUD-17 | P2 | The worker crashes on null lines and grades missing lines against 0 (dormant) | Worker | VM-25 |
| AUD-18 | P2 | Tied scores are ordered by the provider's player order | Pipeline | VM-19 |
| AUD-11, 12, 14, 16, 19 | Policy | UTC dates, fixed grading delay, cross-sport comparability, moneyline price, hit-rate date filter | Product | VM-18, VM-26 |

## Status of this work

All five work packages are committed. Before the final phase-two commits the
full suite reported 1906 passed and 22 xfailed (no XPASS), and `ruff check .`
and Pyright were clean.

## Ground rules

- No product or scoring policy was changed. Where a defect needs a decision, the
  test states the invariant the product should meet and is marked `xfail`.
- `xfail(strict=True)` marks defects in pick-pipeline code
  (`skills/soccer-prop-picks/scripts`). When someone fixes one, the test passes
  unexpectedly and fails the run, so the marker must be removed deliberately.
- `xfail(strict=False)` marks defects whose fix belongs to files another branch
  owns (`services/api`, `services/catalog`, `services/worker`). A fix there is
  reported as XPASS without breaking the merge.
- Characterization tests pin a questionable policy so that changing it is a
  visible, reviewed decision rather than an accident.
- Every check is deterministic. It uses no network and no wall clock, and
  replaces only external I/O (LLMs, StatsAPI over HTTP, odds feeds) with fakes
  or recorded fixtures.

## How to reproduce

```bash
# All audit checks; xfail lines name the finding they document.
.venv/bin/python -m pytest tests/correctness_audit -rxX
# Show the actual failing assertion behind every documented defect.
.venv/bin/python -m pytest tests/correctness_audit --runxfail --tb=line
```

## Fixtures used

| Fixture | Kind | Used for |
| --- | --- | --- |
| `tests/fixtures/mlb/*.json` | Historical: recorded StatsAPI responses for Red Sox at Yankees, gamePk 717465, first pitch 2026-06-15T23:05:00Z | MLB end-to-end collection and scoring |
| `tests/conftest.py::sample_match_inputs` | Synthetic soccer match (Arsenal v Liverpool) | Soccer scoring, market agreement |
| `Deterministic*Provider` in `collect_match_inputs.py` | Synthetic soccer fixture, lineup, odds and weather | Stand-ins for the LLM providers |
| `TheOddsApiAdapter` replay data (`_REPLAY_MLB_FIXTURES`, `_REPLAY_NBA_FIXTURES`) | Bundled sample games | Default production odds path (AUD-01) |

## Verification matrix

Result legend: **Pass** — the product meets the check. **Defect** — the check
fails today (xfail test). **Pinned** — current policy is pinned by a
characterization test.

| Check | Sport | Dimension | Fixture | Result | Test |
| --- | --- | --- | --- | --- | --- |
| VM-01 Default odds adapter invents no lines for unknown players | MLB, NBA | Provenance | Replay | Defect AUD-01 | `test_correctness_audit_provenance.py` |
| VM-02 Unmatched game returns no other game's lines | MLB | Provenance | Replay | Defect AUD-01 | same |
| VM-03 Odds API key and replay behavior are documented | All | Provenance | `.env.example` | Pass (fixed here) | same |
| VM-04 Recorded game collects lineups, probable pitchers, UTC first pitch | MLB | Provenance, time zones | Historical | Pass | `test_correctness_audit_mlb_historical_fixture.py` |
| VM-05 Hitters are scored with statistics | MLB | Statistical validity | Historical | Defect AUD-02 | same |
| VM-06 One pick per player and market | MLB | Provenance | Historical | Defect AUD-13 | same |
| VM-07 Unknown provenance is not labelled "official" | MLB, NBA | Provenance | Synthetic | Defect AUD-06 | `test_correctness_audit_provenance.py` |
| VM-08 Synthetic weather is not reported as a real lookup | Soccer | Provenance | Production bundle wiring | Defect AUD-07 | same |
| VM-09 Single-source line does not claim full agreement | NBA | Scoring inputs | Synthetic | Defect AUD-08 | same |
| VM-10 Market agreement is per match, not per prop | Soccer | Scoring inputs | Synthetic | Pinned AUD-08 | same |
| VM-11 LLM-path lines are 90% of the model's projection | Soccer | Fabricated inputs | Synthetic | Pinned AUD-09 | same |
| VM-12 Identical inputs give identical output | All four | Determinism | Synthetic, NFL test builders | Pass | `test_correctness_audit_scoring_matrix.py` |
| VM-13 Scores stay within 0–1 and labels respect configured thresholds | Soccer, NBA, MLB | Calibration | Synthetic | Pass | same |
| VM-14 Confidence is capped at medium and the rationale disclaims probability | NFL | Calibration | NFL test builders | Pass | same |
| VM-15 An under against over-favourable context scores below its over mirror | Soccer, NBA, MLB | Statistical validity | Synthetic mirrors | Defect AUD-04 | same |
| VM-15 (control) | NFL | Statistical validity | NFL test builders | Pass | same |
| VM-16 A zero-edge candidate scores below a real edge | Soccer, NBA, MLB | Statistical validity | Synthetic mirrors | Defect AUD-04 | same |
| VM-16 (control) | NFL | Statistical validity | NFL test builders | Pass | same |
| VM-17 A zero-edge candidate is not recommended as a bet | Soccer, NFL | Scoring assumptions | Synthetic, NFL builders | Pass | same |
| VM-17 | NBA, MLB | Scoring assumptions | Synthetic mirrors | Defect AUD-05 | same |
| VM-18 Best Today ranks a zero-edge NBA candidate above an NFL pick with edge | Cross-sport | Calibration | Synthetic, NFL builders | Pinned AUD-14 | same |
| VM-19 The top pick doesn't depend on provider order when scores tie | All prop sports | Determinism | In-memory sport module | Defect AUD-18 | same |
| VM-20 Both graders agree with an independent oracle (18 cases) | Soccer, NBA, MLB | Outcome grading | Synthetic grid | Pass | `test_correctness_audit_grading_and_hit_rate.py` |
| VM-21 Hit rate is wins over decided picks; pushes and voids excluded | All | Hit-rate accuracy | Temporary SQLite | Pass | same |
| VM-22 The worker leaves NFL picks for manual grading | NFL | Outcome grading | Temporary SQLite | Pass | same |
| VM-23 A settled pipeline run becomes eligible for automatic grading | Soccer (all sports share the path) | Outcome grading | Real job executor, deterministic soccer inputs | Defect AUD-03 | same |
| VM-24 A run with ungraded picks stays eligible for resolution | MLB | Hit-rate accuracy | Temporary SQLite, fake stats LLM | Defect AUD-10 | same |
| VM-25 A pick without a line is not graded and doesn't block the run | MLB | Outcome grading | Temporary SQLite, fake stats LLM | Defect AUD-17 | same |
| VM-26 "today" and "tomorrow" resolve against the UTC calendar at 23:30 New York time | Soccer and legacy queries | Time zones | Frozen clock | Pinned AUD-11 | `test_correctness_audit_time_zones.py` |
| VM-27 Offers are scored only before kickoff (one minute before vs at kickoff) | NFL | Time zones | NFL test builders, frozen clock | Pass | same |
| VM-28 A kickoff with a UTC offset is compared in UTC | NFL | Time zones | NFL test builders | Pass | same |
| VM-29 A kickoff without a UTC offset is rejected | NFL | Time zones | NFL test builders | Pass | same |
| VM-30 Strict mode rejects a failed lineup provider with its cause | Soccer | Provider failures | Deterministic stand-ins, timing-out lineup | Pass | `test_correctness_audit_provider_failures.py` |
| VM-31 Fallback mode discloses the substituted lineup | Soccer | Provider failures | same | Pass | same |
| VM-32 No collection service fails explicitly | MLB | Provider failures | None | Pass | same |
| VM-33 Recorded game with an unavailable or unreachable odds feed fails explicitly | MLB | Provider failures | Historical | Pass | same |
| VM-34 An odds-feed failure is logged | NBA | Provider failures | Unreachable feed | Defect AUD-15 | same |

## Confirmed defects

### AUD-01 — Default odds path fabricates sportsbook lines (P0)

Owner: `services/catalog/odds_provider.py` (backend branch) and the pick-pipeline
wiring in `sport_module.py`.

Evidence:

- `TheOddsApiAdapter.fetch` uses deterministic replay whenever no API key is
  configured (`odds_provider.py:510-514`). `THE_ODDS_API_KEY` was absent from
  `.env.example`, the README and `render.yaml`, so replay is the normal
  deployment path.
- MLB always uses this adapter: `_build_baseball_module` wires
  `MLBPropLinesAdapter()` with the default provider. Basketball uses it whenever
  the LLM providers aren't configured, or when wiring them raises (the exception
  is swallowed, AUD-15).
- A request for **Cubs v Cardinals** returns the replay game's **Yankees v Red
  Sox** lines (Judge, Soto, Cole and others) as `available`.
- Any requested name, including `Imaginary Player`, receives hits 1.5,
  strikeouts 5.5 and total bases 1.5, labelled `source: the_odds_api` with
  American odds. Basketball's `Imaginary Guard` receives points 19.5 and
  rebounds 6.5 from "DraftKings", with `market_agreement: 1.0`.
- `docs/spikes/odds-provider-proof-of-value-2026-10-04.md` reports "100%
  scoring success" and "64–73 valid player prop lines ingested per MLB match".
  Replay returns 13 sample lines plus 3 invented lines per requested player, and
  MLB collection requests 20 players (2 pitchers and 18 batters):
  13 + 3 × 20 = 73, the reported maximum. The proof of value was measured on
  invented lines.
- On the recorded Red Sox at Yankees game, production wiring produced 52 picks,
  including batters' "strikeouts 5.5" lines that exist only in replay.

Impact: users receive MLB (and, without LLM configuration, NBA) picks priced
against lines no sportsbook offered, labelled as real sportsbook data.

### AUD-02 — MLB scoring never receives player statistics (P0)

Owner: pick pipeline (`mlb_collection.py`, `sport_enrichment_config.py`,
`baseball_scoring.py`).

Evidence:

- `MLBCollectionService` stores `player_stats` and `splits` ports
  (`mlb_collection.py:59-70`) but never calls them; the recorded-game run makes
  no `people` requests.
- No production code emits the scorer's inputs (`hits_per_game`,
  `hits_last5_per_game`, `k_per_game`, `outs_per_game` and the rest).
- Gemini enrichment asks for different names (`batting_avg`, `hits_last5`,
  `k_rate`, `pitcher_outs_avg`) in `sport_enrichment_config.py:83-91`, and
  nothing maps them to the scorer's keys.
- Result on the recorded game: every hitter is flagged `missing_data`.
  Confidence is forced to `low`, and the direction falls back to the scorer's
  default "over". Production wiring produced 52 of 52 picks as "over" / "low".

Impact: the MLB scoring model is never exercised in production; its picks carry
no statistical signal.

### AUD-03 — Automated outcome grading never runs (P0)

Owner: `services/api` (backend branch).

`scheduled_kickoff_utc` is declared (`db.py:64`), migrated (`db.py:190`) and
queried by `list_unresolved_picks` (`db.py:666-686`), but no production code
assigns it, on this branch or on the backend branch. A real soccer job run
through `_execute_pipeline_job` with a kickoff of 2026-05-03 succeeds and never
becomes eligible for resolution.

Consequences:

- The worker's resolution cycle never grades anything, so phase one's worker
  fixes are correct but dormant.
- The historical hit rate contains only manually graded picks.
- Every existing worker test sets the column by hand, which hides the gap.

Fix: record the first-pitch or kickoff time from the collected inputs when a
run succeeds (soccer `match.kickoff_utc`, MLB `game_time_utc`, NFL
`game.kickoff_utc`).

### AUD-10 — Ungraded picks drop out of resolution (P1, dormant until AUD-03 is fixed)

Owner: `outcome_resolver.py` (pipeline) and `list_unresolved_picks` (backend).

`OutcomeResolver` skips any stat the LLM reports with less than "high"
confidence, recording nothing for that pick. `list_unresolved_picks` excludes
every run that has at least one outcome. Picks skipped on the first attempt are
therefore never retried, and the automated hit rate would include only picks
whose stats came back with high confidence (a selection bias).

### AUD-17 — The worker can't handle picks without a line (P2, dormant)

Owner: `services/worker/main.py:32`.

`float(entry.get("line", 0))` raises `TypeError` for a null line, aborting the
whole run on every cycle; nullable lines have been preserved since 0.9.0. A
missing line becomes 0, so two hits against "over 0" is recorded as a win.

### AUD-04 — Score and confidence ignore direction and edge (P0, needs a scoring decision)

Owner: pick pipeline (`score_player_props.py`, `basketball_scoring.py`,
`baseball_scoring.py`).

Each mirror below shares an over-favourable context and differs only in where
the projection sits against the line:

| Sport | Line | Projections (over / under / even) | Score for all three | Confidence |
| --- | --- | --- | --- | --- |
| Soccer passes | 61.5 | 70 / 53 / 61.5 | 0.8168 | high; the under is still a "bet" |
| NBA points | 25.5 | 30 / 21 / 25.5 | 0.7438 | medium |
| MLB hits | 0.5 | 0.9 / 0.1 / 0.5 | 0.7173 | medium |

The factors measure opportunity (minutes, role, usage, pace, platoon edge, park,
weather). All of them favour the over, and the edge (projection minus line)
never enters the score; soccer uses it only as a no-bet gate. An under is
therefore justified by over-favourable "top contributing factors", and a
candidate with no edge at all is labelled as confidently as one with a large
edge.

The NFL scorer shows the intended shape: it signs the edge by selection, scales
the production factor by it, and drops candidates without a positive edge.
Over 200.5 / 230.5 / 250.5 against a 300-yard projection scores 0.870 / 0.763 /
0.706, and the unsupported unders are excluded.

### AUD-05 — Basketball and baseball ignore their own edge and confidence settings (P1)

Owner: pick pipeline.

`config.basketball_scoring_weights.json` and
`config.baseball_scoring_weights.json` declare
`global.directional_edge.min_absolute_edge` (0.15), `min_confidence_for_bet`
("medium"), `market_freshness.max_odds_age_minutes` (60) and
`guardrail_thresholds`. Nothing in the basketball or baseball scorers or
modules reads them. Picks carry no `recommendation`, so a zero-edge
candidate is emitted as a pick and Best Today's no-bet filter cannot exclude it.
Soccer honors the same settings.

### AUD-18 — Ties are broken by provider order (P2)

Owner: pick pipeline (`pipeline_runner.py:75-81`, `score_player_props.py`).

Per-match ranking is `sorted(scores, key=score)`, a stable sort with no
tie-breaker, so equally scored picks keep the provider's player order and
the top pick changes when the provider lists players differently. Best Today's
slate ranking already breaks ties deterministically. Ties are common when inputs
are missing: AUD-02 leaves most MLB factors at their 0.5 default.

### AUD-06 — Unknown provenance is labelled "official" (P1)

Owner: pick pipeline (`missing_input_enrichment.py:432-441`).

`pick_input_provenance` returns `{"source": "official"}` for every player and
line that wasn't Gemini-enriched. Replayed sample lines (AUD-01) therefore
reach picks as `input_provenance.line.source == "official"`.

### AUD-07 — Soccer weather is synthetic in every production run (P1)

Owner: pick pipeline (`dependency_bundle.py:264`).

The production bundle wires `DeterministicWeatherProvider` alongside the LLM
fixture, lineup and odds providers (verified by building the real bundle). Every
soccer report shows "Partly cloudy | Temp 18.0°C | Wind 10.0 kph | Precip 20%"
with a fresh timestamp, and the provider table reads
`weather | success | fallback no`. The weather factor is therefore constant
and never applies its penalty.

### AUD-08 — "Market agreement" doesn't measure the prop market (P1)

Owner: pick pipeline.

- Soccer: `_market_agreement` (`score_player_props.py:158-174`) scores the
  spread of `sportsbook_snapshots`. The odds provider fills those with home-win
  1X2 odds (`llm_odds_provider.py:68`), so every player and market shares one
  value (0.914 in the probe). It carries 8% of the passes weight and 7% of the
  shots weight. This is pinned as policy; a change needs a scoring decision.
- Basketball: the adapter hardcodes `market_agreement: 1.0` for a line seen at a
  single sportsbook (`basketball_prop_lines_adapter.py`), the maximum value of
  that factor.

### AUD-09 — Soccer LLM-path lines come from the model's own projection (P1, policy)

`LLMLineupProvider._map_response` sets each line to 90% of the projection it
just received (`llm_lineup_provider.py:136-139`). The scorer's edge is therefore
an artifact of that formula, and every candidate is an over. This was phase
one's OPEN-01; it is now pinned by a characterization test.

### AUD-13 — Players, lines and picks are joined by display name (P2)

Owner: pick pipeline (`baseball_module.py`, `mlb_collection.py`).

The recorded feed lists two player IDs (665487 and 592450) under the name
"Aaron Judge". Lines are keyed by name, so both entries receive the same line
and the hitter appears twice: 18 picks for 17 distinct players. Real rosters can
contain players who share a name, so identity should use the provider's player
ID.

### AUD-15 — Provider and wiring failures are swallowed without a trace (P2)

Owner: pick pipeline.

- `BasketballPropLinesAdapter.get_prop_lines` catches every exception and returns
  `None` without logging, so an odds-feed outage is indistinguishable from a
  game with no lines (VM-34).
- `_build_basketball_module` (`sport_module.py:181-182`) runs `except Exception:
  pass` while wiring the LLM providers, then falls back to
  `BasketballPropLinesAdapter()`. Without `THE_ODDS_API_KEY` that adapter serves
  replay lines (AUD-01), so a wiring error silently turns a basketball run into
  invented lines.
- `_build_baseball_module` (`sport_module.py:251-253`) returns a bare
  `BaseballModule()` on any wiring error. The run then fails as
  `collection_service_unavailable` (VM-32), and the real cause is lost.

## Policy questions (no change made)

### AUD-11 — Relative dates use the UTC calendar

`_normalize_match_date` resolves "today" and "tomorrow" with
`datetime.now(timezone.utc)`. At 23:30 in New York on 30 June, "today" means 1
July (VM-26), so an evening request for tonight's game looks for tomorrow's.
The 2026-09-20 customer-complaints audit records this evening-boundary defect
(F10) and proposes story TIME-01, "Use one explicit date timezone throughout
the journey". Pinned until that decision is made.

### AUD-14 — Scores and confidence labels are not comparable across sports

Best Today ranks by normalized score, then confidence. A zero-edge NBA
candidate (0.7438) ranks above an NFL pick with a 49.5-yard edge (0.7062).
Soccer, NBA and MLB label "high" at a score of 0.76 and "medium" at 0.60, on
direction-blind scores (AUD-04). NFL caps confidence at "medium". No document
or test calibrates any label against recorded outcomes. Pinned by a
characterization test until there is a cross-sport calibration policy.

### AUD-16 — NFL moneyline ignores price

For moneylines, `_game_factors` uses the projected margin as the edge.
`odds_decimal` only chooses between duplicate offers, so a side scores the same
whether it is offered at 1.10 or 2.50. The pick rationale disclaims expected
return, which makes this a documented heuristic rather than a defect.

### AUD-12 — Automatic grading waits a fixed three hours and never checks the game is final

`RESOLUTION_DELAY_HOURS = 3` applies to every sport (`services/worker/main.py:12`).
Nothing asks whether the game is final before requesting "FINAL official box
score" stats. Extra innings, rain delays or extra time can therefore produce
grades from a game still in progress. This is dormant until AUD-03 is fixed;
decide on a per-sport delay or an explicit final-status check first.

### AUD-19 — "Hit rate since" filters by grading time, not match date

`hit_rate_summary(since=...)` filters on `PickOutcome.recorded_at`. Picks graded
late, or re-graded, move into later periods. If the hit rate is meant to
describe the picks for a date range, filter by the run's match date instead.

## Constitution v2.1 review of these findings

| Standard | Section | Phase-two evidence | Assessment |
| --- | --- | --- | --- |
| Verification proves real behaviour | §1 VFD, §5 testing | Worker tests set `scheduled_kickoff_utc` by hand, hiding AUD-03; the odds proof of value measured replay data (AUD-01) | Fail |
| Only external I/O is faked, and fakes stay out of production | §5 mocking policy | Replay fixtures are the production default (AUD-01); a deterministic weather provider is wired into every soccer run (AUD-07) | Fail |
| Fail fast when required configuration is missing | §7 error handling | A missing odds key silently selects replay (AUD-01) | Fail |
| Configuration is documented and separate from code | §4 Twelve-Factor | `THE_ODDS_API_KEY` was undocumented; five `MLB_*` variables were documented but never read | Fixed here (documentation) |
| No silent catch blocks | §7 error handling | AUD-15 | Fail |
| Dead code and dead configuration are removed | §5 refactoring rule 7 | StatsAPI stats and splits ports are never called (AUD-02); edge and confidence config is never read (AUD-05) | Fail |
| Untrusted input is validated at the boundary | §6 input validation | Null lines reach `float()` (AUD-17); identity is a display name (AUD-13) | Partial |
| Documentation and status output match behaviour | §1 SDD, §7 documentation | "official" provenance (AUD-06), weather reported as fetched (AUD-07), configs promising rules the code ignores (AUD-05) | Fail |
| Domain errors are explicit and classified | §7 error handling | Soccer strict mode and MLB collection fail with classified reasons (VM-30 to VM-33); NFL already did | Pass |
| Deterministic, testable behaviour | §5 testing | Identical inputs give identical output (VM-12); tie order depends on provider order (AUD-18) | Partial |

## Recommendations, in priority order

### P0 — before more picks are published

1. **AUD-01.** Fail fast when the odds key is missing in production, or label
   replay lines as samples and exclude them from picks. Re-run the odds proof
   of value against live data and correct its "Closed & Verified" status.
   Owner: catalog (backend branch), with pipeline wiring.
2. **AUD-02.** Call the StatsAPI player-stats and splits ports and map their
   fields to the scorer's keys; align the enrichment field names. Until then,
   withhold MLB picks flagged `missing_data` instead of defaulting to "over".
   The interim withholding is a product decision.
3. **AUD-03.** Record the kickoff or first pitch on every successful run, and
   add one end-to-end test from job execution to automated grading that doesn't
   set the column by hand. Owner: API (backend branch).
4. **AUD-04.** Agree a direction- and edge-aware scoring policy; the NFL scorer
   is a working template. Recalibrate confidence thresholds against recorded
   outcomes afterwards.

### P1

5. **AUD-05.** Enforce or delete the NBA and MLB edge, confidence and freshness
   settings, and emit bet/no-bet recommendations as soccer does.
6. **AUD-06 to AUD-09.** Report each input's actual source instead of
   "official"; disclose or remove the synthetic weather; base market agreement
   on prop-level quotes; disclose or replace the LLM-derived soccer lines.
7. **AUD-10.** Track resolution per pick so a skipped pick is retried. This is
   needed as soon as AUD-03 is fixed.

### P2

8. Join on provider player IDs (AUD-13); break ties deterministically (AUD-18);
   log classified adapter and wiring errors (AUD-15); skip picks without a
   gradable line (AUD-17).
9. Decide the policy items: one date timezone (AUD-11, TIME-01), per-sport
   grading delay and a final-status check (AUD-12), cross-sport calibration
   (AUD-14), moneyline price (AUD-16) and hit-rate date semantics (AUD-19).

## Notes for integration

- Phase two changes no production code. It adds `tests/correctness_audit/`,
  this report and documentation in `.env.example`.
- A strict xfail starts failing the run as soon as the pipeline defect it
  documents is fixed. Remove its marker in the same change.
- Non-strict xfails (AUD-01, AUD-03, AUD-10, AUD-17) report XPASS once the
  backend branch fixes them; then turn them into plain tests.
- The scoring-matrix and time-zone tests reuse the NFL builders in
  `tests/test_nfl.py`; the odds replay tests unset `THE_ODDS_API_KEY` while they
  run.

## Fixed in this phase

- `.env.example` now documents `THE_ODDS_API_KEY` and the replay behaviour. It
  also notes that the advertised `MLB_*_PROVIDER` and `MLB_*_CACHE_TTL`
  variables are not read by any code.
