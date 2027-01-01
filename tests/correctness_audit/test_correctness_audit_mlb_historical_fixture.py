"""Correctness audit: MLB end to end on the recorded StatsAPI game (Red Sox at Yankees, 2026-06-15).

The real StatsAPI adapters read the historical fixtures in tests/fixtures/mlb
through ``httpx.MockTransport``. The odds feed is an in-memory fake, so these
checks do not depend on the replay behaviour covered by AUD-01.
"""

from __future__ import annotations

import pytest

from baseball_module import BaseballModule
from tests.correctness_audit.catalog_fakes import EchoHitsOddsProvider
from tests.correctness_audit.recorded_statsapi import recorded_collection_service


@pytest.fixture
def yankees_red_sox_inputs() -> tuple[BaseballModule, dict]:
    module = BaseballModule(collection_service=recorded_collection_service(odds_provider=EchoHitsOddsProvider([])))
    inputs = module.collect_inputs(
        home_team="New York Yankees", away_team="Boston Red Sox", match_date="2026-06-15", league="mlb"
    )
    return module, inputs


def test_audit_mlb_recorded_game_collects_lineups_pitchers_and_utc_first_pitch(yankees_red_sox_inputs):
    # Arrange
    _, inputs = yankees_red_sox_inputs

    # Act
    summary = inputs["collection_summary"]

    # Assert
    assert inputs["game_time_utc"] == "2026-06-15T23:05:00Z"
    assert (summary["home_probable_pitcher"], summary["away_probable_pitcher"]) == ("Gerrit Cole", "Chris Sale")
    assert (summary["home_lineup_players"], summary["away_lineup_players"]) == (9, 9)


@pytest.mark.xfail(strict=True, reason=(
    "AUD-02: MLB scoring never receives player statistics. The StatsAPI player-stats and "
    "splits ports are never called, and Gemini enrichment requests different field names "
    "(batting_avg, hits_last5) from the ones the scorer reads (hits_per_game, hits_last5_per_game)."
))
def test_audit_mlb_recorded_game_hitters_are_scored_with_statistics(yankees_red_sox_inputs):
    # Arrange
    module, inputs = yankees_red_sox_inputs

    # Act
    picks = module.score(inputs, markets=("hits",))

    # Assert
    assert picks
    assert [pick["player"] for pick in picks if "missing_data" in pick["explainability"]["risk_flags"]] == []


@pytest.mark.xfail(strict=True, reason=(
    "AUD-13: players, lines and picks are joined by display name, so two lineup entries "
    "with the same name (the recorded feed lists two IDs as 'Aaron Judge') produce duplicate picks."
))
def test_audit_mlb_recorded_game_has_one_pick_per_player_and_market(yankees_red_sox_inputs):
    # Arrange
    module, inputs = yankees_red_sox_inputs

    # Act
    picks = module.score(inputs, markets=("hits",))

    # Assert
    keys = [(pick["player"], pick["market"]) for pick in picks]
    assert len(keys) == len(set(keys))
