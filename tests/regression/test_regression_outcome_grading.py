"""Regression tests for automated outcome grading.

DEF-04: the post-match stats prompt only said ``Match: pick-<uuid>``, so the
LLM had no teams or date to find the right box score.
DEF-05: stats were matched on exact ``(player, market)`` strings, so ``Hits``
vs ``hits`` produced a permanently recorded ``void``.
DEF-06: any direction other than the exact string ``over`` was graded as
``under`` (``Over`` with a winning stat was recorded as a loss).
DEF-07: postponed games returned ``void`` results that were never recorded.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import pytest

from llm_post_match_stats import PostMatchPlayerStat
from mlb_settlement import SettlementResult, grade_prop
from outcome_resolver import OutcomeResolver, ResolutionResult, build_match_description

JUDGE_HITS_OVER = {"rank": 1, "player": "Aaron Judge", "market": "hits", "line": 1.5, "direction": "over"}


class _StubStatsProvider:
    def __init__(self, stats: list[PostMatchPlayerStat]) -> None:
        self._stats = stats
        self.match_descriptions: list[str] = []

    def fetch_player_stats(self, *, match_description: str, picks: list[dict[str, Any]]):
        self.match_descriptions.append(match_description)
        return list(self._stats)


class _RecordingRecorder:
    def __init__(self) -> None:
        self.calls: list[tuple[str, list[dict[str, Any]]]] = []

    def __call__(self, pick_id: str, outcomes: list[dict[str, Any]]) -> None:
        self.calls.append((pick_id, outcomes))


def _judge_stat(*, player: str = "Aaron Judge", market: str = "hits", value: int = 2) -> PostMatchPlayerStat:
    return PostMatchPlayerStat(player=player, market=market, actual_value=value, confidence="high")


def test_resolve_match_description_is_forwarded_to_stats_provider():
    # Arrange
    stats_provider = _StubStatsProvider([_judge_stat()])
    resolver = OutcomeResolver(stats_provider=stats_provider, outcome_recorder=_RecordingRecorder())

    # Act
    resolver.resolve(
        pick_id="pick-1",
        picks=[JUDGE_HITS_OVER],
        match_description="Yankees vs Red Sox (baseball; kickoff 2026-07-01T23:05:00Z)",
    )

    # Assert
    assert stats_provider.match_descriptions == [
        "Yankees vs Red Sox (baseball; kickoff 2026-07-01T23:05:00Z)"
    ]


def test_build_match_description_naive_kickoff_is_treated_as_utc():
    # Arrange
    naive_kickoff_from_sqlite = datetime(2026, 5, 3, 19, 45)

    # Act
    description = build_match_description(
        title="arsenal - liverpool today",
        sport="soccer",
        competition="Premier League",
        kickoff_utc=naive_kickoff_from_sqlite,
    )

    # Assert
    assert description == "arsenal - liverpool today (soccer; Premier League; kickoff 2026-05-03T19:45:00Z)"


def test_build_match_description_aware_kickoff_is_converted_to_utc():
    # Arrange
    kickoff = datetime(2026, 5, 3, 21, 45, tzinfo=timezone.utc).astimezone()

    # Act
    description = build_match_description(title="Juve vs Milan", kickoff_utc=kickoff)

    # Assert
    assert description == "Juve vs Milan (kickoff 2026-05-03T21:45:00Z)"


def test_build_match_description_without_context_returns_title():
    # Act
    description = build_match_description(title="  Juve vs Milan  ", sport=" ", competition=None)

    # Assert
    assert description == "Juve vs Milan"


@pytest.mark.parametrize(
    ("stat_player", "stat_market"),
    [("aaron judge", "Hits"), ("  Aaron  Judge ", "HITS "), ("AARON JUDGE", "hits")],
)
def test_resolve_stats_differing_only_in_case_or_whitespace_are_graded(stat_player, stat_market):
    # Arrange
    stats_provider = _StubStatsProvider([_judge_stat(player=stat_player, market=stat_market)])
    recorder = _RecordingRecorder()
    resolver = OutcomeResolver(stats_provider=stats_provider, outcome_recorder=recorder)

    # Act
    results = resolver.resolve(pick_id="pick-1", picks=[JUDGE_HITS_OVER])

    # Assert
    assert [result["result"] for result in results] == ["win"]
    assert recorder.calls[0][1][0]["result"] == "win"


@pytest.mark.parametrize(
    ("direction", "actual", "expected"),
    [("Over", 3, "win"), (" OVER ", 1, "loss"), ("Under", 1, "win"), ("UNDER", 3, "loss")],
)
def test_from_comparison_direction_is_case_insensitive(direction, actual, expected):
    # Act
    outcome = ResolutionResult.from_comparison(actual=actual, line=1.5, direction=direction)

    # Assert
    assert outcome == expected


@pytest.mark.parametrize("direction", ["no-bet", "pass", "", "sideways"])
def test_from_comparison_unknown_direction_is_void(direction):
    # Act
    outcome = ResolutionResult.from_comparison(actual=3, line=1.5, direction=direction)

    # Assert
    assert outcome == "void"


def test_resolve_postponed_game_records_void_outcomes():
    # Arrange
    recorder = _RecordingRecorder()
    resolver = OutcomeResolver(stats_provider=_StubStatsProvider([]), outcome_recorder=recorder)

    # Act
    results = resolver.resolve(pick_id="pick-1", picks=[JUDGE_HITS_OVER], game_status="postponed")

    # Assert
    assert [result["result"] for result in results] == ["void"]
    assert recorder.calls == [("pick-1", results)]


@pytest.mark.parametrize(
    ("direction", "actual", "expected"),
    [
        ("Over", 3, SettlementResult.WIN),
        ("OVER", 1, SettlementResult.LOSS),
        (" under ", 1, SettlementResult.WIN),
        ("Under", 3, SettlementResult.LOSS),
    ],
)
def test_grade_prop_direction_is_case_insensitive(direction, actual, expected):
    # Act
    result = grade_prop(actual=actual, line=1.5, direction=direction)

    # Assert
    assert result is expected


@pytest.mark.parametrize("direction", ["no-bet", "", "sideways"])
def test_grade_prop_unknown_direction_is_void(direction):
    # Act
    result = grade_prop(actual=3, line=1.5, direction=direction)

    # Assert
    assert result is SettlementResult.VOID
