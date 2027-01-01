"""Regression tests for DEF-03: pitcher props flagged as missing data.

``BaseballModule`` tags pitchers with ``type="pitcher"`` but the scorer only
read ``player_type`` and defaulted to ``batter``, so every pitcher prop was
flagged ``missing_data`` (no batting order) and capped at ``low`` confidence.
"""

from __future__ import annotations

from baseball_module import BaseballModule
from baseball_scoring import score_baseball_props

PITCHER_MARKETS = ("strikeouts", "pitcher_outs")
GERRIT_COLE = {
    "player_name": "Gerrit Cole",
    "team": "NYY",
    "position": "SP",
    "k_per_game": 7.4,
    "k_last5_per_game": 8.2,
    "outs_per_game": 18.3,
    "outs_last5_per_game": 19.0,
}


def test_module_score_pitcher_with_complete_stats_has_no_missing_data_flag():
    # Arrange
    match_inputs = {
        "players": [{**GERRIT_COLE, "type": "pitcher"}],
        "lines": {"Gerrit Cole": {"strikeouts": 6.5, "pitcher_outs": 17.5}},
    }

    # Act
    picks = BaseballModule().score(match_inputs, markets=PITCHER_MARKETS)

    # Assert
    assert sorted(pick["market"] for pick in picks) == sorted(PITCHER_MARKETS)
    assert [pick["explainability"]["risk_flags"] for pick in picks] == [[], []]


def test_score_baseball_props_type_key_is_equivalent_to_player_type_key():
    # Arrange
    pitcher_with_lines = {**GERRIT_COLE, "line_strikeouts": 6.5, "line_pitcher_outs": 17.5}

    # Act
    via_type = score_baseball_props([{**pitcher_with_lines, "type": "pitcher"}], markets=PITCHER_MARKETS)
    via_player_type = score_baseball_props(
        [{**pitcher_with_lines, "player_type": "pitcher"}], markets=PITCHER_MARKETS
    )

    # Assert
    assert via_type == via_player_type


def test_score_baseball_props_batter_without_batting_order_is_still_flagged():
    # Arrange
    batter = {"player_name": "Aaron Judge", "type": "batter", "hits_per_game": 1.1, "line_hits": 0.5}

    # Act
    picks = score_baseball_props([batter], markets=("hits",))

    # Assert
    assert picks[0]["explainability"]["risk_flags"] == ["missing_data"]
    assert picks[0]["confidence"] == "low"
