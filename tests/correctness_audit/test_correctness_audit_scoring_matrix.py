"""Correctness audit: scoring validity and confidence calibration across sports.

Each sport builds "mirror" candidates that share an over-favourable context
(heavy minutes, high usage or a platoon edge) and differ only in where the
projection sits against the line: above (``over``), below (``under``) or on it
(``even``). NFL is the control. Its scorer signs the edge by selection and
requires a positive edge, so it meets every invariant here.
"""

from __future__ import annotations

import copy
import json
from typing import Any

import pytest

from baseball_scoring import score_baseball_props
from basketball_scoring import score_basketball_props
from nfl_scoring import score_nfl
from pick_request import PickRequest
from pipeline_runner import PipelineRunner
from score_player_props import score_props
from slate_ranking import candidates_from_picks, rank_slate_candidates
from tests.conftest import SKILL_SCRIPTS, sample_match_inputs
from tests.test_nfl import NOW, context, offer

CONFIG_DIR = SKILL_SCRIPTS.parent
AUD_04 = pytest.mark.xfail(strict=True, reason=(
    "AUD-04: score and confidence ignore the pick's direction and edge size; "
    "an under or zero-edge candidate scores exactly like the over."
))
AUD_05 = pytest.mark.xfail(strict=True, reason=(
    "AUD-05: the scorer never reads its configured min_absolute_edge or min_confidence_for_bet, "
    "so zero-edge candidates are emitted with no bet/no-bet recommendation."
))
NBA_GUARD = {
    "minutes_proj": 36, "usage_rate": 0.31, "pace_factor": 1.09, "rotation_risk": "locked_in",
    "rest_days": 2, "home_away": "home", "usage_boost": 0.05, "opp_points_rank": 28, "line_points": 25.5,
}
MLB_PLATOON_HITTER = {
    "type": "batter", "batting_order": 2, "handedness": "L", "opposing_pitcher_hand": "R",
    "park_factor": 1.15, "hr_factor": 1.2, "temp_f": 92, "wind_direction": "out",
    "team_implied_total": 5.8, "days_rest": 1, "home_away": "home", "line_hits": 0.5,
}


def _all_soccer_candidates(match_inputs: dict[str, Any], tmp_path) -> list[dict[str, Any]]:
    config = json.loads((CONFIG_DIR / "config.scoring_weights.json").read_text(encoding="utf-8"))
    config["global"]["top_k"] = 2 * len(match_inputs["players"])
    config_path = tmp_path / "soccer-all-candidates.json"
    config_path.write_text(json.dumps(config), encoding="utf-8")
    return score_props(match_inputs=match_inputs, config_path=str(config_path))


def _soccer_mirror(tmp_path) -> dict[str, Any]:
    match_inputs = sample_match_inputs()
    possession_midfielder = match_inputs["players"][0]
    baselines = {"over": 70.0, "under": 53.0, "even": 61.5}
    for label, baseline in baselines.items():
        match_inputs["players"].append(dict(
            possession_midfielder, player_id=f"mirror-{label}", player_name=label,
            expected_passes_baseline=baseline,
        ))
    passes = {c["player"]: c for c in _all_soccer_candidates(match_inputs, tmp_path) if c["market"] == "passes"}
    return {label: passes[label] for label in baselines}


def _basketball_mirror(_tmp_path) -> dict[str, Any]:
    projections = {"over": 30.0, "under": 21.0, "even": 25.5}
    players = [dict(NBA_GUARD, player_name=label, points_avg=value, points_last5=value) for label, value in projections.items()]
    picks = {pick["player"]: pick for pick in score_basketball_props(players, markets=("points",))}
    return {label: picks[label] for label in projections}


def _baseball_mirror(_tmp_path) -> dict[str, Any]:
    projections = {"over": 0.9, "under": 0.1, "even": 0.5}
    players = [
        dict(MLB_PLATOON_HITTER, player_name=label, hits_per_game=value, hits_last5_per_game=value)
        for label, value in projections.items()
    ]
    picks = {pick["player"]: pick for pick in score_baseball_props(players, markets=("hits",))}
    return {label: picks[label] for label in projections}


def _nfl_mirror(_tmp_path) -> dict[str, Any]:
    nfl_context = context()
    nfl_context["offers"] = [
        offer("passing_yards", line=250.5),
        offer("passing_yards", line=250.5, selection="under"),
        offer("passing_yards", line=300.0),
    ]
    picks = score_nfl(nfl_context, markets=("passing_yards",), now=NOW)

    def find(selection: str, line: float) -> dict[str, Any] | None:
        return next((p for p in picks if p["selection"] == selection and p["line"] == line), None)

    return {"over": find("over", 250.5), "under": find("under", 250.5), "even": find("over", 300.0)}


def _soccer_output(tmp_path):
    return _all_soccer_candidates(sample_match_inputs(), tmp_path)


def _basketball_output(tmp_path):
    return list(_basketball_mirror(tmp_path).values())


def _baseball_output(tmp_path):
    return list(_baseball_mirror(tmp_path).values())


def _nfl_output(_tmp_path):
    nfl_context = context()
    nfl_context["offers"] = [offer("passing_yards", line=line) for line in (200.5, 230.5, 250.5)]
    return score_nfl(nfl_context, markets=("passing_yards",), now=NOW)


def _thresholds(config_name: str) -> tuple[float, float]:
    config = json.loads((CONFIG_DIR / config_name).read_text(encoding="utf-8"))
    thresholds = config.get("calibration", {}).get("confidence_thresholds", {"high": 0.76, "medium": 0.60})
    return thresholds["high"], thresholds["medium"]


OUTPUTS = [
    pytest.param(_soccer_output, "config.scoring_weights.json", id="soccer"),
    pytest.param(_basketball_output, "config.basketball_scoring_weights.json", id="basketball"),
    pytest.param(_baseball_output, "config.baseball_scoring_weights.json", id="baseball"),
]
MIRRORS_AUD_04 = [
    pytest.param(_soccer_mirror, id="soccer", marks=AUD_04),
    pytest.param(_basketball_mirror, id="basketball", marks=AUD_04),
    pytest.param(_baseball_mirror, id="baseball", marks=AUD_04),
    pytest.param(_nfl_mirror, id="nfl"),
]
MIRRORS_AUD_05 = [
    pytest.param(_soccer_mirror, id="soccer"),
    pytest.param(_basketball_mirror, id="basketball", marks=AUD_05),
    pytest.param(_baseball_mirror, id="baseball", marks=AUD_05),
    pytest.param(_nfl_mirror, id="nfl"),
]


@pytest.mark.parametrize("build_output", [_soccer_output, _basketball_output, _baseball_output, _nfl_output],
                         ids=["soccer", "basketball", "baseball", "nfl"])
def test_audit_scoring_is_deterministic_for_identical_inputs(build_output, tmp_path):
    # Act
    first, second = build_output(tmp_path), build_output(tmp_path)

    # Assert
    assert first
    assert copy.deepcopy(first) == second


@pytest.mark.parametrize(("build_output", "config_name"), OUTPUTS)
def test_audit_confidence_labels_respect_configured_score_thresholds(build_output, config_name, tmp_path):
    # Arrange
    high, medium = _thresholds(config_name)

    # Act
    picks = build_output(tmp_path)

    # Assert
    for pick in picks:
        assert 0.0 <= pick["score"] <= 1.0
        assert pick["confidence"] != "high" or pick["score"] >= high
        assert pick["confidence"] != "medium" or pick["score"] >= medium


def test_audit_nfl_confidence_is_capped_at_medium_and_disclaims_probability(tmp_path):
    # Act
    picks = _nfl_output(tmp_path)

    # Assert
    assert picks
    assert {pick["confidence"] for pick in picks} <= {"medium", "low"}
    assert all("not a win probability" in pick["explainability"]["rationale"] for pick in picks)


@pytest.mark.parametrize("build_mirror", MIRRORS_AUD_04)
def test_audit_under_pick_against_over_favourable_context_scores_below_its_over_mirror(build_mirror, tmp_path):
    # Act
    mirror = build_mirror(tmp_path)

    # Assert
    assert mirror["over"] is not None
    assert mirror["under"] is None or mirror["under"]["score"] < mirror["over"]["score"]


@pytest.mark.parametrize("build_mirror", MIRRORS_AUD_04)
def test_audit_zero_edge_candidate_scores_below_a_real_edge(build_mirror, tmp_path):
    # Act
    mirror = build_mirror(tmp_path)

    # Assert
    assert mirror["even"] is None or mirror["even"]["score"] < mirror["over"]["score"]


@pytest.mark.parametrize("build_mirror", MIRRORS_AUD_05)
def test_audit_zero_edge_candidate_is_not_recommended_as_a_bet(build_mirror, tmp_path):
    # Act
    even = build_mirror(tmp_path)["even"]

    # Assert
    assert even is None or even.get("recommendation") == "no-bet"


def test_audit_best_today_ranks_a_zero_edge_basketball_pick_above_an_nfl_pick_with_edge(tmp_path):
    """AUD-14, policy pinned: scores and confidence labels are not comparable across sports."""
    # Arrange
    basketball_even = _basketball_mirror(tmp_path)["even"]
    nfl_over = _nfl_mirror(tmp_path)["over"]

    # Act
    ranked = rank_slate_candidates(
        candidates_from_picks([basketball_even], sport="basketball") + candidates_from_picks([nfl_over], sport="nfl")
    )

    # Assert
    assert [c.sport for c in ranked] == ["basketball", "nfl"]
    assert ranked[0].normalized_score > ranked[1].normalized_score


class _TiedPicksModule:
    """In-memory sport module that returns equally scored picks in a fixed provider order."""

    sport_id = "baseball"

    def __init__(self, picks: list[dict[str, Any]]) -> None:
        self._picks = picks

    def collect_inputs(self, *, home_team: str, away_team: str, match_date: str, league: str | None = None) -> dict:
        return {}

    def score(self, match_inputs: dict, *, markets: tuple[str, ...] = ()) -> list[dict[str, Any]]:
        return [dict(pick) for pick in self._picks]


@pytest.mark.xfail(strict=True, reason=(
    "AUD-18: per-match ranking sorts by score only, so equally scored picks are ordered "
    "by the provider's player order and the top pick depends on it."
))
def test_audit_top_pick_does_not_depend_on_provider_order_when_scores_tie():
    # Arrange
    tied = [
        {"player": "Juan Soto", "market": "hits", "line": 0.5, "direction": "over", "score": 0.6},
        {"player": "Aaron Judge", "market": "hits", "line": 0.5, "direction": "over", "score": 0.6},
    ]
    request = PickRequest(
        sport="baseball", event_date="2026-06-15", home_team="New York Yankees",
        away_team="Boston Red Sox", markets=("hits",), top_n=1,
    )

    # Act
    top_picks = {
        PipelineRunner().run(request=request, module=_TiedPicksModule(order)).scores[0]["player"]
        for order in (tied, list(reversed(tied)))
    }

    # Assert
    assert len(top_picks) == 1
