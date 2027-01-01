"""AUD-04: MLB and NBA picks carry the bet or no-bet gate their configs declare.

Both scoring configs set ``min_confidence_for_bet`` and
``directional_edge.min_absolute_edge`` under ``global``, the keys the soccer
scorer applies, but neither scorer read them: every MLB and NBA pick was a bet,
however small its edge and however little data it had. docs/mlb-architecture.md
requires NO-BET for picks below the confidence threshold or missing key inputs,
listed in a separate report section with the reason. No factor formula changes.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

# The AUD-04 gate awaits a product decision (docs/audits/2026-12-31-p0-remediation-handoff.md);
# these specs stay skipped until recommendation_gate exists.
recommend = pytest.importorskip(
    "recommendation_gate", reason="AUD-04 recommendation gate not implemented; awaiting product decision"
).recommend

from baseball_scoring import score_baseball_props  # noqa: E402
from basketball_scoring import score_basketball_props  # noqa: E402
from render_baseball_report import render_baseball_report  # noqa: E402

GATES = {"min_confidence_for_bet": "medium", "directional_edge": {"min_absolute_edge": 0.15}}
BASEBALL_CONFIG = Path(__file__).resolve().parents[1] / "skills" / "soccer-prop-picks" / "config.baseball_scoring_weights.json"


@pytest.mark.parametrize(
    ("projection", "line", "confidence", "risk_flags", "expected"),
    [
        (None, 1.5, "high", [], ("no-bet", ["missing_data"], None)),
        (2.0, 1.5, "high", ["missing_data"], ("no-bet", ["missing_data"], 0.5)),
        (2.0, "n/a", "high", [], ("no-bet", ["market_line_missing"], None)),
        (1.6, 1.5, "high", [], ("no-bet", ["insufficient_projection_edge"], 0.1)),
        (2.0, 1.5, "low", [], ("no-bet", ["below_confidence_threshold"], 0.5)),
        (1.0, 1.5, "medium", [], ("bet", [], -0.5)),
        (1.65, 1.5, "medium", [], ("bet", [], 0.15)),
    ],
    ids=["no-projection", "missing-data", "unpriced-line", "small-edge", "low-confidence", "under-bet", "edge-at-threshold"],
)
def test_gate_reports_the_first_failing_rule(projection, line, confidence, risk_flags, expected):
    # Act
    result = recommend(
        projection=projection, line=line, confidence=confidence, risk_flags=risk_flags, gates=GATES
    )

    # Assert
    assert (result["recommendation"], result["no_bet_reasons"], result["directional_edge"]) == expected


def _batter(**stats: Any) -> dict[str, Any]:
    return {"player_name": "Batter", "type": "batter", "batting_order": 2, "line_hits": 1.5, **stats}


def test_mlb_picks_without_statistics_or_edge_are_no_bets():
    # Act
    no_stats, small_edge = score_baseball_props(
        [_batter(), _batter(hits_per_game=1.2, hits_last5_per_game=1.6)], markets=("hits",)
    )

    # Assert
    assert (no_stats["recommendation"], no_stats["no_bet_reasons"], no_stats["directional_edge"]) == (
        "no-bet", ["missing_data"], None,
    )
    assert (small_edge["recommendation"], small_edge["no_bet_reasons"], small_edge["directional_edge"]) == (
        "no-bet", ["insufficient_projection_edge"], 0.1,
    )


def test_mlb_pick_with_clear_edge_is_a_bet_once_confidence_meets_the_threshold(tmp_path):
    # Arrange: same weights; the confidence thresholds are lowered so any score is "high".
    config = json.loads(BASEBALL_CONFIG.read_text(encoding="utf-8"))
    config["calibration"]["confidence_thresholds"] = {"high": 0.0, "medium": 0.0}
    config_path = tmp_path / "baseball.json"
    config_path.write_text(json.dumps(config), encoding="utf-8")

    # Act
    pick = score_baseball_props(
        [_batter(hits_per_game=0.9, hits_last5_per_game=0.8)], markets=("hits",), config_path=str(config_path)
    )[0]

    # Assert
    assert (pick["direction"], pick["recommendation"], pick["no_bet_reasons"], pick["directional_edge"]) == (
        "under", "bet", [], -0.7,
    )


def test_nba_picks_without_complete_statistics_or_edge_are_no_bets():
    # Arrange
    base = {"player_name": "Guard", "minutes_proj": 34.0, "usage_rate": 0.28}
    missing_assists = dict(base, points_avg=25.0, rebound_avg=5.0, line_pra=35.5)
    small_edge = dict(base, points_avg=25.0, points_last5=25.1, line_points=25.0)

    # Act
    pra = score_basketball_props([missing_assists], markets=("pra",))[0]
    points = score_basketball_props([small_edge], markets=("points",))[0]

    # Assert
    assert (pra["recommendation"], pra["no_bet_reasons"], pra["directional_edge"]) == ("no-bet", ["missing_data"], None)
    assert (points["recommendation"], points["no_bet_reasons"], points["directional_edge"]) == (
        "no-bet", ["insufficient_projection_edge"], 0.1,
    )


def test_mlb_report_lists_no_bet_picks_with_their_reason_outside_the_picks_table():
    # Arrange
    bet = {"player": "Aaron Judge", "market": "hits", "line": 1.5, "direction": "under", "confidence": "medium",
           "recommendation": "bet", "no_bet_reasons": []}
    no_bet = {"player": "Juan Soto", "market": "hits", "line": 1.5, "direction": "over", "confidence": "low",
              "recommendation": "no-bet", "no_bet_reasons": ["below_confidence_threshold"]}

    # Act
    report = render_baseball_report(match_context={"home_team": "NYY", "away_team": "BOS"}, picks=[bet, no_bet])

    # Assert
    picks_table, no_bet_section = report.split("### NO-BET Markets")
    assert "Aaron Judge" in picks_table and "Juan Soto" not in picks_table
    assert "| Juan Soto | hits | below_confidence_threshold |" in no_bet_section
