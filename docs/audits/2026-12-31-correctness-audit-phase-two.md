# Correctness audit, phase two — 2026-12-31

Scope: an independent correctness audit of every supported sport (soccer,
basketball, baseball and NFL). It covers data provenance, fabricated inputs,
statistical validity, scoring assumptions, confidence calibration, time zones,
outcome grading, historical hit-rate accuracy and provider failure behavior.
Findings are reviewed against
[Engineering Constitution](https://github.com/tlacahuepec/Constitution) v2.1
(Tier 4).

Phase one is [2026-12-31-defects-and-constitution-compliance.md](2026-12-31-defects-and-constitution-compliance.md).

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

## Policy questions (no change made)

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

## Fixed in this phase

- `.env.example` now documents `THE_ODDS_API_KEY` and the replay behaviour. It
  also notes that the advertised `MLB_*_PROVIDER` and `MLB_*_CACHE_TTL`
  variables are not read by any code.
